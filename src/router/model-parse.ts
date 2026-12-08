/**
 * OPTIONAL model-backed order reader. OFF unless GULLY_MCP_ORDER_MODEL=on and a model URL + key are set
 * (OpenAI-compatible /chat/completions, e.g. Gully AI's gateway). It runs only when the deterministic
 * parser could not read the sentence's SHAPE ("unrecognised"); every other refusal (ambiguity, unsafe
 * text, several orders, unknown token) stands and the model is never asked.
 *
 * The model only rewrites the sentence into fields. Those fields are checked against the user's own
 * words (each token, the number and the chain must appear in the text), rebuilt into a canonical
 * sentence and passed through the same deterministic parser. So the model cannot add a token, an
 * amount or a chain the user did not write, and it never picks a route.
 */

import type { Ctx } from "../context.js";
import { parseOrder, type ParseResult } from "./parse.js";
import { ROUTER_CHAINS } from "./tokens.js";

const SYSTEM =
  'Extract ONE spot swap order from the user text as JSON with keys: amount (decimal string), amountKind ("token" or "usd"), tokenIn, tokenOut (symbols or 0x addresses exactly as written), chain (as written), slippagePercent (number or null). If the text is not exactly one swap, answer {"refuse":true}. Never add words that are not in the text.';

export async function modelParseOrder(ctx: Ctx, text: string): Promise<ParseResult & { parsedBy: "rules" | "model" }> {
  const first = parseOrder(text);
  if (first.ok || first.code !== "unrecognised" || !ctx.cfg.orderModel.on) return { ...first, parsedBy: "rules" };
  const lower = text.toLowerCase();
  let fields: Record<string, unknown>;
  try {
    const r = await ctx.http.postJsonStatus(
      `${ctx.cfg.orderModel.url}/chat/completions`,
      { model: ctx.cfg.orderModel.model, temperature: 0, max_tokens: 200, response_format: { type: "json_object" }, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: text }] },
      { headers: { authorization: `Bearer ${ctx.cfg.orderModel.key}` } },
    );
    const content = (r.json as { choices?: { message?: { content?: string } }[] })?.choices?.[0]?.message?.content;
    fields = JSON.parse(String(content ?? "{}").slice(0, 2000));
  } catch {
    return { ...first, parsedBy: "rules" };
  }
  if (fields.refuse === true) return { ...first, parsedBy: "rules" };
  const s = (k: string) => (typeof fields[k] === "string" ? (fields[k] as string).trim().toLowerCase() : "");
  const amount = s("amount");
  const tokenIn = s("tokenIn");
  const tokenOut = s("tokenOut");
  const chain = s("chain");
  const kind = s("amountKind");
  const sl = fields.slippagePercent;
  const inText = (w: string) => w.length > 0 && new RegExp(`(?<![a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`).test(lower);
  const known = ROUTER_CHAINS.some((c) => c.aliases.includes(chain));
  if (!/^\d+(\.\d+)?$/.test(amount) || !inText(amount) || !inText(tokenIn) || !inText(tokenOut) || !inText(chain) || !known || (kind !== "token" && kind !== "usd")) {
    return { ok: false, code: "unrecognised", reason: "The order could not be read without guessing.", hint: 'Use e.g. "swap 0.5 ETH to USDC on Base, max 1% slippage".', parsedBy: "model" };
  }
  if (sl !== null && sl !== undefined && !(typeof sl === "number" && Number.isFinite(sl) && inText(String(sl)))) {
    return { ok: false, code: "slippage_unclear", reason: "The slippage could not be read without guessing.", parsedBy: "model" };
  }
  const canonical = `swap ${kind === "usd" ? `$${amount} of` : amount} ${tokenIn} to ${tokenOut} on ${chain}${typeof sl === "number" ? `, max ${sl}% slippage` : ""}`;
  const second = parseOrder(canonical);
  if (!second.ok) return { ...second, parsedBy: "model" };
  return { ok: true, order: { ...second.order, warnings: ["Read with help from a language model, then checked word by word against your text. Confirm every field.", ...second.order.warnings] }, parsedBy: "model" };
}
