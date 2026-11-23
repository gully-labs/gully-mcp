/** Static facts and environment configuration. No secrets are ever logged or returned. */

export interface ChainInfo {
  chainId: number;
  name: string;
  slug: string; // Holder Map chain slug, when it covers the chain
  kind: "testnet" | "mainnet";
  gullyRpcKeyless: boolean;
  explorer: string | null;
  note?: string;
}

/** Chains Gully RPC serves keyless at /gullychain/evm/<id> (CLAUDE.md, 2026-11-11). Verify live with `npm run integration`. */
export const CHAINS: ChainInfo[] = [
  { chainId: 485590, name: "Gully Chain Testnet", slug: "gully-testnet", kind: "testnet", gullyRpcKeyless: true, explorer: "https://testnet.gullyscan.xyz", note: "Testnet: no real value." },
  { chainId: 99901, name: "Kinetiq Elysium", slug: "elysium", kind: "mainnet", gullyRpcKeyless: true, explorer: "https://elysium.kinetiq.xyz/explorer" },
  { chainId: 6714, name: "Anubis", slug: "anubis", kind: "mainnet", gullyRpcKeyless: true, explorer: null },
  { chainId: 4663, name: "Robinhood Chain", slug: "robinhood", kind: "mainnet", gullyRpcKeyless: true, explorer: null },
  { chainId: 8453, name: "Base", slug: "base", kind: "mainnet", gullyRpcKeyless: true, explorer: "https://basescan.org" },
  { chainId: 56, name: "BNB Smart Chain", slug: "bsc", kind: "mainnet", gullyRpcKeyless: true, explorer: "https://bscscan.com" },
];

export const chainById = (id: number) => CHAINS.find((c) => c.chainId === id);

export interface Config {
  rpcBase: string; // https://rpc.gullyrpc.xyz
  rpcProject: string; // keyless project path segment
  indexerUrl: string; // Gully Chain testnet indexer
  indexerChainId: number;
  sourcifyUrl: string;
  holderMapUrl: string;
  coreManifestUrl: string;
  coreRouterUrl: string;
  docsUrl: string;
  /** Optional Gully RPC key. Sent only as an Authorization header to Gully RPC hosts; never logged. */
  apiKey: string | undefined;
  timeoutMs: number;
  maxBytes: number; // response body cap per upstream call
  maxResultChars: number; // tool result cap
  userAgent: string;
}

const num = (v: string | undefined, d: number) => {
  const n = v === undefined ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const trim = (s: string) => s.replace(/\/+$/, "");
  return {
    rpcBase: trim(env.GULLY_RPC_URL ?? "https://rpc.gullyrpc.xyz"),
    rpcProject: env.GULLY_RPC_PROJECT ?? "gullychain",
    indexerUrl: trim(env.GULLY_INDEXER_URL ?? "https://indexer.gullychain.xyz"),
    indexerChainId: 485590,
    sourcifyUrl: trim(env.GULLY_SOURCIFY_URL ?? "https://verify.gullychain.xyz"),
    holderMapUrl: trim(env.GULLY_HOLDERMAP_URL ?? "https://gullylabs.xyz/api/holders"),
    coreManifestUrl: env.GULLY_CORE_MANIFEST_URL ?? "https://gullycore.xyz/manifest.json",
    coreRouterUrl: trim(env.GULLY_CORE_API_URL ?? "https://app.gullycore.xyz"),
    docsUrl: trim(env.GULLY_DOCS_URL ?? "https://docs.gullycore.xyz"),
    apiKey: env.GULLY_API_KEY?.trim() || undefined,
    timeoutMs: num(env.GULLY_MCP_TIMEOUT_MS, 10_000),
    maxBytes: num(env.GULLY_MCP_MAX_BYTES, 1_000_000),
    maxResultChars: num(env.GULLY_MCP_MAX_RESULT_CHARS, 20_000),
    userAgent: "gully-mcp/0.1.0",
  };
}
