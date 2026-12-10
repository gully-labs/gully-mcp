/**
 * RouterHouse tools for AI agents. RouterHouse = the Gully Core router (app.gullycore.xyz/v1/chains/:id/...).
 *
 * Hard rules, enforced in code and tests:
 *  - The ROUTER picks the route with fixed rules. No tool here asks a model to choose, rank or change a route.
 *  - Nothing signs and nothing sends. router_build_order returns UNSIGNED transactions for the user's wallet.
 *  - A built transaction may only call the chain's own router contracts (fill router, universal router,
 *    Permit2) or the input token's approve(); anything else is refused.
 */

import { z } from "zod";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import type { Ctx } from "../context.js";
import { GullyError } from "../http.js";
import { clip, fromUnits, isAddress } from "../format.js";
import type { Tool } from "../tools.js";
import { compareVenues, explainQuote, type ExplainMeta, type QuoteView } from "./explain.js";
import { feeOnTransferSigns, riskFlags, type QuoteFacts, type TokenFacts } from "./risk.js";
import { modelParseOrder } from "./model-parse.js";
import { toBaseUnits } from "./parse.js";
import { CAIRN_ELYSIUM_FEEDS, NATIVE, ROUTER_CHAINS, knownToken, routerChain } from "./tokens.js";
import { paidQuote, paymentOf, type Payment } from "./x402.js";

export const PERMIT2_CANONICAL = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const PERMIT2_BY_CHAIN: Record<number, string> = { 6714: "0xFB8D25F84898b6Cd01468c6cc8692cf950784838" };

const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "must be a 0x address (20 bytes); native coin = 0x0000000000000000000000000000000000000000");
const chainIdS = z.number().int().positive().describe("Chain id: 8453 Base, 56 BNB Chain, 4663 Robinhood Chain, 99901 Kinetiq Elysium, 485590 Gully Chain Testnet.");
const rawAmount = z.string().regex(/^\d{1,78}$/).describe("Amount of tokenIn in its smallest unit (integer string).");
const humanAmount = z.string().regex(/^(\d+(\.\d+)?|\.\d+)$/).describe('Amount of tokenIn as a decimal, e.g. "0.5" (decimals are read from the token).');
const paymentS = z
  .object({ receipt: z.string().max(200).optional(), txHash: z.string().max(100).optional(), payer: z.string().max(64).optional(), network: z.string().max(40).optional() })
  .optional()
  .describe("Only when a quote answered payment_required (x402): { txHash, payer, network } of the payment you sent, or { receipt } from an earlier paid answer.");
const slippage = z.number().int().min(0).max(5000).optional().describe("Max slippage in basis points (50 = 0.5%). Default: the router's.");

const NOTES = [
  "The route was chosen by the router's fixed rules, not by AI.",
  "A quote is information, not advice and not a promise of execution.",
];

const ERC20 = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)"]);
const FEED = parseAbi(["function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)"]);

// ---------- router API ----------

function routerUrl(ctx: Ctx, chainId: number, path: string) {
  return `${ctx.cfg.coreRouterUrl}/v1/chains/${chainId}/${path}`;
}

function routerError(chainId: number, status: number, json: unknown): GullyError {
  const e = (json as { error?: { code?: string; message?: string; details?: unknown } })?.error ?? {};
  const code = String(e.code ?? "");
  const msg = String(e.message ?? "").slice(0, 300);
  if (status === 404 && code === "NOT_FOUND") return new GullyError("not_available", `RouterHouse does not serve chain ${chainId}.`, { hint: "Call router_chains for the served chains." });
  if (code === "NO_ROUTE") return new GullyError("not_found", "No route: no venue the router knows has a pool for this pair on this chain.", { status, details: { routerCode: code } });
  // The router's own limits (apps/api/src/router/limits.ts): an honest refusal, said in its words.
  if (["TRADE_SIZE_UNKNOWN", "TRADE_TOO_LARGE", "PRICE_IMPACT_TOO_HIGH", "ROUTER_PAUSED"].includes(code)) {
    return new GullyError("not_available", `The router will not route this trade: ${msg}`, { status, details: { routerCode: code } });
  }
  if (status === 400) return new GullyError("bad_input", `The router refused the request: ${msg}`, { status, details: { routerCode: code } });
  return new GullyError("upstream_error", `The router answered ${code || `HTTP ${status}`}${msg ? `: ${msg}` : ""}`, { status, details: { routerCode: code, ...(e.details ? { routerDetails: clip(e.details, 10, 300) } : {}) } });
}

async function routerGet<T>(ctx: Ctx, chainId: number, path: string): Promise<T> {
  const r = await ctx.http.getJsonStatus(routerUrl(ctx, chainId, path));
  if (r.status >= 400) throw routerError(chainId, r.status, r.json);
  return (r.json as { data: T }).data;
}

interface Sources {
  chainId: number;
  routers: { universalRouter?: string | null; fillRouter?: string | null };
  sources: { id: string; name: string; kind: string; execution: string; target: string; enabled: boolean }[];
  limits?: { paused: boolean; maxUsd: number | null; maxImpactBps: number | null };
}

const sourcesCache = new Map<number, { at: number; v: Sources }>();
async function sources(ctx: Ctx, chainId: number): Promise<Sources> {
  const hit = sourcesCache.get(chainId);
  if (hit && ctx.now() - hit.at < 60) return hit.v;
  const v = await routerGet<Sources>(ctx, chainId, "sources");
  sourcesCache.set(chainId, { at: ctx.now(), v });
  return v;
}
export function _resetRouterCachesForTests() {
  sourcesCache.clear();
}

// ---------- tokens ----------

interface TokenMeta {
  address: string;
  symbol: string;
  decimals: number;
  native: boolean;
  known: boolean;
}

async function tokenMeta(ctx: Ctx, chainId: number, address: string): Promise<TokenMeta> {
  const k = knownToken(chainId, address);
  if (k) return { address: k.address, symbol: k.symbol, decimals: k.decimals, native: Boolean(k.native), known: true };
  if (address.toLowerCase() === NATIVE) throw new GullyError("bad_input", "Native coin given on a chain this tool does not know.");
  const call = (data: string) => ctx.rpc<string>(chainId, "eth_call", [{ to: address, data }, "latest"]);
  const [d, s] = await Promise.allSettled([call(encodeFunctionData({ abi: ERC20, functionName: "decimals" })), call(encodeFunctionData({ abi: ERC20, functionName: "symbol" }))]);
  if (d.status !== "fulfilled" || d.value === "0x") throw new GullyError("bad_input", `${address} does not answer decimals() on chain ${chainId}: it is not an ERC-20 token there.`);
  const decimals = Number(decodeFunctionResult({ abi: ERC20, functionName: "decimals", data: d.value as `0x${string}` }));
  let symbol = `${address.slice(0, 6)}…${address.slice(-4)}`;
  if (s.status === "fulfilled" && s.value !== "0x") {
    try {
      const raw = String(decodeFunctionResult({ abi: ERC20, functionName: "symbol", data: s.value as `0x${string}` }));
      // untrusted text: keep it short and plain
      if (/^[\x20-\x7E]{1,16}$/.test(raw)) symbol = raw;
    } catch {
      /* keep the short address */
    }
  }
  return { address, symbol, decimals, native: false, known: false };
}

async function tokenFacts(ctx: Ctx, chainId: number, t: TokenMeta): Promise<TokenFacts> {
  if (t.known) return { label: t.symbol, verified: true, liquidityUsd: null, feeOnTransferSigns: [], wellKnown: true };
  let verified: boolean | null = null;
  let signs: string[] = [];
  try {
    const abi = await ctx.abiFor(chainId, t.address);
    verified = abi !== null;
    if (abi) signs = feeOnTransferSigns(abi.abi as unknown as { type?: string; name?: string }[]);
  } catch {
    verified = null;
  }
  let liquidityUsd: number | null = null;
  if (chainId === ctx.cfg.indexerChainId) {
    try {
      const r = (await ctx.http.getJson(`${ctx.cfg.indexerUrl}/tokens/${t.address}`)) as { token?: { liquidityUsd?: unknown } };
      const v = Number(r.token?.liquidityUsd);
      liquidityUsd = r.token?.liquidityUsd !== undefined && r.token?.liquidityUsd !== null && Number.isFinite(v) ? v : null;
    } catch {
      liquidityUsd = null;
    }
  }
  return { label: t.symbol, verified, liquidityUsd, feeOnTransferSigns: signs, wellKnown: false };
}

// ---------- quote ----------

async function resolveAmount(ctx: Ctx, chainId: number, tokenIn: TokenMeta, a: { amountIn?: string; amount?: string }): Promise<string> {
  if ((a.amountIn === undefined) === (a.amount === undefined)) throw new GullyError("bad_input", "Give exactly one of amountIn (smallest units) or amount (decimal).");
  if (a.amountIn !== undefined) {
    if (BigInt(a.amountIn) === 0n) throw new GullyError("bad_input", "Amount must be more than zero.");
    return a.amountIn;
  }
  try {
    const v = toBaseUnits(a.amount!, tokenIn.decimals);
    if (v === 0n) throw new Error("zero");
    return v.toString();
  } catch (e) {
    throw new GullyError("bad_input", `Amount "${a.amount}" does not fit ${tokenIn.symbol} (${tokenIn.decimals} decimals) or is zero.`);
  }
}

async function quoteWithFacts(ctx: Ctx, a: { chainId: number; tokenIn: string; tokenOut: string; amountIn?: string; amount?: string; slippageBps?: number }) {
  const chain = routerChain(a.chainId);
  if (!chain) throw new GullyError("not_available", `RouterHouse agent tools do not serve chain ${a.chainId}.`, { hint: "Call router_chains." });
  if (a.tokenIn.toLowerCase() === a.tokenOut.toLowerCase()) throw new GullyError("bad_input", "tokenIn and tokenOut are the same.");
  const [tin, tout] = await Promise.all([tokenMeta(ctx, a.chainId, a.tokenIn), tokenMeta(ctx, a.chainId, a.tokenOut)]);
  const amountIn = await resolveAmount(ctx, a.chainId, tin, a);
  const [q, src] = await Promise.all([
    routerGet<QuoteView>(ctx, a.chainId, `quote?tokenIn=${a.tokenIn}&tokenOut=${a.tokenOut}&amount=${amountIn}${a.slippageBps !== undefined ? `&slippageBps=${a.slippageBps}` : ""}`),
    sources(ctx, a.chainId),
  ]);
  const [fin, fout] = await Promise.all([tokenFacts(ctx, a.chainId, tin), tokenFacts(ctx, a.chainId, tout)]);
  const nativeSymbol = chain.tokens.find((t) => t.native)?.symbol ?? "native";
  const meta: ExplainMeta = { chainName: chain.name, tokenIn: tin, tokenOut: tout, venueNames: Object.fromEntries(src.sources.map((s) => [s.id, s.name])), nativeSymbol };
  const facts: QuoteFacts = {
    chainKind: chain.kind,
    priceImpactBps: typeof q.priceImpactBps === "number" ? q.priceImpactBps : null,
    slippageBps: q.slippageBps,
    now: ctx.now(),
    expiresAt: q.expiresAt,
    venuesQuoted: 1 + q.alternatives.length,
    amountOut: BigInt(q.amountOut),
    gasCostInTokenOut: q.route.gasCostInTokenOut === null ? null : BigInt(q.route.gasCostInTokenOut),
    tokenIn: fin,
    tokenOut: fout,
  };
  return { q, meta, chain, tin, tout, flags: riskFlags(facts), src };
}

function quoteData(x: Awaited<ReturnType<typeof quoteWithFacts>>) {
  const { q, meta, tin, tout, flags } = x;
  const fmt = (raw: string, t: TokenMeta) => `${fromUnits(BigInt(raw), t.decimals)} ${t.symbol}`;
  return {
    chainId: q.chainId,
    chain: meta.chainName,
    tokenIn: { address: tin.address, symbol: tin.symbol, decimals: tin.decimals },
    tokenOut: { address: tout.address, symbol: tout.symbol, decimals: tout.decimals },
    amountIn: q.amountIn,
    amountInFormatted: fmt(q.amountIn, tin),
    chosen: {
      venue: meta.venueNames[q.route.source] ?? q.route.source,
      source: q.route.source,
      execution: q.route.execution,
      contract: q.route.to,
      amountOut: q.amountOut,
      amountOutFormatted: fmt(q.amountOut, tout),
      minAmountOut: q.minAmountOut,
      minAmountOutFormatted: fmt(q.minAmountOut, tout),
    },
    routerFee: { bps: q.protocolFee.bps, amount: q.protocolFee.amount, amountFormatted: fmt(q.protocolFee.amount, tin), exempt: q.protocolFee.exempt, readFrom: q.protocolFee.readFrom, note: q.protocolFee.bps === 0 ? "Gully Core pools pay no router fee." : "Read on chain from the fill router." },
    priceImpactBps: q.priceImpactBps,
    slippageBps: q.slippageBps,
    gasEstimate: q.gasEstimate,
    venues: compareVenues(q, meta),
    riskFlags: flags,
    quotedAt: q.quotedAt,
    expiresAt: q.expiresAt,
    blockNumber: q.blockNumber,
    requestId: q.requestId,
  };
}

// ---------- build ----------

interface TxOut {
  step: number;
  kind: "approve" | "permit2-approve" | "swap";
  chainId: number;
  from: string;
  to: string;
  data: string;
  value: string;
  gas: string | null;
  summary: string;
}

function allowedTargets(chainId: number, src: Sources) {
  const fill = src.routers.fillRouter?.toLowerCase();
  const ur = src.routers.universalRouter?.toLowerCase();
  const permit2 = (PERMIT2_BY_CHAIN[chainId] ?? PERMIT2_CANONICAL).toLowerCase();
  return { fill, ur, permit2 };
}

/** Refuses any built step that does not call the chain's own router contracts or the input token's approve. */
export function checkSteps(chainId: number, src: Sources, tokenIn: string, steps: { kind: string; to: string; spender?: string; token?: string; data: string }[]) {
  const { fill, ur, permit2 } = allowedTargets(chainId, src);
  for (const s of steps) {
    const to = s.to.toLowerCase();
    if (s.kind === "erc20-approve") {
      const okSpender = s.spender && [fill, permit2].includes(s.spender.toLowerCase());
      if (to !== tokenIn.toLowerCase() || !okSpender || !s.data.startsWith("0x095ea7b3")) throw new GullyError("upstream_error", "The router returned an approval to an unexpected contract. Refused; nothing was returned to sign.");
    } else if (s.kind === "permit2-approve") {
      if (to !== permit2 || !s.spender || s.spender.toLowerCase() !== ur) throw new GullyError("upstream_error", "The router returned a Permit2 step for an unexpected spender. Refused.");
    } else if (s.kind === "swap") {
      if (to !== fill && to !== ur) throw new GullyError("upstream_error", "The router returned a swap to a contract that is not this chain's RouterHouse router. Refused.");
    } else {
      throw new GullyError("upstream_error", "The router returned an unknown step. Refused.");
    }
  }
}

// ---------- USD amounts for parsed orders ----------

type NativeUsd = { ok: true; price: number; feed: string; updatedAt: number } | { ok: false; why: "no_feed" | "stale" | "unreadable" };

async function nativeUsd(ctx: Ctx, chainId: number): Promise<NativeUsd> {
  const pair = routerChain(chainId)?.nativeUsdFeed;
  const feed = pair ? CAIRN_ELYSIUM_FEEDS[pair] : undefined;
  if (!feed) return { ok: false, why: "no_feed" };
  // Kinetiq Elysium's RPC rate-limits bursts: one read, one retry after a short pause.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await ctx.rpc<string>(99901, "eth_call", [{ to: feed, data: encodeFunctionData({ abi: FEED, functionName: "latestRoundData" }) }, "latest"]);
      const [, answer, , updatedAt] = decodeFunctionResult({ abi: FEED, functionName: "latestRoundData", data: raw as `0x${string}` }) as readonly [bigint, bigint, bigint, bigint, bigint];
      const age = ctx.now() - Number(updatedAt);
      if (answer <= 0n || age > 2 * 3600 || age < -300) return { ok: false, why: "stale" }; // stale or odd: refuse to convert
      return { ok: true, price: Number(answer) / 1e8, feed: `Cairn ${pair} on Kinetiq Elysium (${feed})`, updatedAt: Number(updatedAt) };
    } catch (e) {
      // a reverted read is a stale or paused feed (GullyOracleFeed reverts then); anything else is the network
      if (e instanceof GullyError && /revert/i.test(e.message + (e.extra.hint ?? ""))) return { ok: false, why: "stale" };
      if (attempt === 0) await new Promise((r) => setTimeout(r, 1200));
    }
  }
  return { ok: false, why: "unreadable" };
}

// ---------- tools ----------

export const ROUTER_TOOLS: Tool[] = [
  {
    name: "router_chains",
    title: "RouterHouse: chains served",
    description: "Chains RouterHouse (the Gully Core router) quotes on, with each chain's venues count, limits and the tokens the order parser knows by symbol. Live read of the router's /sources. RouterHouse now has its own MCP server (https://mcp.routerhouse.xyz/mcp, or npx routerhouse mcp): prefer it; this tool stays for current users.",
    inputSchema: {},
    async run(ctx) {
      const rows = await Promise.all(
        ROUTER_CHAINS.map(async (c) => {
          try {
            const s = await sources(ctx, c.chainId);
            return { chainId: c.chainId, name: c.name, kind: c.kind, served: true, venues: s.sources.filter((x) => x.enabled).length, gullyCorePoolsOnly: s.sources.every((x) => x.execution === "gullycore-universal-router"), limits: s.limits ?? null, knownTokens: c.tokens.map((t) => t.symbol) };
          } catch (e) {
            return { chainId: c.chainId, name: c.name, kind: c.kind, served: false, reason: e instanceof GullyError ? e.message : "not reachable", knownTokens: c.tokens.map((t) => t.symbol) };
          }
        }),
      );
      return { data: { chains: rows }, source: "RouterHouse router API (app.gullycore.xyz)", notes: ["Native coin = 0x0000000000000000000000000000000000000000 in every router tool."] };
    },
  },
  {
    name: "router_venues",
    title: "RouterHouse: venues on a chain",
    description: "The venues (DEX pools and routers) RouterHouse compares on one chain, how each is executed, the router fee read on chain, and the per-chain limits. RouterHouse now has its own MCP server (https://mcp.routerhouse.xyz/mcp, or npx routerhouse mcp): prefer it; this tool stays for current users.",
    inputSchema: { chainId: chainIdS },
    async run(ctx, a: { chainId: number }) {
      const s = await sources(ctx, a.chainId);
      let fee: unknown = null;
      try {
        fee = await routerGet<unknown>(ctx, a.chainId, "fee-config");
      } catch {
        fee = { configured: null, note: "Fee config could not be read just now." };
      }
      return {
        data: {
          chainId: a.chainId,
          routers: s.routers,
          venues: s.sources.map((x) => ({ id: x.id, name: x.name, kind: x.kind, enabled: x.enabled, execution: x.execution === "gullycore-universal-router" ? "Gully Core pool (no router fee)" : "Other venue via the fill router (router fee applies)", target: x.target })),
          routerFee: fee,
          limits: s.limits ?? null,
        },
        chainId: a.chainId,
        source: "RouterHouse router API",
        notes: routerChain(a.chainId)?.kind === "testnet" ? ["Testnet: no real value."] : [],
      };
    },
  },
  {
    name: "router_quote",
    title: "RouterHouse: quote with venue comparison",
    description:
      "Quote an exact-input swap. Shows every venue that priced it, the route the router chose (by its fixed rules), the router fee, price impact, the minimum you get, and risk flags (thin liquidity, high impact, unverified token, fee-on-transfer signs, stale quote). Never builds or sends anything. RouterHouse now has its own MCP server (https://mcp.routerhouse.xyz/mcp, or npx routerhouse mcp): prefer it; this tool stays for current users.",
    inputSchema: { chainId: chainIdS, tokenIn: addr, tokenOut: addr, amountIn: rawAmount.optional(), amount: humanAmount.optional(), slippageBps: slippage, payment: paymentS },
    async run(ctx, a: { chainId: number; tokenIn: string; tokenOut: string; amountIn?: string; amount?: string; slippageBps?: number; payment?: Payment }) {
      // Paid quotes (off unless GULLY_MCP_X402=on): with a payment, or once the free limit is used up, the RouterHouse
      // Order API answers instead. It sells the call (x402) and keeps the receipts; nothing is charged here.
      const pay = ctx.cfg.x402.on ? paymentOf(ctx, a.payment) : null;
      if (!pay) {
        try {
          const x = await quoteWithFacts(ctx, a);
          return { data: quoteData(x), chainId: a.chainId, source: "RouterHouse router API (read on chain at the quoted block)", notes: NOTES };
        } catch (e) {
          if (!ctx.cfg.x402.on || !(e instanceof GullyError) || e.code !== "rate_limited") throw e;
        }
      }
      const tin = await tokenMeta(ctx, a.chainId, a.tokenIn);
      const amountIn = await resolveAmount(ctx, a.chainId, tin, a);
      const p = await paidQuote(ctx, { chainId: a.chainId, tokenIn: a.tokenIn, tokenOut: a.tokenOut, amountIn, ...(a.slippageBps !== undefined ? { slippageBps: a.slippageBps } : {}) }, pay);
      return { data: { paid: Boolean(p.payment), payment: p.payment, quote: p.quote }, chainId: a.chainId, source: "RouterHouse Order API (api.routerhouse.xyz)", notes: [...NOTES, ...(p.payment ? ["This call was paid for (x402). Keep payment.receipt for the calls left on it."] : [])] };
    },
  },
  {
    name: "router_explain",
    title: "RouterHouse: explain a quote in plain words",
    description: "Quote, then explain in plain words why the router chose that route, what the fee and price impact are, and the minimum you get. The words come from fixed templates over the quote's own numbers (no language model). RouterHouse now has its own MCP server (https://mcp.routerhouse.xyz/mcp, or npx routerhouse mcp): prefer it; this tool stays for current users.",
    inputSchema: { chainId: chainIdS, tokenIn: addr, tokenOut: addr, amountIn: rawAmount.optional(), amount: humanAmount.optional(), slippageBps: slippage },
    async run(ctx, a) {
      const x = await quoteWithFacts(ctx, a);
      const e = explainQuote(x.q, x.meta, ctx.now());
      return { data: { explanation: e.text, lines: e.lines, riskFlags: x.flags, quote: { requestId: x.q.requestId, blockNumber: x.q.blockNumber, expiresAt: x.q.expiresAt } }, chainId: a.chainId, source: "RouterHouse router API + fixed templates", notes: NOTES };
    },
  },
  {
    name: "router_build_order",
    title: "RouterHouse: build an UNSIGNED order",
    description:
      "Build the unsigned transaction(s) for a swap: approval step(s) first if the wallet has not approved yet, else the swap itself (already simulated by the router from the sender). Returns them for the user's own wallet to review and sign. This tool never signs, never sends, and refuses any step that does not call this chain's RouterHouse router or the input token's approve. RouterHouse now has its own MCP server (https://mcp.routerhouse.xyz/mcp, or npx routerhouse mcp): prefer it; this tool stays for current users.",
    inputSchema: { chainId: chainIdS, tokenIn: addr, tokenOut: addr, amountIn: rawAmount.optional(), amount: humanAmount.optional(), sender: addr.describe("The wallet that will sign."), recipient: addr.optional().describe("Who gets tokenOut. Default: sender."), slippageBps: slippage },
    async run(ctx, a: { chainId: number; tokenIn: string; tokenOut: string; amountIn?: string; amount?: string; sender: string; recipient?: string; slippageBps?: number }) {
      const chain = routerChain(a.chainId);
      if (!chain) throw new GullyError("not_available", `RouterHouse agent tools do not serve chain ${a.chainId}.`);
      if (!isAddress(a.sender) || a.sender.toLowerCase() === NATIVE) throw new GullyError("bad_input", "sender must be a real wallet address.");
      const tin = await tokenMeta(ctx, a.chainId, a.tokenIn);
      const tout = await tokenMeta(ctx, a.chainId, a.tokenOut);
      const amountIn = await resolveAmount(ctx, a.chainId, tin, a);
      const src = await sources(ctx, a.chainId);
      const body = { tokenIn: a.tokenIn, tokenOut: a.tokenOut, amountIn, sender: a.sender, ...(a.recipient ? { recipient: a.recipient } : {}), ...(a.slippageBps !== undefined ? { slippageBps: a.slippageBps } : {}) };
      const r = await ctx.http.postJsonStatus(routerUrl(ctx, a.chainId, "swap"), body);
      const err = (r.json as { error?: { code?: string; details?: { approvals?: { kind: string; token: string; spender: string; to: string; amount: string; data: string }[]; balance?: string } } })?.error;
      const fmtIn = (raw: string) => `${fromUnits(BigInt(raw), tin.decimals)} ${tin.symbol}`;
      const fmtOut = (raw: string) => `${fromUnits(BigInt(raw), tout.decimals)} ${tout.symbol}`;
      const common = { chainId: a.chainId, chain: chain.name, signer: a.sender, signs: "your wallet", sent: false };
      if (r.status === 409 && err?.code === "APPROVAL_REQUIRED" && Array.isArray(err.details?.approvals)) {
        const steps = err.details!.approvals!;
        checkSteps(a.chainId, src, a.tokenIn, steps);
        const txs: TxOut[] = steps.map((s, i) => ({
          step: i + 1,
          kind: s.kind === "permit2-approve" ? "permit2-approve" : "approve",
          chainId: a.chainId,
          from: a.sender,
          to: s.to,
          data: s.data,
          value: "0",
          gas: null,
          summary: s.kind === "permit2-approve" ? `Let the RouterHouse router (${s.spender}) use up to ${fmtIn(s.amount)} through Permit2, for a limited time.` : `Allow ${s.spender} to spend up to ${fmtIn(s.amount)} (exactly this swap's amount, not unlimited).`,
        }));
        return {
          data: { ...common, status: "approval_needed", transactions: txs, next: "After these approvals are confirmed on chain, call router_build_order again with the same inputs to get the swap transaction." },
          chainId: a.chainId,
          source: "RouterHouse router API",
          notes: ["Nothing was signed or sent. Your wallet shows each transaction before you sign.", ...(chain.kind === "testnet" ? ["Testnet: no real value."] : [])],
        };
      }
      if (r.status === 409 && err?.code === "INSUFFICIENT_BALANCE") throw new GullyError("bad_input", `The sender holds less ${tin.symbol} than ${fmtIn(amountIn)}.`, { details: { routerCode: err.code } });
      if (r.status >= 400) throw routerError(a.chainId, r.status, r.json);
      const d = (r.json as { data: { tx: { to: string; data: string; value: string; gas: string; from: string; chainId: number }; minAmountOut: string; deadline: number; recipient: string; simulation: unknown; quote: QuoteView } }).data;
      checkSteps(a.chainId, src, a.tokenIn, [{ kind: "swap", to: d.tx.to, data: d.tx.data }]);
      if (d.tx.from.toLowerCase() !== a.sender.toLowerCase() || Number(d.tx.chainId) !== a.chainId) throw new GullyError("upstream_error", "The router built a transaction for another sender or chain. Refused.");
      const [fin, fout] = await Promise.all([tokenFacts(ctx, a.chainId, tin), tokenFacts(ctx, a.chainId, tout)]);
      const flags = riskFlags({
        chainKind: chain.kind,
        priceImpactBps: typeof d.quote.priceImpactBps === "number" ? d.quote.priceImpactBps : null,
        slippageBps: d.quote.slippageBps,
        now: ctx.now(),
        expiresAt: d.deadline,
        venuesQuoted: 1 + d.quote.alternatives.length,
        amountOut: BigInt(d.quote.amountOut),
        gasCostInTokenOut: d.quote.route.gasCostInTokenOut === null ? null : BigInt(d.quote.route.gasCostInTokenOut),
        tokenIn: fin,
        tokenOut: fout,
      });
      const venue = src.sources.find((s) => s.id === d.quote.route.source)?.name ?? d.quote.route.source;
      const tx: TxOut = {
        step: 1,
        kind: "swap",
        chainId: a.chainId,
        from: a.sender,
        to: d.tx.to,
        data: d.tx.data,
        value: String(d.tx.value),
        gas: d.tx.gas ? String(d.tx.gas) : null,
        summary: `Swap ${fmtIn(amountIn)} for at least ${fmtOut(d.minAmountOut)} via ${venue}, sent to ${d.recipient}. Valid until ${new Date(d.deadline * 1000).toISOString()}.`,
      };
      return {
        data: { ...common, status: "ready", transactions: [tx], minAmountOut: d.minAmountOut, deadline: d.deadline, recipient: d.recipient, simulatedAtBlock: (d.simulation as { blockNumber?: string })?.blockNumber ?? null, riskFlags: flags },
        chainId: a.chainId,
        source: "RouterHouse router API (simulated from the sender)",
        notes: ["Nothing was signed or sent. Sign only after reading the transaction in your wallet.", ...NOTES],
      };
    },
  },
  {
    name: "router_parse_order",
    title: "RouterHouse: read a plain-language swap order",
    description:
      'Turn one sentence like "swap $50 of HYPE to 0x... on Elysium, max 1% slippage" into a structured order for the user to CONFIRM, plus the router_quote arguments. Anything that can be read more than one way is refused with the reason. It never quotes, builds or sends by itself.',
    inputSchema: { text: z.string().min(1).max(300).describe("One sentence: what to swap, how much, on which chain.") },
    async run(ctx, a: { text: string }) {
      const p = await modelParseOrder(ctx, a.text);
      if (!p.ok) throw new GullyError("bad_input", p.reason, { hint: p.hint, details: { refusal: p.code, parsedBy: p.parsedBy } });
      const o = p.order;
      const tin = o.tokenIn.kind === "known" ? { address: o.tokenIn.address, symbol: o.tokenIn.symbol, decimals: o.tokenIn.decimals, native: o.tokenIn.native, known: true } : await tokenMeta(ctx, o.chainId, o.tokenIn.address);
      let amountIn: string | null = null;
      let amountNote: string | null = null;
      if (o.amount.kind === "token") {
        amountIn = toBaseUnits(o.amount.value, tin.decimals).toString();
      } else if (o.tokenIn.kind === "known" && o.tokenIn.usdStable) {
        amountIn = toBaseUnits(o.amount.value, tin.decimals).toString();
        amountNote = `$${o.amount.value} of ${tin.symbol} is ${o.amount.value} ${tin.symbol} (a dollar stablecoin).`;
      } else if (o.tokenIn.kind === "known" && o.tokenIn.native) {
        const px = await nativeUsd(ctx, o.chainId);
        if (px.ok) {
          const units = Math.floor((Number(o.amount.value) / px.price) * 1e6) / 1e6; // 6 decimals, rounded down
          amountIn = toBaseUnits(units.toFixed(6), tin.decimals).toString();
          amountNote = `$${o.amount.value} at ${tin.symbol} = $${px.price.toFixed(4)} (${px.feed}, updated ${new Date(px.updatedAt * 1000).toISOString()}) is ${units.toFixed(6)} ${tin.symbol}. Price feed is beta.`;
        } else {
          const why = px.why === "unreadable" ? "the price feed could not be read just now (try again)" : px.why === "stale" ? `the ${tin.symbol} price feed is stale or paused` : `there is no price feed for ${tin.symbol}`;
          amountNote = `The dollar amount was not turned into a token amount: ${why}. Give the amount in ${tin.symbol}.`;
        }
      } else {
        amountNote = "A dollar amount is only turned into a token amount for stablecoins and native coins with a fresh Cairn feed. Give the amount in the token.";
      }
      return {
        data: {
          parsedBy: p.parsedBy,
          order: o,
          confirmRequired: true,
          confirm: amountIn ? `${o.confirm} That is ${fromUnits(BigInt(amountIn), tin.decimals)} ${tin.symbol}.` : o.confirm,
          amountNote,
          quoteArgs: amountIn ? { chainId: o.chainId, tokenIn: o.tokenIn.address, tokenOut: o.tokenOut.address, amountIn, slippageBps: o.slippageBps } : null,
        },
        chainId: o.chainId,
        source: p.parsedBy === "model" ? "fixed rules, with a model reading the sentence first (checked against your words)" : "fixed rules (no model)",
        notes: ["Show the user the confirm sentence and wait for a yes before quoting or building.", ...o.warnings],
      };
    },
  },
];
