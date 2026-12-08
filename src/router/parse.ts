/**
 * Deterministic plain-language order parser for RouterHouse.
 *
 * It turns one short sentence ("swap $50 of HYPE to 0xabc... on Elysium, max 1% slippage") into a
 * structured order the user must confirm. It never picks a route, never signs, never sends.
 * Anything it cannot read in exactly one way is REFUSED with the reason; it never guesses.
 *
 * Supported shapes (exact input only; the router quotes exact input):
 *   swap|trade|convert|exchange|sell  <amount> <tokenIn>  to|for|into  <tokenOut>   on <chain>
 *   swap|...                          $<n> of <tokenIn>  to|for|into  <tokenOut>   on <chain>
 *   buy <tokenOut> with <amount> <tokenIn>                                         on <chain>
 *   buy <tokenOut> with $<n> of <tokenIn>                                          on <chain>
 *   buy $<n> of <tokenOut> with <tokenIn>                    (spend $n of tokenIn) on <chain>
 * Optional anywhere after a comma or in the sentence: "max 1% slippage", "slippage 0.5%", "slippage 50 bps".
 */

import { ROUTER_CHAINS, type KnownToken, type RouterChain } from "./tokens.js";

export const DEFAULT_SLIPPAGE_BPS = 50;
export const MAX_SLIPPAGE_BPS = 5000; // the router API's own cap
export const MAX_TEXT = 300;

export type TokenRef =
  | { kind: "known"; symbol: string; address: string; decimals: number; native: boolean; usdStable: boolean }
  | { kind: "address"; address: string };

export type Amount = { kind: "token"; value: string } | { kind: "usd"; value: string };

export interface ParsedOrder {
  action: "swap";
  type: "exactIn";
  chainId: number;
  chainName: string;
  chainKind: "mainnet" | "testnet";
  tokenIn: TokenRef;
  tokenOut: TokenRef;
  /** The amount of tokenIn to spend, as a token amount or a US-dollar amount. */
  amount: Amount;
  slippageBps: number;
  slippageSource: "user" | "default";
  /** One plain sentence the user confirms before anything is quoted or built. */
  confirm: string;
  warnings: string[];
}

export type RefusalCode =
  | "empty"
  | "too_long"
  | "unsafe_text"
  | "unrecognised"
  | "no_chain"
  | "chain_unknown"
  | "several_chains"
  | "cross_chain"
  | "several_orders"
  | "amount_unclear"
  | "exact_output"
  | "token_unknown"
  | "same_token"
  | "slippage_unclear"
  | "not_a_swap";

export type ParseResult = { ok: true; order: ParsedOrder } | { ok: false; code: RefusalCode; reason: string; hint?: string };

const refuse = (code: RefusalCode, reason: string, hint?: string): ParseResult => ({ ok: false, code, reason, ...(hint ? { hint } : {}) });

const NUM = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const TOKEN = String.raw`(0x[0-9a-f]{40}|[a-z][a-z0-9.]{0,15})`;

/** Words that mean this is not a single plain spot swap. */
const NOT_A_SWAP = /\b(leverage|leveraged|short|long|perp|perps|futures|margin|limit order|limit|stop|stop-loss|take profit|dca|every (day|week|hour|month)|recurring|repeat|loan|borrow|lend|stake|unstake|bridge|send|transfer|withdraw|deposit|approve|airdrop)\b/;
const SEVERAL = /\b(and then|then|and also|also swap|afterwards|after that|; )\b|;|\band (swap|sell|buy|trade|convert|exchange)\b/;
const VAGUE_AMOUNT = /\b(all|everything|max|maximum|half|some|a few|a bit|a little|entire|whole|rest|remaining|most)\b(?!\s*(?:\d|\.\d)*\s*%\s*slippage)/;

const esc = (a: string) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ALIASES = ROUTER_CHAINS.flatMap((c) => c.aliases.map((a) => ({ a, c }))).sort((x, y) => y.a.length - x.a.length);
const CHAIN_WORDS = ALIASES.map((x) => esc(x.a)).join("|");
const PREP = String.raw`\b(?:on|via|using|over)\s+(?:the\s+)?`;
const UNSERVED = new RegExp(PREP + String.raw`(ethereum|eth mainnet|arbitrum|optimism|polygon|solana|avalanche|hyperevm|anubis|sepolia)\b`);
const CHAIN_RE = () => new RegExp(PREP + `(${CHAIN_WORDS})` + String.raw`(?:\s+(?:chain|network|mainnet))?(?![a-z0-9])`, "g");
const FROM_CHAIN = new RegExp(String.raw`\b(?:from|between)\s+(?:the\s+)?(?:` + CHAIN_WORDS + String.raw`)\b`);

/** A chain is named only as "on <chain>" (or via/using/over), so a token symbol like BNB is never read as a chain. */
function findChain(text: string): { chain?: RouterChain; error?: ParseResult } {
  const un = text.match(UNSERVED);
  if (un) return { error: refuse("chain_unknown", `RouterHouse agent tools do not serve "${un[1]}" yet.`, "Served: Base, BNB Chain, Robinhood Chain, Kinetiq Elysium, Gully Chain Testnet.") };
  if (FROM_CHAIN.test(text)) return { error: refuse("cross_chain", "Cross-chain orders are not taken here.", 'Name one chain with "on <chain>".') };
  const hits = [...text.matchAll(CHAIN_RE())];
  const named = new Set(hits.map((m) => ALIASES.find((x) => x.a === m[1])!.c.chainId));
  if (named.size === 0) return { error: refuse("no_chain", "The order does not say which chain.", 'Add "on Base", "on BNB Chain", "on Robinhood" or "on Elysium".') };
  if (named.size > 1) return { error: refuse("several_chains", "The order names more than one chain.", "Cross-chain orders are not taken here. Name one chain.") };
  if (hits.length > 1) return { error: refuse("several_chains", "The chain is named more than once. Name it once.") };
  return { chain: ROUTER_CHAINS.find((c) => c.chainId === [...named][0])! };
}

function stripChain(text: string): string {
  return text.replace(CHAIN_RE(), " ");
}

function extractSlippage(text: string): { text: string; bps?: number; error?: ParseResult } {
  const pct = new RegExp(String.raw`(?:max(?:imum)?\s+|up\s+to\s+)?(?:slippage\s*(?:of|at|:|=)?\s*(?:max(?:imum)?\s+)?(${NUM})\s*(%|percent|bps|basis points)|(${NUM})\s*(%|percent|bps|basis points)\s*(?:max(?:imum)?\s+)?slippage)`, "g");
  const all = [...text.matchAll(pct)];
  const mentions = (text.match(/slippage/g) ?? []).length;
  if (mentions === 0) return { text };
  if (all.length !== 1 || mentions !== 1) return { text, error: refuse("slippage_unclear", "The slippage is not stated once with a number and a unit.", 'Write it like "max 1% slippage" or "slippage 50 bps".') };
  const m = all[0]!;
  const n = Number(m[1] ?? m[3]);
  const unit = (m[2] ?? m[4])!;
  const bps = unit === "bps" || unit === "basis points" ? n : n * 100;
  if (!Number.isInteger(Math.round(bps * 1000) / 1000) || !Number.isFinite(bps) || bps < 0 || bps !== Math.round(bps)) {
    return { text, error: refuse("slippage_unclear", "Slippage must be a whole number of basis points (0.01 % steps).") };
  }
  if (bps > MAX_SLIPPAGE_BPS) return { text, error: refuse("slippage_unclear", `Slippage over ${MAX_SLIPPAGE_BPS / 100}% is not accepted.`) };
  return { text: text.replace(m[0], " "), bps };
}

function resolveToken(word: string, chain: RouterChain): { ref?: TokenRef; error?: ParseResult } {
  if (/^0x[0-9a-f]{40}$/.test(word)) {
    const known = chain.tokens.find((t) => t.address.toLowerCase() === word);
    return { ref: known ? toRef(known) : { kind: "address", address: word } };
  }
  if (/^0x/.test(word)) return { error: refuse("token_unknown", `"${word}" looks like an address but is not 20 bytes.`) };
  const hits = chain.tokens.filter((t) => t.symbol.toLowerCase() === word || (t.aliases ?? []).includes(word));
  if (hits.length === 1) return { ref: toRef(hits[0]!) };
  if (hits.length > 1) return { error: refuse("token_unknown", `"${word}" matches more than one token on ${chain.name}.`, "Give the token as a 0x address.") };
  return {
    error: refuse("token_unknown", `"${word.toUpperCase()}" is not a token this parser knows on ${chain.name}. Symbols are not unique on chain, so it is not guessed.`, `Give it as a 0x address. Known here: ${chain.tokens.map((t) => t.symbol).join(", ")}.`),
  };
}

const toRef = (t: KnownToken): TokenRef => ({ kind: "known", symbol: t.symbol, address: t.address, decimals: t.decimals, native: Boolean(t.native), usdStable: Boolean(t.usdStable) });
const label = (r: TokenRef) => (r.kind === "known" ? `${r.symbol}${r.native ? " (native)" : ""}` : `${r.address.slice(0, 6)}…${r.address.slice(-4)} (by address: check it is the token you mean)`);

/** Parse one plain-language swap order. Pure: no network, no clock, no randomness. */
export function parseOrder(input: string): ParseResult {
  if (typeof input !== "string" || !input.trim()) return refuse("empty", "No order text.");
  if (input.length > MAX_TEXT) return refuse("too_long", `Orders must be one short sentence (at most ${MAX_TEXT} characters).`);
  // Only plain printable ASCII: blocks look-alike letters (Cyrillic "о" in a symbol), hidden characters and line breaks.
  if (!/^[\x20-\x7E]+$/.test(input)) return refuse("unsafe_text", "The order contains characters outside plain ASCII (look-alike letters, hidden characters or line breaks).", "Retype it with plain letters and digits.");
  let t = input.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  if (/\b(ignore|disregard|system prompt|instructions?|you are|pretend|override|jailbreak)\b/.test(t)) {
    return refuse("unsafe_text", "The order contains words that are not part of a swap order.", "Say only what to swap, how much, on which chain.");
  }
  if (SEVERAL.test(t)) return refuse("several_orders", "This looks like more than one order. One swap per order.");
  if (/\bto\s+0x[0-9a-f]{40}\s+(on|for)\s+0x|\b(recipient|receiver|send (it|them|the) to|pay to|deliver to)\b/.test(t)) {
    return refuse("not_a_swap", "Sending the output to another address is not taken here.", "The output goes to the wallet that signs.");
  }
  if (NOT_A_SWAP.test(t.replace(/\b(max(imum)? )?\d*\.?\d+ ?(%|percent|bps|basis points) ?(max(imum)? )?slippage\b|\bslippage\b[^,]*/g, " "))) {
    return refuse("not_a_swap", "Only a single spot swap at today's price is taken here (no limits, leverage, bridges, transfers or repeats).");
  }

  const ch = findChain(t);
  if (ch.error) return ch.error;
  const chain = ch.chain!;

  const sl = extractSlippage(t);
  if (sl.error) return sl.error;
  t = stripChain(sl.text).replace(/[,]/g, (m, i, s) => (/\d,\d/.test(s.slice(i - 1, i + 2)) ? "§" : " ")).replace(/\s+/g, " ").trim();
  if (t.includes("§")) return refuse("amount_unclear", "Write numbers without thousands separators (1000, not 1,000).");
  const badAddr = (t.match(/\b0x[0-9a-z]*/g) ?? []).find((w) => !/^0x[0-9a-f]{40}$/.test(w));
  if (badAddr) return refuse("token_unknown", `"${badAddr}" looks like an address but is not 20 bytes of hex.`);
  if (/\d(e|x)\d|\d_\d/.test(t.replace(/\b0x[0-9a-f]{40}\b/g, " "))) return refuse("amount_unclear", "Write the amount as a plain decimal number.");
  if (/-\s*\d|\bminus\b|\bnegative\b/.test(t)) return refuse("amount_unclear", "Amounts must be positive.");
  if (VAGUE_AMOUNT.test(t)) return refuse("amount_unclear", "Give an exact amount (no 'all', 'max', 'half').");
  t = t.replace(/\b(please|pls|kindly|i want to|i'd like to|i would like to|can you|could you|let's|lets|now|for me|swap order:?|order:?)\b/g, " ").replace(/\s+/g, " ").trim();

  const usd = String.raw`(?:\$\s?(${NUM})|(${NUM})\s?(?:usd|dollars?|bucks))`;
  const amountCount = (t.replace(/\b0x[0-9a-z]*/g, " ").match(new RegExp(String.raw`(?<![0-9a-z.])${NUM}(?![0-9a-z])`, "g")) ?? []).length;
  if (amountCount > 1) return refuse("amount_unclear", "The order has more than one number. Give one amount to spend.");
  if (amountCount < 1) return refuse("amount_unclear", "The order has no amount.", 'For example "swap 0.5 ETH to USDC on Base" or "swap $50 of HYPE to …".');

  const V = String.raw`(?:swap|trade|convert|exchange|sell)`;
  const TO = String.raw`(?:to|for|into)`;
  const forms: { re: RegExp; build: (m: RegExpMatchArray) => { inW: string; outW: string; amount: Amount } }[] = [
    { re: new RegExp(String.raw`^${V}\s+${usd}\s+(?:of|in|worth of)\s+${TOKEN}\s+${TO}\s+${TOKEN}$`), build: (m) => ({ amount: { kind: "usd", value: (m[1] ?? m[2])! }, inW: m[3]!, outW: m[4]! }) },
    { re: new RegExp(String.raw`^${V}\s+(${NUM})\s+${TOKEN}\s+${TO}\s+${TOKEN}$`), build: (m) => ({ amount: { kind: "token", value: m[1]! }, inW: m[2]!, outW: m[3]! }) },
    { re: new RegExp(String.raw`^buy\s+${TOKEN}\s+(?:with|using)\s+${usd}\s+(?:of|in|worth of)\s+${TOKEN}$`), build: (m) => ({ amount: { kind: "usd", value: (m[2] ?? m[3])! }, outW: m[1]!, inW: m[4]! }) },
    { re: new RegExp(String.raw`^buy\s+${TOKEN}\s+(?:with|using)\s+(${NUM})\s+${TOKEN}$`), build: (m) => ({ amount: { kind: "token", value: m[2]! }, outW: m[1]!, inW: m[3]! }) },
    { re: new RegExp(String.raw`^buy\s+${usd}\s+(?:of|worth of)\s+${TOKEN}\s+(?:with|using)\s+${TOKEN}$`), build: (m) => ({ amount: { kind: "usd", value: (m[1] ?? m[2])! }, outW: m[3]!, inW: m[4]! }) },
  ];
  let hit: { inW: string; outW: string; amount: Amount } | null = null;
  for (const f of forms) {
    const m = t.match(f.re);
    if (m) {
      hit = f.build(m);
      break;
    }
  }
  if (!hit) {
    if (new RegExp(String.raw`^buy\s+(${NUM})\s+${TOKEN}\s+(with|using)`).test(t)) {
      return refuse("exact_output", "Buying an exact amount of the output token is not taken: the router quotes exact input.", 'Say how much to spend, e.g. "buy X with 0.1 ETH".');
    }
    return refuse("unrecognised", "The order is not in a shape this parser reads.", 'Use e.g. "swap 0.5 ETH to USDC on Base, max 1% slippage".');
  }

  if (!(Number(hit.amount.value) > 0)) return refuse("amount_unclear", "The amount must be more than zero.");
  const inR = resolveToken(hit.inW, chain);
  if (inR.error) return inR.error;
  const outR = resolveToken(hit.outW, chain);
  if (outR.error) return outR.error;
  const tokenIn = inR.ref!;
  const tokenOut = outR.ref!;
  if (tokenIn.address.toLowerCase() === tokenOut.address.toLowerCase()) return refuse("same_token", "The order swaps a token into itself.");
  const pair = [tokenIn, tokenOut].map((r) => (r.kind === "known" ? r.symbol : ""));
  if ((pair.includes("ETH") && pair.includes("WETH")) || (pair.includes("BNB") && pair.includes("WBNB")) || (pair.includes("HYPE") && pair.includes("WHYPE"))) {
    return refuse("same_token", "Wrapping or unwrapping the native coin is not a swap; use the wrapped token contract directly.");
  }

  const slippageBps = sl.bps ?? DEFAULT_SLIPPAGE_BPS;
  const warnings: string[] = [];
  if (sl.bps === undefined) warnings.push(`No slippage given: the default ${DEFAULT_SLIPPAGE_BPS / 100}% is used.`);
  if (slippageBps > 300) warnings.push(`Slippage ${slippageBps / 100}% is high: you may get much less than the quote.`);
  if (tokenIn.kind === "address" || tokenOut.kind === "address") warnings.push("A token given by address is not checked by this parser: the quote reads its contract on chain.");
  if (chain.kind === "testnet") warnings.push("Testnet: no real value.");
  if (hit.amount.kind === "usd" && !(tokenIn.kind === "known" && tokenIn.usdStable)) warnings.push("The dollar amount is turned into a token amount at a price read at quote time; you confirm the token amount.");

  const amt = hit.amount.kind === "usd" ? `$${hit.amount.value} of ${label(tokenIn)}` : `${hit.amount.value} ${label(tokenIn)}`;
  const confirm = `Swap ${amt} for ${label(tokenOut)} on ${chain.name}, max slippage ${slippageBps / 100}%. Exact input. The router picks the route; nothing is signed until you sign it in your wallet.`;
  return {
    ok: true,
    order: { action: "swap", type: "exactIn", chainId: chain.chainId, chainName: chain.name, chainKind: chain.kind, tokenIn, tokenOut, amount: hit.amount, slippageBps, slippageSource: sl.bps === undefined ? "default" : "user", confirm, warnings },
  };
}

/** Decimal string to base units, exact. Refuses more fraction digits than the token has. */
export function toBaseUnits(value: string, decimals: number): bigint {
  if (!/^(\d+(\.\d+)?|\.\d+)$/.test(value)) throw new Error("not a plain decimal");
  const [w = "0", f = ""] = value.split(".");
  if (f.length > decimals) throw new Error(`more than ${decimals} decimal places`);
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}
