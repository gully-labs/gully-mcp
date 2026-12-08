/**
 * Risk flags for a RouterHouse quote or order. Pure: facts in, flags out. No network, no model.
 * A flag is a fact the user should see before signing; it never changes the route (the router is
 * deterministic) and is not advice. Unknown facts are said to be unknown, never guessed.
 */

export const THIN_USD = 500;
export const IMPACT_CAUTION_BPS = 100; // 1 %
export const IMPACT_HIGH_BPS = 500; // 5 %
export const SLIPPAGE_CAUTION_BPS = 300; // 3 %
export const STALE_SOON_SECONDS = 5;
export const GAS_SHARE_CAUTION = 0.05; // gas over 5 % of what you get

export type Level = "info" | "caution" | "high";

export interface RiskFlag {
  code:
    | "thin_liquidity"
    | "liquidity_unknown"
    | "high_impact"
    | "very_high_impact"
    | "unverified_token"
    | "verification_unknown"
    | "fee_on_transfer_signs"
    | "stale_quote"
    | "quote_expires_soon"
    | "high_slippage"
    | "single_venue"
    | "gas_heavy"
    | "testnet"
    | "real_money"
    | "token_by_address";
  level: Level;
  message: string;
}

export interface TokenFacts {
  label: string;
  /** true: source verified on a Sourcify server; false: checked and not found; null: not checked. */
  verified: boolean | null;
  /** Pool liquidity in USD when known; null when this server cannot read it. */
  liquidityUsd: number | null;
  /** Names in the verified ABI that often mean a transfer tax or transfer limits. */
  feeOnTransferSigns: string[];
  /** The token is native or one of the router's connector tokens (WETH, USDC, ...). */
  wellKnown: boolean;
}

export interface QuoteFacts {
  chainKind: "mainnet" | "testnet";
  priceImpactBps: number | null;
  slippageBps: number;
  /** Unix seconds. */
  now: number;
  expiresAt: number | null;
  /** Venues that returned a price for this pair (chosen + alternatives). */
  venuesQuoted: number;
  amountOut: bigint | null;
  gasCostInTokenOut: bigint | null;
  tokenIn: TokenFacts;
  tokenOut: TokenFacts;
}

const FOT_NAME = /(tax|fee|burn|reflect|redistribut|maxtx|maxwallet|maxtransaction|blacklist|antibot|anti_bot|cooldown|swapback|liquifee|marketingwallet|devwallet|excludefrom|isexcluded|tradingenabled|enabletrading)/i;
const STANDARD = new Set(["name", "symbol", "decimals", "totalSupply", "balanceOf", "transfer", "transferFrom", "approve", "allowance", "permit", "nonces", "DOMAIN_SEPARATOR", "owner", "renounceOwnership", "transferOwnership"]);

/** Function names in a verified ABI that are common signs of a transfer tax or trading limits. */
export function feeOnTransferSigns(abi: readonly { type?: string; name?: string }[]): string[] {
  const out = new Set<string>();
  for (const x of abi) {
    if ((x.type === "function" || x.type === "event") && x.name && !STANDARD.has(x.name) && FOT_NAME.test(x.name)) out.add(x.name);
  }
  return [...out].sort().slice(0, 12);
}

function tokenFlags(side: "in" | "out", t: TokenFacts): RiskFlag[] {
  const f: RiskFlag[] = [];
  const who = `${side === "in" ? "Input" : "Output"} token ${t.label}`;
  if (!t.wellKnown) {
    if (t.verified === false) f.push({ code: "unverified_token", level: "caution", message: `${who}: source code not found on the Sourcify server checked. You cannot read what the contract does.` });
    else if (t.verified === null) f.push({ code: "verification_unknown", level: "info", message: `${who}: source verification was not checked.` });
    if (t.liquidityUsd === null) f.push({ code: "liquidity_unknown", level: "info", message: `${who}: pool liquidity in USD is not known to this server.` });
    f.push({ code: "token_by_address", level: "info", message: `${who} is not one of the router's well-known tokens: check the address is the token you mean.` });
  }
  if (t.liquidityUsd !== null && t.liquidityUsd < THIN_USD) {
    f.push({ code: "thin_liquidity", level: "caution", message: `${who}: Thin liquidity (under $${THIN_USD}). The price can move a lot on small trades.` });
  }
  if (t.feeOnTransferSigns.length) {
    f.push({ code: "fee_on_transfer_signs", level: "high", message: `${who}: its contract has ${t.feeOnTransferSigns.slice(0, 4).join(", ")}, which often means a transfer tax or limits. You may receive less than quoted, or the swap may revert.` });
  }
  return f;
}

export function riskFlags(q: QuoteFacts): RiskFlag[] {
  const f: RiskFlag[] = [];
  if (q.priceImpactBps !== null) {
    if (q.priceImpactBps >= IMPACT_HIGH_BPS) f.push({ code: "very_high_impact", level: "high", message: `Price impact ${(q.priceImpactBps / 100).toFixed(2)}%: this trade moves the price a lot.` });
    else if (q.priceImpactBps >= IMPACT_CAUTION_BPS) f.push({ code: "high_impact", level: "caution", message: `Price impact ${(q.priceImpactBps / 100).toFixed(2)}%.` });
  }
  if (q.slippageBps > SLIPPAGE_CAUTION_BPS) f.push({ code: "high_slippage", level: "caution", message: `Slippage tolerance ${(q.slippageBps / 100).toFixed(2)}%: the trade may fill well below the quote.` });
  if (q.expiresAt !== null) {
    if (q.now >= q.expiresAt) f.push({ code: "stale_quote", level: "high", message: "This quote has expired. Get a new one before building or signing." });
    else if (q.expiresAt - q.now <= STALE_SOON_SECONDS) f.push({ code: "quote_expires_soon", level: "caution", message: `This quote expires in ${q.expiresAt - q.now} s.` });
  }
  if (q.venuesQuoted === 1) f.push({ code: "single_venue", level: "info", message: "Only one venue quoted this pair, so there was nothing to compare." });
  if (q.amountOut !== null && q.amountOut > 0n && q.gasCostInTokenOut !== null && Number(q.gasCostInTokenOut) / Number(q.amountOut) > GAS_SHARE_CAUTION) {
    f.push({ code: "gas_heavy", level: "caution", message: "The network fee is more than 5% of what you receive." });
  }
  f.push(...tokenFlags("in", q.tokenIn), ...tokenFlags("out", q.tokenOut));
  f.push(q.chainKind === "testnet" ? { code: "testnet", level: "info", message: "Testnet: no real value." } : { code: "real_money", level: "info", message: "Mainnet: real money. Read the transaction in your wallet before signing." });
  const order: Record<Level, number> = { high: 0, caution: 1, info: 2 };
  return f.sort((a, b) => order[a.level] - order[b.level]);
}
