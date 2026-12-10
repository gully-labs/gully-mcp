import { CHAINS, chainById, type ChainInfo, type Config } from "./config.js";
import { GullyError, type Http } from "./http.js";
import { isAddress } from "./format.js";
import type { Abi } from "viem";

export interface Ctx {
  cfg: Config;
  http: Http;
  rpc<T = unknown>(chainId: number, method: string, params: unknown[]): Promise<T>;
  chain(chainId: number): ChainInfo;
  abiFor(chainId: number, address: string): Promise<{ abi: Abi; name: string | null; match: string | null } | null>;
  requireIndexer(chainId: number): void;
  /** x402 receipt sent with this request (HTTP mode: X-Payment-Receipt header). Passed on to the RouterHouse API. */
  paymentReceipt?: string;
  /** x402 payment proof sent with this request (HTTP mode: X-PAYMENT header, as the agent wrote it). */
  xPayment?: string;
  /** Unix seconds; injectable for tests. */
  now(): number;
}

const ABI_TTL_MS = 10 * 60_000;

export function makeCtx(cfg: Config, http: Http, extra: { paymentReceipt?: string; xPayment?: string; now?: () => number } = {}): Ctx {
  const abiCache = new Map<string, { at: number; v: { abi: Abi; name: string | null; match: string | null } | null }>();
  let rpcId = 1;

  const ctx: Ctx = {
    cfg,
    http,
    ...(extra.paymentReceipt ? { paymentReceipt: extra.paymentReceipt } : {}),
    ...(extra.xPayment ? { xPayment: extra.xPayment } : {}),
    now: extra.now ?? (() => Math.floor(Date.now() / 1000)),
    chain(chainId) {
      const c = chainById(chainId);
      if (!c) {
        throw new GullyError("bad_input", `Chain ${chainId} is not served by this server.`, {
          hint: `Served chains: ${CHAINS.map((x) => `${x.chainId} (${x.name})`).join(", ")}. Call chain_info.`,
        });
      }
      return c;
    },
    async rpc<T>(chainId: number, method: string, params: unknown[]): Promise<T> {
      ctx.chain(chainId);
      const url = `${cfg.rpcBase}/${cfg.rpcProject}/evm/${chainId}`;
      const res = (await http.postJson(url, { jsonrpc: "2.0", id: rpcId++, method, params }, { auth: true })) as {
        result?: T;
        error?: { code?: number; message?: string };
      };
      if (res && res.error) {
        const msg = String(res.error.message ?? "RPC error").slice(0, 300);
        // execution reverts are an answer, not an outage
        throw new GullyError("upstream_error", `RPC error: ${msg}`, { hint: res.error.code === 3 ? "The call reverted." : undefined });
      }
      if (!res || !("result" in res)) throw new GullyError("upstream_error", "RPC answered without a result.");
      return res.result as T;
    },
    async abiFor(chainId, address) {
      if (!isAddress(address)) throw new GullyError("bad_input", "address must be a 0x address (20 bytes).");
      const key = `${chainId}:${address.toLowerCase()}`;
      const hit = abiCache.get(key);
      if (hit && Date.now() - hit.at < ABI_TTL_MS) return hit.v;
      let v: { abi: Abi; name: string | null; match: string | null } | null = null;
      try {
        const r = (await http.getJson(`${cfg.sourcifyUrl}/v2/contract/${chainId}/${address}?fields=abi,compilation`)) as {
          abi?: Abi;
          match?: string | null;
          compilation?: { name?: string };
        };
        if (Array.isArray(r.abi)) v = { abi: r.abi, name: r.compilation?.name ?? null, match: r.match ?? null };
      } catch (e) {
        if (!(e instanceof GullyError) || e.code !== "not_found") throw e;
      }
      abiCache.set(key, { at: Date.now(), v });
      return v;
    },
    requireIndexer(chainId) {
      if (chainId !== cfg.indexerChainId) {
        throw new GullyError("not_available", `The Gully indexer covers Gully Chain Testnet (${cfg.indexerChainId}) only.`, {
          hint: "For other chains use get_token_holders (Holder Map) or security_scan_summary.",
        });
      }
    },
  };
  return ctx;
}
