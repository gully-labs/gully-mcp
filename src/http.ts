import type { Config } from "./config.js";

export type ErrorCode = "bad_input" | "timeout" | "rate_limited" | "upstream_error" | "not_found" | "not_available" | "too_large" | "payment_required";

/** A structured, user-safe error. Never contains keys, headers or raw upstream bodies. */
export class GullyError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public extra: { retryAfterSeconds?: number; status?: number; hint?: string; details?: unknown } = {},
  ) {
    super(message);
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface Http {
  getJson(url: string, opts?: { auth?: boolean }): Promise<unknown>;
  postJson(url: string, body: unknown, opts?: { auth?: boolean }): Promise<unknown>;
  /** Like postJson, but a 4xx answer with a JSON body is returned (not thrown), so callers can read structured refusals. */
  postJsonStatus(url: string, body: unknown, opts?: { auth?: boolean; headers?: Record<string, string> }): Promise<{ status: number; json: unknown }>;
  getJsonStatus(url: string, opts?: { auth?: boolean; headers?: Record<string, string> }): Promise<{ status: number; json: unknown; headers: Record<string, string> }>;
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
  async function once(url: string, init: RequestInit, auth: boolean, keepErrors = false): Promise<unknown> {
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
    if (keepErrors && res.status >= 400 && res.status < 600) {
      const t = await res.text();
      let json: unknown = null;
      try {
        json = t.length <= cfg.maxBytes ? JSON.parse(t) : null;
      } catch {
        json = null;
      }
      const headers: Record<string, string> = {};
      for (const k of ["x-payment", "content-type"]) {
        const v = res.headers.get(k);
        if (v) headers[k] = v.slice(0, 4000);
      }
      return { __status: res.status, json, headers };
    }
    if (res.status === 404) throw new GullyError("not_found", "The upstream service has no record for that request.", { status: 404 });
    if (!res.ok) throw new GullyError("upstream_error", `Upstream answered HTTP ${res.status}.`, { status: res.status });
    const len = Number(res.headers.get("content-length"));
    if (Number.isFinite(len) && len > cfg.maxBytes) throw new GullyError("too_large", "Upstream answer is larger than the size cap.");
    const text = await res.text();
    if (text.length > cfg.maxBytes) throw new GullyError("too_large", "Upstream answer is larger than the size cap.");
    try {
      if (!keepErrors) return JSON.parse(text);
      const headers: Record<string, string> = {};
      for (const k of ["x-payment-receipt", "x-payment-calls-remaining", "x-payment-expires", "x-ratelimit-tier"]) {
        const v = res.headers.get(k);
        if (v) headers[k] = v.slice(0, 400);
      }
      return { __status: res.status, json: JSON.parse(text), headers };
    } catch {
      throw new GullyError("upstream_error", "Upstream answered something that is not JSON.");
    }
  }

  return {
    getJson: (url, o) => once(url, { method: "GET" }, o?.auth ?? false),
    postJson: (url, body, o) =>
      once(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, o?.auth ?? false),
    async postJsonStatus(url, body, o) {
      const r = (await once(url, { method: "POST", headers: { "content-type": "application/json", ...(o?.headers ?? {}) }, body: JSON.stringify(body) }, o?.auth ?? false, true)) as { __status: number; json: unknown };
      return { status: r.__status, json: r.json };
    },
    async getJsonStatus(url, o) {
      const r = (await once(url, { method: "GET", headers: { ...(o?.headers ?? {}) } }, o?.auth ?? false, true)) as { __status: number; json: unknown; headers: Record<string, string> };
      return { status: r.__status, json: r.json, headers: r.headers };
    },
  };
}
