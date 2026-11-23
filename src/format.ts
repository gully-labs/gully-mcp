/** USD-first money formatting and the Thin chip. */

export const THIN_LIQUIDITY_USD = 500;

export function usd(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "unpriced";
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(1)}K`;
  if (a >= 1) return `${sign}$${a.toFixed(2)}`;
  if (a === 0) return "$0";
  if (a >= 0.0001) {
    const t = a.toFixed(6).replace(/0+$/, "");
    const frac = t.split(".")[1] ?? "";
    return `${sign}$${frac.length < 2 ? a.toFixed(2) : t}`;
  }
  return `${sign}$${a.toExponential(2)}`;
}

/** "Thin" when liquidity is known and under $500. Unknown liquidity is never called thin or deep. */
export function thinChip(liquidityUsd: number | null | undefined): boolean | null {
  if (liquidityUsd === null || liquidityUsd === undefined || !Number.isFinite(liquidityUsd)) return null;
  return liquidityUsd < THIN_LIQUIDITY_USD;
}

export const TESTNET_NOTE = "Testnet: no real value.";

export const isAddress = (s: string): s is `0x${string}` => /^0x[0-9a-fA-F]{40}$/.test(s);
export const isHash = (s: string): s is `0x${string}` => /^0x[0-9a-fA-F]{64}$/.test(s);

/** Raw integer units to a decimal string with `decimals`, trimmed. */
export function fromUnits(raw: bigint, decimals: number): string {
  const neg = raw < 0n;
  const s = (neg ? -raw : raw).toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/** Cap arrays and long strings in untrusted upstream data before it reaches the model. */
export function clip(v: unknown, maxArray = 25, maxString = 500, depth = 0): unknown {
  if (typeof v === "string") return v.length > maxString ? v.slice(0, maxString) + "…" : v;
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.slice(0, maxArray).map((x) => clip(x, maxArray, maxString, depth + 1));
  if (v && typeof v === "object") {
    if (depth > 6) return "[nested]";
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = clip(x, maxArray, maxString, depth + 1);
    return out;
  }
  return v;
}
