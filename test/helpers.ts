import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../src/config.js";
import { createServer } from "../src/server.js";
import type { FetchLike } from "../src/http.js";

export type Route = (url: string, init?: RequestInit) => unknown | Response | undefined;

/** A fake network: routes return JSON (or a Response). Unmatched calls fail loudly: unit tests never touch the network. */
export function fakeFetch(routes: Route[], log: { url: string; init?: RequestInit }[] = []): FetchLike {
  return async (url, init) => {
    log.push({ url, init });
    for (const r of routes) {
      const v = r(url, init);
      if (v === undefined) continue;
      if (v instanceof Response) return v;
      return new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error(`unexpected network call in unit test: ${url}`);
  };
}

export const rpcRoute =
  (handlers: Record<string, (params: any[]) => unknown>): Route =>
  (url, init) => {
    if (!url.includes("/evm/")) return undefined;
    const body = JSON.parse(String(init?.body));
    const h = handlers[body.method];
    if (!h) return { jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "method not found" } };
    return { jsonrpc: "2.0", id: body.id, result: h(body.params) };
  };

export async function connect(fetchImpl: FetchLike, env: NodeJS.ProcessEnv = {}, opts: { now?: () => number; paymentReceipt?: string; xPayment?: string } = {}) {
  const server = createServer({ config: loadConfig(env), fetch: fetchImpl, ...opts });
  const client = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { isError: Boolean(r.isError), json: JSON.parse(r.content[0]!.text), text: r.content[0]!.text };
  };
  return { client, call, close: () => client.close() };
}
