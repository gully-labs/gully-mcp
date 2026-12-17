import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeFunctionData, parseAbi } from "viem";
import { createRunner } from "../src/index.js";
import { loadConfig } from "../src/config.js";
import { connect, fakeFetch, rpcRoute } from "./helpers.js";
import { usd, thinChip, fromUnits } from "../src/format.js";
import tokenFx from "./fixtures/token.json" with { type: "json" };
import sourcifyFx from "./fixtures/sourcify.json" with { type: "json" };

const TOKEN = "0x1111111111111111111111111111111111111111";
const ME = "0x2222222222222222222222222222222222222222";
const erc20 = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)", "function balanceOf(address) view returns (uint256)"]);
const sel = (fn: string) => encodeFunctionData({ abi: erc20, functionName: fn as never, args: fn === "balanceOf" ? [ME] : [] } as never).slice(0, 10);

describe("format", () => {
  it("is USD first and flags Thin only when liquidity is known", () => {
    expect(usd(10_000)).toBe("$10.0K");
    expect(usd(null)).toBe("unpriced");
    expect(usd(0)).toBe("$0");
    expect(thinChip(499)).toBe(true);
    expect(thinChip(500)).toBe(false);
    expect(thinChip(null)).toBeNull();
    expect(fromUnits(1_500_000_000_000_000_000n, 18)).toBe("1.5");
  });
});

describe("server surface", () => {
  it("lists every required tool, all read-only, and resources and prompts", async () => {
    const { client, close } = await connect(fakeFetch([]));
    const tools = (await client.listTools()).tools;
    const names = tools.map((t) => t.name).sort();
    for (const n of ["chain_info", "get_balance", "get_transaction", "get_logs", "call_contract", "get_contract_source", "get_token", "get_token_holders", "get_trades", "get_account_activity", "get_gully_core_addresses", "get_price_feeds", "quote_swap", "resolve_name", "search_docs", "explain_transaction", "security_scan_summary"]) {
      expect(names).toContain(n);
    }
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    // strict schemas: every input is a JSON-schema object
    expect(tools.every((t) => t.inputSchema.type === "object")).toBe(true);
    expect((await client.listResources()).resources.map((r) => r.uri)).toEqual(expect.arrayContaining(["gully://address-book", "gully://chains", "gully://guides/core-integration", "gully://docs/links"]));
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toEqual(expect.arrayContaining(["integrate_gully_core", "audit_launch_settings", "explain_contract"]));
    await close();
  });

  it("has no tool that signs or sends", async () => {
    const { client, close } = await connect(fakeFetch([]));
    const all = JSON.stringify((await client.listTools()).tools);
    expect(all).not.toMatch(/privateKey|private key|mnemonic|seed phrase|sendTransaction|eth_sendRawTransaction/i);
    await close();
  });
});

describe("tools", () => {
  it("chain_info is static", async () => {
    const { call, close } = await connect(fakeFetch([]));
    const r = await call("chain_info", { chainId: 485590 });
    expect(r.json.data.chains[0]).toMatchObject({ chainId: 485590, kind: "testnet", indexer: true, gullyCoreDeployed: true });
    expect(r.json.data.chains[0].rpc).toBe("https://rpc.gullyrpc.xyz/gullychain/evm/485590");
    expect(r.json.data.chains[0].links).toMatchObject({ app: "https://app.gullychain.xyz", publicRpc: "https://testnet-rpc.gullychain.xyz", bridge: "https://testnet-bridge.gullychain.xyz", explorer: "https://testnet.gullyscan.xyz" });
    await close();
  });

  it("rejects an unserved chain with a structured error", async () => {
    const { call, close } = await connect(fakeFetch([]));
    const r = await call("get_balance", { chainId: 1, address: ME });
    expect(r.isError).toBe(true);
    expect(r.json.error.code).toBe("bad_input");
    await close();
  });

  it("rejects malformed addresses at the schema", async () => {
    const { client, close } = await connect(fakeFetch([]));
    const r = (await client.callTool({ name: "get_balance", arguments: { chainId: 485590, address: "0x12" } })) as { isError?: boolean };
    expect(r.isError).toBe(true);
    await close();
  });

  it("get_balance native and ERC-20 (with testnet label)", async () => {
    const f = fakeFetch([
      rpcRoute({
        eth_getBalance: () => "0x" + (2n * 10n ** 18n).toString(16),
        eth_call: (p) => {
          const d: string = p[0].data;
          if (d.startsWith(sel("decimals"))) return encodeAbiParameters([{ type: "uint8" }], [6]);
          if (d.startsWith(sel("symbol"))) return encodeAbiParameters([{ type: "string" }], ["TST"]);
          return encodeAbiParameters([{ type: "uint256" }], [2_500_000n]);
        },
      }),
      (u) => (u.includes("/tokens/") ? tokenFx : undefined),
    ]);
    const { call, close } = await connect(f);
    const n = await call("get_balance", { chainId: 485590, address: ME });
    expect(n.json.data.native).toBe("2");
    expect(n.json.notes).toContain("Testnet: no real value.");
    const t = await call("get_balance", { chainId: 485590, address: ME, token: TOKEN });
    expect(t.json.data).toMatchObject({ amount: "2.5", symbol: "TST" });
    expect(t.json.data.value).toBe("$0.50");
    await close();
  });

  it("get_transaction reports status", async () => {
    const f = fakeFetch([
      rpcRoute({
        eth_getTransactionByHash: () => ({ hash: "0x" + "ab".repeat(32), from: ME, to: TOKEN, value: "0x0", blockNumber: "0x10", input: "0xa9059cbb", gasPrice: "0x1" }),
        eth_getTransactionReceipt: () => ({ status: "0x0", gasUsed: "0x5208", effectiveGasPrice: "0x2", logs: [] }),
      }),
    ]);
    const { call, close } = await connect(f);
    const r = await call("get_transaction", { chainId: 485590, hash: "0x" + "ab".repeat(32) });
    expect(r.json.data).toMatchObject({ status: "reverted", block: 16, feeNative: "0.000000000000042" });
    await close();
  });

  it("get_logs enforces the range cap", async () => {
    const f = fakeFetch([rpcRoute({ eth_blockNumber: () => "0x186a0" })]);
    const { call, close } = await connect(f);
    const r = await call("get_logs", { chainId: 485590, address: TOKEN, fromBlock: 0 });
    expect(r.isError).toBe(true);
    expect(r.json.error.message).toMatch(/5000 cap/);
    await close();
  });

  it("call_contract uses the Sourcify ABI and refuses state-changing functions", async () => {
    const f = fakeFetch([
      (u) => (u.includes("/v2/contract/") ? sourcifyFx : undefined),
      rpcRoute({ eth_call: () => encodeAbiParameters([{ type: "uint256" }], [42n]) }),
    ]);
    const { call, close } = await connect(f);
    const ok = await call("call_contract", { chainId: 485590, address: TOKEN, function: "totalSupply" });
    expect(ok.json.data.result).toBe("42");
    const bad = await call("call_contract", { chainId: 485590, address: TOKEN, function: "transfer", args: [ME, "1"] });
    expect(bad.isError).toBe(true);
    expect(bad.json.error.message).toMatch(/read-only/);
    await close();
  });

  it("get_token shows USD figures, the Thin chip and testnet note", async () => {
    const f = fakeFetch([(u) => (u.includes("/tokens/") ? tokenFx : undefined)]);
    const { call, close } = await connect(f);
    const r = await call("get_token", { address: TOKEN });
    expect(r.json.data).toMatchObject({ marketCap: "$10.0K MC", liquidity: "$67.87", thin: true, price: "$0.20" });
    expect(r.json.notes.join(" ")).toMatch(/untrusted/);
    await close();
  });

  it("get_token refuses chains the indexer does not cover", async () => {
    const { call, close } = await connect(fakeFetch([]));
    const r = await call("get_token", { address: TOKEN, chainId: 8453 });
    expect(r.json.error.code).toBe("not_available");
    await close();
  });

  it("maps upstream 429 to a structured rate_limited error with retry-after", async () => {
    const f = fakeFetch([() => new Response("", { status: 429, headers: { "retry-after": "7" } })]);
    const { call, close } = await connect(f);
    const r = await call("get_token", { address: TOKEN });
    expect(r.json.error).toMatchObject({ code: "rate_limited", retryAfterSeconds: 7 });
    await close();
  });

  it("get_gully_core_addresses filters by chain and name", async () => {
    const { call, close } = await connect(fakeFetch([]));
    const r = await call("get_gully_core_addresses", { chainId: 8453, contract: "vault" });
    const c = r.json.data.chains[0];
    expect(c.chainId).toBe(8453);
    expect(Object.keys(c.contracts).every((k) => k.toLowerCase().includes("vault"))).toBe(true);
    expect(c.contracts.vault).toMatch(/^0x[0-9a-fA-F]{40}$/);
    await close();
  });

  it("get_gully_core_addresses lists the Solana devnet programs when no chain is asked for, never as a mainnet", async () => {
    const { call, close } = await connect(fakeFetch([]));
    const all = await call("get_gully_core_addresses", { family: "solana" });
    expect(all.json.data.chains).toEqual([]);
    const s = all.json.data.solana[0];
    expect(s).toMatchObject({ family: "solana", cluster: "devnet", kind: "devnet", audited: false });
    expect(Object.keys(s.programs).sort()).toEqual(["airdrop", "cpSwap", "launch", "lock", "split"]);
    for (const a of Object.values(s.programs)) expect(a).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    expect(s.upgradeAuthority).toBe("8PFcZhTgnfmnHBwaVkQyMQUQNPD8T7frrmhvNVNJ7dJK");
    expect(all.json.notes.join(" ")).toMatch(/devnet SOL has no value/);
    expect(all.json.notes.join(" ")).not.toMatch(/audit/i);
    const lock = await call("get_gully_core_addresses", { contract: "lock" });
    expect(Object.keys(lock.json.data.solana[0].programs)).toEqual(["lock"]);
    for (const args of [{ chainId: 8453, contract: "vault" }, { family: "evm", contract: "vault" }]) {
      expect((await call("get_gully_core_addresses", args)).json.data.solana).toBeUndefined();
    }
    await close();
  });

  it("quote_swap says not_available when the router does not serve the chain", async () => {
    const f = fakeFetch([(u) => (u.includes("/quote") ? new Response("{}", { status: 404 }) : undefined)]);
    const { call, close } = await connect(f);
    const r = await call("quote_swap", { chainId: 8453, tokenIn: TOKEN, tokenOut: ME, amountIn: "1000" });
    expect(r.json.error.code).toBe("not_available");
    await close();
  });

  it("search_docs finds Gully Core fee docs", async () => {
    const { call, close } = await connect(fakeFetch([]));
    const r = await call("search_docs", { query: "fees" });
    expect(r.json.data.results[0].url).toMatch(/docs\.gullycore\.xyz/);
    await close();
  });

  it("explain_transaction decodes the call and ERC-20 transfers", async () => {
    const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
    const pad = (a: string) => "0x" + a.slice(2).padStart(64, "0");
    const input = encodeFunctionData({ abi: parseAbi(["function transfer(address to, uint256 value) returns (bool)"]), functionName: "transfer", args: [ME, 5n] });
    const f = fakeFetch([
      (u) => (u.includes("/v2/contract/") ? { abi: parseAbi(["function transfer(address to, uint256 value) returns (bool)"]), compilation: { name: "Tok" }, match: "exact_match" } : undefined),
      rpcRoute({
        eth_getTransactionByHash: () => ({ from: ME, to: TOKEN, value: "0x0", blockNumber: "0x1", input, gasPrice: "0x1" }),
        eth_getTransactionReceipt: () => ({ status: "0x1", gasUsed: "0x10", effectiveGasPrice: "0x1", logs: [{ address: TOKEN, topics: [transferTopic, pad(ME), pad(TOKEN)], data: "0x" + "05".padStart(64, "0") }] }),
      }),
    ]);
    const { call, close } = await connect(f);
    const r = await call("explain_transaction", { chainId: 485590, hash: "0x" + "cd".repeat(32) });
    const facts = r.json.data.facts;
    expect(facts.status).toBe("success");
    expect(facts.contract).toBe("Tok");
    expect(facts.call.function).toBe("transfer");
    expect(facts.erc20Transfers[0].rawValue).toBe("5");
    await close();
  });

  it("caps oversized results", async () => {
    const big = { token: { ...tokenFx.token, description: "x".repeat(100) } };
    const f = fakeFetch([(u) => (u.includes("/tokens/") ? big : undefined)]);
    const { call, close } = await connect(f, { GULLY_MCP_MAX_RESULT_CHARS: "700" });
    const r = await call("get_token", { address: TOKEN });
    expect(r.json.truncated).toBe(true);
    await close();
  });
});

describe("key handling", () => {
  it("sends GULLY_API_KEY only to the Gully RPC host and never in output", async () => {
    const log: { url: string; init?: RequestInit }[] = [];
    const f = fakeFetch([rpcRoute({ eth_getBalance: () => "0x0" }), (u) => (u.includes("/names/") ? { name: null } : undefined)], log);
    const { call, close } = await connect(f, { GULLY_API_KEY: "secret-key-123" });
    const r = await call("get_balance", { chainId: 485590, address: ME });
    await call("resolve_name", { address: ME });
    const rpcCall = log.find((l) => l.url.includes("/evm/"))!;
    expect((rpcCall.init!.headers as Record<string, string>).authorization).toBe("Bearer secret-key-123");
    const indexerCall = log.find((l) => l.url.includes("/names/"))!;
    expect((indexerCall.init!.headers as Record<string, string>).authorization).toBeUndefined();
    expect(r.text).not.toContain("secret-key-123");
    await close();
  });
});

describe("get_price_feeds (Gully Oracle)", () => {
  const FEEDS = {
    eth: "0xb55b79B62BA01A40950993bfc8a77bE1E6b31a29",
    btc: "0x00dD2a44a1702Fb91C40fc0f924999353f1E97fD",
    usdc: "0x46312F78F7B1886D82D2b30aB181BB9EDf140f10",
    hype: "0x11CE7D132c501711788EFf1490F935f2617a0c14",
  };
  const round = (answer: bigint, updatedAt: number) =>
    encodeAbiParameters([{ type: "uint80" }, { type: "int256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint80" }], [7n, answer, BigInt(updatedAt), BigInt(updatedAt), 7n]);

  it("lists the record without a network call when read is false", async () => {
    const { call, close } = await connect(fakeFetch([]));
    const r = await call("get_price_feeds", { read: false });
    expect(r.isError).toBe(false);
    expect(r.json.data).toMatchObject({ publicName: "Cairn", audited: false, decimals: 8, council: "0xE8efAE157A8523639C0FCb0147aD86636D36a2df", batcher: "0xcd294B4406f76B360f5CEf7765c3bcef095FEF01", signers: { count: 5, threshold: 3 } });
    expect(r.json.data.feeds.map((f: any) => [f.pair, f.address, f.status])).toEqual([
      ["ETH / USD", FEEDS.eth, "not_read"],
      ["BTC / USD", FEEDS.btc, "not_read"],
      ["USDC / USD", FEEDS.usdc, "not_read"],
      ["HYPE / USD", FEEDS.hype, "not_read"],
    ]);
    expect(r.json.notes.join(" ")).toMatch(/All five signers are Gully Labs' own/);
    expect(r.json.notes.join(" ")).not.toMatch(/audit/i);
    expect(r.json.notes.join(" ")).toMatch(/Testnet: no real value/);
    await close();
  });

  it("reads fresh answers in USD and reports a reverting feed as stale or paused, never as a price", async () => {
    const now = Math.floor(Date.now() / 1000);
    const seen: string[] = [];
    const f = fakeFetch([
      (url, init) => {
        if (!url.includes("/evm/485590")) return undefined;
        const body = JSON.parse(String(init?.body));
        seen.push(`${body.method}:${body.params[0].data}`);
        const to = String(body.params[0].to).toLowerCase();
        if (to === FEEDS.eth.toLowerCase()) return { jsonrpc: "2.0", id: body.id, result: round(166094000000n, now - 120) };
        if (to === FEEDS.usdc.toLowerCase()) return { jsonrpc: "2.0", id: body.id, result: round(99980000n, now - 30) };
        if (to === FEEDS.btc.toLowerCase()) return { jsonrpc: "2.0", id: body.id, error: { code: 3, message: "execution reverted: Stale" } };
        return new Response("bad gateway", { status: 502 });
      },
    ]);
    const { call, close } = await connect(f);
    const r = await call("get_price_feeds", {});
    // latestRoundData() only: nothing else is called
    expect(new Set(seen)).toEqual(new Set(["eth_call:0xfeaf968c"]));
    const by = Object.fromEntries(r.json.data.feeds.map((x: any) => [x.pair, x]));
    expect(by["ETH / USD"]).toMatchObject({ status: "fresh", price: "$1660.94", priceUsd: 1660.94, answerRaw: "166094000000", roundId: "7" });
    expect(by["ETH / USD"].ageSeconds).toBeGreaterThanOrEqual(120);
    expect(by["USDC / USD"]).toMatchObject({ status: "fresh", priceUsd: 0.9998 });
    expect(by["BTC / USD"].status).toBe("stale_or_paused");
    expect(by["BTC / USD"].priceUsd).toBeUndefined();
    expect(by["HYPE / USD"].status).toBe("unread");
    expect(by["HYPE / USD"].priceUsd).toBeUndefined();
    expect(r.json.network).toMatchObject({ chainId: 485590 });
    await close();
  });

  it("filters by pair and refuses other chains and unknown pairs", async () => {
    const { call, close } = await connect(fakeFetch([]));
    const one = await call("get_price_feeds", { pair: "eth/usd", read: false });
    expect(one.json.data.feeds).toHaveLength(1);
    expect(one.json.data.feeds[0].address).toBe(FEEDS.eth);
    expect((await call("get_price_feeds", { pair: "HYPE", read: false })).json.data.feeds[0].address).toBe(FEEDS.hype);
    const base = await call("get_price_feeds", { chainId: 8453, read: false });
    expect(base.isError).toBe(true);
    expect(base.json.error.code).toBe("not_available");
    const doge = await call("get_price_feeds", { pair: "DOGE", read: false });
    expect(doge.json.error.code).toBe("not_found");
    await close();
  });
});

describe("current facts", () => {
  it("guides and tool text carry no retired names or hosts", async () => {
    const { client, close } = await connect(fakeFetch([]));
    const guide = (await client.readResource({ uri: "gully://guides/core-integration" })).contents[0] as { text: string };
    const links = (await client.readResource({ uri: "gully://docs/links" })).contents[0] as { text: string };
    const all = guide.text + links.text + JSON.stringify((await client.listTools()).tools);
    expect(all).not.toMatch(/DeepCore|glUSD|GullyAI|gullychain\.xyz\/portal|\/\/rpc\.gullychain\.xyz|\/\/bridge\.gullychain\.xyz|scan\.elysp/);
    expect(links.text).toContain("https://app.gullychain.xyz");
    expect(links.text).toContain("https://testnet-rpc.gullychain.xyz");
    expect(links.text).toMatch(/PeddleSwap, the official DEX of Gully Chain/);
    await close();
  });
});

describe('createRunner (in-process)', () => {
  it('returns the same envelope as the server, validates input and refuses unknown tools', async () => {
    const f = fakeFetch([(u) => (u.includes('/tokens/') ? tokenFx : undefined)]);
    const r = createRunner(loadConfig({}), { fetch: f });
    const ok = await r.call('get_token', { address: TOKEN });
    const json = JSON.parse(ok.content[0]!.text);
    expect(json).toMatchObject({ ok: true, tool: 'get_token' });
    expect(json.data.marketCap).toBe('$10.0K MC');
    const bad = await r.call('get_balance', { chainId: 485590, address: '0x12' });
    expect(bad.isError).toBe(true);
    expect(JSON.parse(bad.content[0]!.text).error.code).toBe('bad_input');
    const unk = await r.call('send_transaction', {});
    expect(unk.isError).toBe(true);
    expect(r.tools.map((t) => t.name)).not.toContain('send_transaction');
    expect(r.tools.length).toBe(24); // zayden_explain is listed only with GULLY_MCP_ZAYDEN_EXPLAIN=on
  });
});
