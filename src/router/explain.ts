/**
 * Venue comparison and a plain-words explanation of a RouterHouse quote. Deterministic: the same quote
 * always gives the same words. No model runs here; the route was chosen by the router, not by AI.
 */

import { fromUnits } from "../format.js";

/** The router API's quote answer (`GET /v1/chains/:id/quote`, data field). Amounts are decimal strings. */
export interface QuoteView {
  requestId: string;
  chainId: number;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  amountOut: string;
  minAmountOut: string;
  slippageBps: number;
  priceImpactBps: number | null;
  gasEstimate: string;
  gasCostNative: string;
  protocolFee: { bps: number; amount: string; currency: string; exempt: boolean; readFrom: string | null };
  route: RouteView;
  alternatives: RouteView[];
  quotedAt: number;
  expiresAt: number;
  blockNumber: string;
  diagnostics: { sourceId: string; outcome: string; detail?: string }[];
}

export interface RouteView {
  source: string;
  execution: string;
  to: string;
  venueTarget?: string | null;
  amountIn: string;
  amountOut: string;
  gasUnits: string;
  gasCostInTokenOut: string | null;
  netValue: string;
  legs: { shareBps: number; source: string; hops: { kind: string; fee?: number; feeBps?: number; tickSpacing?: number }[] }[];
}

export interface Side {
  symbol: string;
  decimals: number;
}

export interface ExplainMeta {
  chainName: string;
  tokenIn: Side;
  tokenOut: Side;
  /** source id -> venue name, from GET /sources. */
  venueNames: Record<string, string>;
  /** Native coin symbol for the gas line. */
  nativeSymbol: string;
}

export interface VenueRow {
  source: string;
  venue: string;
  chosen: boolean;
  amountOut: string;
  amountOutFormatted: string;
  /** How far below the best output this venue is, in basis points (0 for the best). */
  belowBestBps: number;
  gasCostInTokenOut: string | null;
  execution: "Gully Core pool" | "Other venue via the fill router";
  pools: string[];
}

const all = (q: QuoteView) => [q.route, ...q.alternatives];
const pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;
const fmt = (raw: string, s: Side) => `${trimDigits(fromUnits(BigInt(raw), s.decimals))} ${s.symbol}`;

/** Keep at most 8 significant fraction digits so sentences stay readable; the exact value is in the data. */
function trimDigits(v: string): string {
  const [w, f = ""] = v.split(".");
  if (!f) return w!;
  const lead = w === "0" ? f.length - f.replace(/^0+/, "").length : 0;
  const keep = Math.min(f.length, Math.max(6, lead + 6));
  const out = f.slice(0, keep).replace(/0+$/, "");
  return out ? `${w}.${out}` : w!;
}

function hopLabel(h: RouteView["legs"][number]["hops"][number]): string {
  if (h.kind === "v3" && h.fee !== undefined) return `pool fee ${(h.fee / 10_000).toFixed(2)}%`;
  if (h.kind === "v2" && h.feeBps !== undefined) return `pool fee ${pct(h.feeBps)}`;
  if (h.kind === "slipstream" && h.tickSpacing !== undefined) return `tick spacing ${h.tickSpacing}`;
  return h.kind;
}

export function compareVenues(q: QuoteView, meta: ExplainMeta): VenueRow[] {
  const all = [q.route, ...q.alternatives];
  const best = all.reduce((m, r) => (BigInt(r.amountOut) > m ? BigInt(r.amountOut) : m), 0n);
  return all
    .map((r) => ({
      source: r.source,
      venue: meta.venueNames[r.source] ?? r.source,
      chosen: r === q.route,
      amountOut: r.amountOut,
      amountOutFormatted: fmt(r.amountOut, meta.tokenOut),
      belowBestBps: best > 0n ? Number(((best - BigInt(r.amountOut)) * 10_000n) / best) : 0,
      gasCostInTokenOut: r.gasCostInTokenOut,
      execution: (r.execution === "gullycore-universal-router" ? "Gully Core pool" : "Other venue via the fill router") as VenueRow["execution"],
      pools: r.legs.flatMap((l) => l.hops.map(hopLabel)),
    }))
    .sort((a, b) => (a.chosen ? -1 : b.chosen ? 1 : a.belowBestBps - b.belowBestBps));
}

/** One plain-words explanation, built only from the quote's own numbers. */
export function explainQuote(q: QuoteView, meta: ExplainMeta, nowSeconds: number): { text: string; lines: string[] } {
  const rows = compareVenues(q, meta);
  const chosen = rows[0]!;
  const others = rows.slice(1);
  const lines: string[] = [];
  lines.push(`You sell ${fmt(q.amountIn, meta.tokenIn)} for ${meta.tokenOut.symbol} on ${meta.chainName}.`);
  const outOf = rows.length === 1 ? "It was the only venue that quoted this pair." : `It was compared with ${others.length} other venue${others.length === 1 ? "" : "s"}.`;
  lines.push(`The router chose ${chosen.venue} (${chosen.pools.join(", ") || chosen.execution}), which gives ${chosen.amountOutFormatted}. ${outOf}`);
  if (others.length) {
    const next = others[0]!;
    lines.push(`Next best: ${next.venue} with ${next.amountOutFormatted}${next.belowBestBps > 0 ? ` (${pct(next.belowBestBps)} less)` : ""}.`);
    if (BigInt(chosen.amountOut) < all(q).reduce((m, r) => (BigInt(r.amountOut) > m ? BigInt(r.amountOut) : m), 0n)) lines.push(`The chosen venue pays ${chosen.belowBestBps > 0 ? `${pct(chosen.belowBestBps)} ` : "slightly "}less than the highest raw output, because the router ranks routes by output after the network fee.`);
  }
  const unquoted = q.diagnostics.filter((d) => d.outcome !== "quoted");
  if (unquoted.length) lines.push(`Not used: ${unquoted.map((d) => `${meta.venueNames[d.sourceId] ?? d.sourceId} (${d.outcome === "no-pool" ? "no pool" : d.outcome})`).join(", ")}.`);
  if (q.protocolFee.bps > 0 && !q.protocolFee.exempt) {
    lines.push(`Router fee: ${pct(q.protocolFee.bps)} of the input (${fmt(q.protocolFee.amount, meta.tokenIn)}), read on chain from ${q.protocolFee.readFrom ?? "the fill router"}.`);
  } else {
    lines.push("Router fee: none on this route (Gully Core pools pay no router fee).");
  }
  if (q.priceImpactBps !== null) lines.push(`Price impact: ${pct(q.priceImpactBps)}.`);
  lines.push(`With your ${pct(q.slippageBps)} slippage limit you get at least ${fmt(q.minAmountOut, meta.tokenOut)}, or the transaction reverts and you keep your ${meta.tokenIn.symbol} (you still pay the network fee).`);
  lines.push(`Estimated network fee: ${trimDigits(fromUnits(BigInt(q.gasCostNative), 18))} ${meta.nativeSymbol}.`);
  const left = q.expiresAt - nowSeconds;
  lines.push(left > 0 ? `Read at block ${q.blockNumber}; the quote is good for about ${left} more seconds.` : `Read at block ${q.blockNumber}; this quote has expired, get a new one.`);
  lines.push("The route was picked by the router's fixed rules, not by AI. Nothing is signed or sent by this explanation.");
  return { text: lines.join(" "), lines };
}
