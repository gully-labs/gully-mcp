/**
 * Tokens the plain-language parser may resolve by symbol, per chain. Addresses are the router's own
 * connector tokens (gully-core-app packages/router-core/src/venues.ts) and decimals were read on chain
 * on 2026-12-08. Any other token must be given as a 0x address: a symbol that is not in this list is
 * refused, never guessed (symbols are not unique on chain).
 */

export const NATIVE = "0x0000000000000000000000000000000000000000";

export interface KnownToken {
  symbol: string;
  address: string;
  decimals: number;
  /** A US-dollar stablecoin: "$50 of USDC" means 50 USDC. Nothing else is treated as $1. */
  usdStable?: boolean;
  native?: boolean;
  /** Extra words people use for it. */
  aliases?: string[];
}

export interface RouterChain {
  chainId: number;
  name: string;
  kind: "mainnet" | "testnet";
  aliases: string[];
  tokens: KnownToken[];
  /** Cairn feed (Kinetiq Elysium mainnet) that prices the native coin in USD, when one exists. */
  nativeUsdFeed?: string;
}

/** Cairn (Gully Oracle) feeds on Kinetiq Elysium 99901 mainnet, 8 decimals, heartbeat 1 h (beta, not audited). */
export const CAIRN_ELYSIUM_FEEDS: Record<string, string> = {
  "ETH / USD": "0x125BD87b7A65c8d3830F55cD63b2c83c9518ab43",
  "HYPE / USD": "0xE521eCfb4F0385f1eb674b26Cb504dCCA128B198",
};

export const ROUTER_CHAINS: RouterChain[] = [
  {
    chainId: 8453,
    name: "Base",
    kind: "mainnet",
    aliases: ["base"],
    nativeUsdFeed: "ETH / USD",
    tokens: [
      { symbol: "ETH", address: NATIVE, decimals: 18, native: true, aliases: ["ether"] },
      { symbol: "WETH", address: "0x4200000000000000000000000000000000000006", decimals: 18 },
      { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6, usdStable: true },
    ],
  },
  {
    chainId: 56,
    name: "BNB Chain",
    kind: "mainnet",
    aliases: ["bnb", "bnb chain", "bsc", "bnb smart chain", "binance smart chain"],
    tokens: [
      { symbol: "BNB", address: NATIVE, decimals: 18, native: true },
      { symbol: "WBNB", address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", decimals: 18 },
      { symbol: "USDT", address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18, usdStable: true },
      // Binance-Peg USDC: 18 decimals on BNB Chain, not 6.
      { symbol: "USDC", address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimals: 18, usdStable: true },
    ],
  },
  {
    chainId: 4663,
    name: "Robinhood Chain",
    kind: "mainnet",
    aliases: ["robinhood", "robinhood chain"],
    nativeUsdFeed: "ETH / USD",
    tokens: [
      { symbol: "ETH", address: NATIVE, decimals: 18, native: true, aliases: ["ether"] },
      { symbol: "WETH", address: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73", decimals: 18 },
      { symbol: "USDG", address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", decimals: 6, usdStable: true },
    ],
  },
  {
    chainId: 99901,
    name: "Kinetiq Elysium",
    kind: "mainnet",
    aliases: ["elysium", "kinetiq", "kinetiq elysium"],
    nativeUsdFeed: "HYPE / USD",
    tokens: [
      { symbol: "HYPE", address: NATIVE, decimals: 18, native: true },
      { symbol: "WHYPE", address: "0xceeB06009b870430aC2872e3ba875aB6A9AB6699", decimals: 18 },
    ],
  },
  {
    chainId: 485590,
    name: "Gully Chain Testnet",
    kind: "testnet",
    aliases: ["gully chain testnet", "gully testnet", "gully chain"],
    tokens: [
      { symbol: "ETH", address: NATIVE, decimals: 18, native: true },
      { symbol: "WETH", address: "0x26aCCCb2e98ca9e067E58668Aa3B101beF432754", decimals: 18 },
      { symbol: "USDC.E", address: "0x65Ba03c6FA90Ed549f465D4c8f2e784D6eEB7E76", decimals: 6, usdStable: true, aliases: ["usdc"] },
    ],
  },
];

export const routerChain = (id: number) => ROUTER_CHAINS.find((c) => c.chainId === id);

export function knownToken(chainId: number, address: string): KnownToken | undefined {
  return routerChain(chainId)?.tokens.find((t) => t.address.toLowerCase() === address.toLowerCase());
}
