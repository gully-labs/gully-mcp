/**
 * x402 pay-per-call PROTOTYPE for RouterHouse quotes. OFF by default (GULLY_MCP_X402=on turns it on).
 *
 * It uses Gully Pay's own x402 flow (gull-pay apps/api/src/modules/x402):
 *   1. No receipt: the tool answers `payment_required` with the requirements Gully Pay advertises for
 *      the registered resource (GET <payBase>/requirements/<resource> answers HTTP 402 + `accepts`).
 *   2. The agent pays on chain and posts the tx to Gully Pay (POST <payBase>/pay), which returns a
 *      receipt token. This server never sees or moves funds.
 *   3. The agent repeats the call with the header `X-Payment-Receipt: <token>`; this server checks it
 *      with Gully Pay (POST <payBase>/verify, merchant API key) and accepts each receipt ONCE.
 *
 * Prototype limits: the used-receipt set is in memory (one process; a restart forgets it, and several
 * replicas would each accept the same receipt once). Production needs a shared store. Price is the
 * merchant's endpoint price in Gully Pay; the PROPOSED price is in docs/routerhouse-for-ai-agents.md.
 */

import type { Ctx } from "../context.js";
import { GullyError } from "../http.js";

const used = new Map<string, number>(); // receipt -> unix seconds it may be forgotten

export function _resetX402ForTests() {
  used.clear();
}

async function requirements(ctx: Ctx): Promise<unknown> {
  try {
    const r = await ctx.http.getJsonStatus(`${ctx.cfg.x402.payBase}/requirements/${encodeURIComponent(ctx.cfg.x402.resource)}`);
    if (r.status === 402) return r.json;
    return null;
  } catch {
    return null;
  }
}

/** Throws `payment_required` unless the request carries a fresh, valid, unused Gully Pay receipt for this resource. */
export async function requirePayment(ctx: Ctx): Promise<{ payer: string | null; receipt: string } | null> {
  if (!ctx.cfg.x402.on) return null;
  const now = ctx.now();
  for (const [k, until] of used) if (until <= now) used.delete(k);
  const receipt = ctx.paymentReceipt;
  if (!receipt) {
    throw new GullyError("payment_required", "This server charges per quote (x402). Pay through Gully Pay, then send the receipt.", {
      hint: `Pay with POST ${ctx.cfg.x402.payBase}/pay, then repeat the call with the header X-Payment-Receipt: <receiptToken>.`,
      details: { x402Version: 1, resource: ctx.cfg.x402.resource, requirements: await requirements(ctx) },
    });
  }
  if (!/^[A-Za-z0-9._-]{8,200}$/.test(receipt)) throw new GullyError("payment_required", "The payment receipt is not in the expected format.");
  if (used.has(receipt)) throw new GullyError("payment_required", "This receipt was already used. Each receipt pays for one quote.");
  if (!ctx.cfg.x402.apiKey) throw new GullyError("not_available", "Payments are switched on but this server has no Gully Pay key to check receipts.");
  const r = await ctx.http.postJsonStatus(`${ctx.cfg.x402.payBase}/verify`, { receiptToken: receipt }, { headers: { authorization: `Bearer ${ctx.cfg.x402.apiKey}` } });
  const v = (r.json ?? {}) as { valid?: boolean; resource?: string; expiresAt?: string; payer?: string };
  if (r.status >= 400 || v.valid !== true) throw new GullyError("payment_required", "Gully Pay did not accept this receipt.");
  if (v.resource !== ctx.cfg.x402.resource) throw new GullyError("payment_required", "This receipt pays for a different resource.");
  const exp = v.expiresAt ? Math.floor(Date.parse(v.expiresAt) / 1000) : NaN;
  if (!Number.isFinite(exp) || exp <= now) throw new GullyError("payment_required", "This receipt has expired.");
  used.set(receipt, exp);
  return { payer: typeof v.payer === "string" ? v.payer : null, receipt };
}
