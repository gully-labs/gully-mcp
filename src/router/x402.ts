/**
 * Paid quotes for agents without a key: the SERVER path. OFF by default (GULLY_MCP_X402=on turns it on).
 *
 * api.routerhouse.xyz sells quotes past its free limit through x402 (HTTP 402 with payment requirements, payments
 * through Gully Pay to RouterHouse's own merchant; used receipts are kept there, on disk). This module only carries
 * things between the agent and that API:
 *   1. the free router limit is used up -> the tool asks the RouterHouse API instead;
 *   2. the API answers 402 -> the tool answers `payment_required` with the API's own `accepts[]` and steps;
 *   3. the agent pays on chain and repeats the call with `payment: { txHash, payer, network }` (or the HTTP headers
 *      X-PAYMENT / X-Payment-Receipt); the API checks it and answers the quote plus a receipt for the calls left.
 *
 * Nothing is checked, kept or charged here: no Gully Pay key, no receipt list, no wallet. The earlier prototype
 * (an in-memory used-receipt list in this process) is gone.
 */

import type { Ctx } from "../context.js";
import { GullyError } from "../http.js";

export interface Payment {
  /** A receipt from an earlier paid answer (X-Payment-Receipt). */
  receipt?: string;
  /** The payment transaction, the address that sent it, and the network from accepts[]. */
  txHash?: string;
  payer?: string;
  network?: string;
}

const RECEIPT = /^[A-Za-z0-9._-]{8,200}$/;

/** The payment this call carries: the tool argument first, else what the HTTP request sent. */
export function paymentOf(ctx: Ctx, arg?: Payment): { headers: Record<string, string> } | null {
  const p = arg ?? {};
  if (p.receipt) {
    if (!RECEIPT.test(p.receipt)) throw new GullyError("bad_input", "payment.receipt is not in the expected format.");
    return { headers: { "x-payment-receipt": p.receipt } };
  }
  if (p.txHash || p.payer || p.network) {
    if (!p.txHash || !p.payer || !p.network) throw new GullyError("bad_input", "payment needs txHash, payer and network together (or a receipt).");
    const body = { x402Version: 1, scheme: "exact", network: p.network, payload: { txHash: p.txHash, payer: p.payer } };
    return { headers: { "x-payment": Buffer.from(JSON.stringify(body)).toString("base64") } };
  }
  if (ctx.paymentReceipt && RECEIPT.test(ctx.paymentReceipt)) return { headers: { "x-payment-receipt": ctx.paymentReceipt } };
  if (ctx.xPayment && ctx.xPayment.length <= 4000) return { headers: { "x-payment": ctx.xPayment } };
  return null;
}

export interface PaidQuote {
  /** The RouterHouse Order API's quote answer, as it gave it. */
  quote: unknown;
  /** Set when this call was paid for. */
  payment: { receipt: string | null; callsRemaining: number | null; expires: string | null } | null;
}

/**
 * Ask the RouterHouse Order API for the quote, with the payment if there is one. 402 -> `payment_required` carrying
 * the API's requirements; 429 -> `rate_limited` (paid calls are switched off on the server, or its own limit).
 */
export async function paidQuote(ctx: Ctx, q: { chainId: number; tokenIn: string; tokenOut: string; amountIn: string; slippageBps?: number }, pay: { headers: Record<string, string> } | null): Promise<PaidQuote> {
  const qs = new URLSearchParams({ chainId: String(q.chainId), inputToken: q.tokenIn, outputToken: q.tokenOut, amount: q.amountIn, ...(q.slippageBps !== undefined ? { slippageBps: String(q.slippageBps) } : {}) });
  const r = await ctx.http.getJsonStatus(`${ctx.cfg.x402.api}/v1/quote?${qs}`, { headers: pay?.headers ?? {} });
  if (r.status === 402) {
    const j = (r.json ?? {}) as { error?: { code?: string; message?: string }; accepts?: unknown; pay?: unknown; resource?: unknown };
    throw new GullyError("payment_required", String(j.error?.message ?? "This quote must be paid for (x402).").slice(0, 300), {
      status: 402,
      hint: "Pay one of accepts[] on chain, then call again with payment: { txHash, payer, network }. Later calls: payment: { receipt }. A free API key avoids paying per call.",
      details: { x402Version: 1, code: j.error?.code ?? "PAYMENT_REQUIRED", resource: j.resource ?? null, accepts: j.accepts ?? [], pay: j.pay ?? null },
    });
  }
  if (r.status >= 400) {
    const e = ((r.json ?? {}) as { error?: { code?: string; message?: string } }).error ?? {};
    const msg = String(e.message ?? "").slice(0, 300);
    if (r.status === 404) throw new GullyError("not_found", msg || "No route for this pair.", { status: 404 });
    if (r.status === 400 || r.status === 422) throw new GullyError("bad_input", `The RouterHouse API refused the request: ${msg}`, { status: r.status });
    throw new GullyError("upstream_error", `The RouterHouse API answered ${e.code ?? `HTTP ${r.status}`}${msg ? `: ${msg}` : ""}`, { status: r.status });
  }
  const h = r.headers;
  const paid = h["x-ratelimit-tier"] === "x402";
  const left = Number(h["x-payment-calls-remaining"]);
  return {
    quote: r.json,
    payment: paid ? { receipt: h["x-payment-receipt"] ?? null, callsRemaining: Number.isFinite(left) ? left : null, expires: h["x-payment-expires"] ?? null } : null,
  };
}
