import { describe, expect, it } from "vitest";
import { connect, fakeFetch } from "./helpers.js";
// Recorded from https://api.askzayden.xyz/v1/ask on 2026-12-17 (trimmed): the gateway's real answer shape.
import askFx from "./fixtures/zayden-ask.json" with { type: "json" };

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

// The two 404 bodies the gateway gives for explain today: no route (PR not deployed) and the feature flag off.
const NO_ROUTE = { error: { message: "No route for POST /v1/explain. The gateway exposes /v1/chat/completions, /v1/ask.", type: "invalid_request_error", param: null, code: "not_found" } };
const SWITCHED_OFF = { error: { code: "not_switched_on", message: "Explain is not switched on yet." } };
const TX = "0x" + "ab".repeat(32);

describe("zayden_ask", () => {
  it("posts the question to the Zayden API and returns the answer with its sources", async () => {
    const log: { url: string; init?: RequestInit }[] = [];
    const { call, close } = await connect(fakeFetch([(u) => (u === "https://api.askzayden.xyz/v1/ask" ? askFx : undefined)], log));
    const r = await call("zayden_ask", { question: "What is Gully RPC?" });
    expect(r.isError).toBe(false);
    expect(JSON.parse(String(log[0]!.init?.body))).toEqual({ question: "What is Gully RPC?" });
    expect((log[0]!.init?.headers as Record<string, string>).authorization).toBeUndefined();
    expect(r.json.data.mode).toBe("retrieval_only");
    expect(r.json.data.answer).toBe(askFx.answer);
    expect(r.json.data.sources[0]).toEqual({ n: 1, title: "Gully Chain", section: "Which RPC to use", product: "Gully Studio", url: "https://docs.gullystudio.xyz/chain/#which-rpc-to-use" });
    expect(r.json.data.docsIndex.chunks).toBe(2104);
    expect(r.json.notes.join(" ")).toMatch(/not answering right now/);
    await close();
  });

  it("uses ZAYDEN_API_URL and never sends the Gully RPC key", async () => {
    const log: { url: string; init?: RequestInit }[] = [];
    const { call, close } = await connect(fakeFetch([(u) => (u.startsWith("https://zayden.test/v1/ask") ? askFx : undefined)], log), { ZAYDEN_API_URL: "https://zayden.test/", GULLY_API_KEY: "secret" });
    expect((await call("zayden_ask", { question: "hi there" })).isError).toBe(false);
    expect(JSON.stringify(log[0]!.init?.headers)).not.toContain("secret");
    await close();
  });

  it("turns gateway refusals into structured errors", async () => {
    const { client, call, close } = await connect(
      fakeFetch([
        (u, i) => (u.endsWith("/v1/ask") && String(i?.body).includes("busy") ? json(429, { error: { code: "rate_limited", message: "Slow down" } }, { "retry-after": "30" }) : undefined),
        (u, i) => (u.endsWith("/v1/ask") && String(i?.body).includes("index") ? json(503, { error: { code: "index_missing", message: "The docs index is not built yet." } }) : undefined),
        (u, i) => (u.endsWith("/v1/ask") && String(i?.body).includes("shape") ? { nope: true } : undefined),
      ]),
    );
    const rl = await call("zayden_ask", { question: "busy" });
    expect(rl.isError).toBe(true);
    expect(rl.json.error).toMatchObject({ code: "rate_limited", retryAfterSeconds: 30 });
    expect(rl.json.error.hint).not.toMatch(/GULLY_API_KEY/);
    expect((await call("zayden_ask", { question: "index" })).json.error.code).toBe("not_available");
    expect((await call("zayden_ask", { question: "shape" })).json.error.code).toBe("upstream_error");
    // under 2 characters: refused at the schema, before any network call
    expect(((await client.callTool({ name: "zayden_ask", arguments: { question: "x" } })) as { isError?: boolean }).isError).toBe(true);
    await close();
  });
});

describe("zayden_explain", () => {
  it("is not listed unless GULLY_MCP_ZAYDEN_EXPLAIN=on", async () => {
    const off = await connect(fakeFetch([]));
    const names = (await off.client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("zayden_ask");
    expect(names).not.toContain("zayden_explain");
    await off.close();
    const on = await connect(fakeFetch([]), { GULLY_MCP_ZAYDEN_EXPLAIN: "on" });
    expect((await on.client.listTools()).tools.map((t) => t.name)).toContain("zayden_explain");
    await on.close();
  });

  it("says 'not open yet' while the gateway has no route or the flag is off", async () => {
    for (const body of [NO_ROUTE, SWITCHED_OFF]) {
      const { call, close } = await connect(fakeFetch([(u) => (u.endsWith("/v1/explain") ? json(404, body) : undefined)]), { GULLY_MCP_ZAYDEN_EXPLAIN: "on" });
      const r = await call("zayden_explain", { input: TX });
      expect(r.isError).toBe(true);
      expect(r.json.error).toMatchObject({ code: "not_available", message: "Zayden Explain is not open yet." });
      await close();
    }
  });

  it("keeps a real not-found apart from 'not open', and passes an answer through", async () => {
    const { client, call, close } = await connect(
      fakeFetch([
        (u, i) => (u.endsWith("/v1/explain") && String(i?.body).includes("ab") ? json(404, { error: { code: "not_found", message: "No transaction with this hash on Base." } }) : undefined),
        (u) => (u.endsWith("/v1/explain") ? { kind: "address", chain: { id: 8453, name: "Base" }, summary: { source: "template", text: "A token contract." }, sources: [] } : undefined),
      ]),
      { GULLY_MCP_ZAYDEN_EXPLAIN: "on" },
    );
    const nf = await call("zayden_explain", { input: TX });
    expect(nf.json.error).toMatchObject({ code: "not_found", message: "No transaction with this hash on Base." });
    const ok = await call("zayden_explain", { input: "0x" + "11".repeat(20), chainId: 8453 });
    expect(ok.isError).toBe(false);
    expect(ok.json.network.chainId).toBe(8453);
    expect(ok.json.data.summary.text).toBe("A token contract.");
    expect(((await client.callTool({ name: "zayden_explain", arguments: { input: "hello" } })) as { isError?: boolean }).isError).toBe(true);
    await close();
  });
});
