import type { Config } from "./config.js";

export type ErrorCode = "bad_input" | "timeout" | "rate_limited" | "upstream_error" | "not_found" | "not_available" | "too_large";

/** A structured, user-safe error. Never contains keys, headers or raw upstream bodies. */
export class GullyError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public extra: { retryAfterSeconds?: number; status?: number; hint?: string } = {},
  ) {
    super(message);
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface Http {
  getJson(url: string, opts?: { auth?: boolean }): Promise<unknown>;
  postJson(url: string, body: unknown, opts?: { auth?: boolean }): Promise<unknown>;
}

/** Only the Gully RPC host may receive the optional key. It is never sent anywhere else. */
export function isGullyRpcHost(url: string, cfg: Config): boolean {
  try {
    return new URL(url).host === new URL(cfg.rpcBase).host;
  } catch {
    return false;
  }
}

export function makeHttp(cfg: Config, fetchImpl: FetchLike = fetch as FetchLike): Http {
  async function once(url: string, init: RequestInit, auth: boolean): Promise<unknown> {
    const headers: Record<string, string> = {
      accept: "application/json",
      "user-agent": cfg.userAgent,
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    };
    if (auth && cfg.apiKey && isGullyRpcHost(url, cfg)) headers.authorization = `Bearer ${cfg.apiKey}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(url, { ...init, headers, signal: ctl.signal, redirect: "error" });
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        throw new GullyError("timeout", `Upstream did not answer within ${cfg.timeoutMs} ms.`, { hint: "Retry in a moment." });
      }
      throw new GullyError("upstream_error", "Could not reach the upstream service.", {
        hint: "Check your network; some networks filter Gully hosts.",
      });
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 429) {
      const ra = Number(res.headers.get("retry-after"));
      throw new GullyError("rate_limited", "Rate limited by the upstream service.", {
        status: 429,
        retryAfterSeconds: Number.isFinite(ra) && ra > 0 ? ra : 5,
        hint: "Wait and retry. Set GULLY_API_KEY for higher limits.",
      });
    }
    if (res.status === 404) throw new GullyError("not_found", "The upstream service has no record for that request.", { status: 404 });
    if (!res.ok) throw new GullyError("upstream_error", `Upstream answered HTTP ${res.status}.`, { status: res.status });
    const len = Number(res.headers.get("content-length"));
    if (Number.isFinite(len) && len > cfg.maxBytes) throw new GullyError("too_large", "Upstream answer is larger than the size cap.");
    const text = await res.text();
    if (text.length > cfg.maxBytes) throw new GullyError("too_large", "Upstream answer is larger than the size cap.");
    try {
      return JSON.parse(text);
    } catch {
      throw new GullyError("upstream_error", "Upstream answered something that is not JSON.");
    }
  }

  return {
    getJson: (url, o) => once(url, { method: "GET" }, o?.auth ?? false),
    postJson: (url, body, o) =>
      once(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, o?.auth ?? false),
  };
}
