// Live integration check. Run BY HAND, never in CI: it calls the public Gully endpoints.
//   npm run build && npm run integration
// Some networks filter Gully hosts. If the checks cannot connect, run it from another network or a server:
//   in a checkout there: npm ci && npm run build && node scripts/integration.mjs
// Exit code 1 if any check FAILS. "not_available" answers count as PASS when the tool says so honestly.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
const book = JSON.parse(readFileSync(new URL("../src/data/address-book.json", import.meta.url), "utf8"));
const VAULT = book.chains["485590"].contracts.vault.address; // a verified contract on Sourcify

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const client = new Client({ name: "gully-mcp-integration", version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli], env: { ...process.env } }));

const results = [];
async function tool(name, args) {
  const t0 = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const json = JSON.parse(r.content[0].text);
  return { json, ms: Date.now() - t0, isError: Boolean(r.isError) };
}
async function check(label, fn) {
  try {
    const out = await fn();
    results.push({ label, status: out.status ?? "PASS", note: out.note ?? "", ms: out.ms ?? 0 });
  } catch (e) {
    results.push({ label, status: "FAIL", note: String(e?.message ?? e).slice(0, 160), ms: 0 });
  }
}
const expectOk = async (name, args, note = (j) => "") => {
  const r = await tool(name, args);
  if (r.isError) {
    if (r.json.error.code === "not_available") return { status: "PASS", note: "not_available (honest): " + r.json.error.message.slice(0, 80), ms: r.ms };
    throw new Error(`${r.json.error.code}: ${r.json.error.message}`);
  }
  return { status: "PASS", note: note(r.json.data), ms: r.ms, data: r.json.data };
};

const INDEXER = process.env.GULLY_INDEXER_URL ?? "https://indexer.gullychain.xyz";
let token, holder, txHash, block;
await check("indexer reachable (/tokens)", async () => {
  const res = await fetch(`${INDEXER}/tokens`);
  const j = await res.json();
  const t = (j.tokens ?? []).find((x) => x.holders > 0 && x.liquidityUsd !== null) ?? j.tokens?.[0];
  if (!t) throw new Error("no tokens");
  token = t.address;
  holder = t.creator;
  return { note: `${j.tokens.length} tokens, using ${t.symbol}` };
});
await check("chain_info", () => expectOk("chain_info", {}, (d) => `${d.chains.length} chains`));
await check("get_balance native 485590", () => expectOk("get_balance", { chainId: 485590, address: holder ?? "0x0000000000000000000000000000000000000001" }, (d) => d.native + " ETH"));
await check("get_balance ERC-20 485590", () => expectOk("get_balance", { chainId: 485590, address: holder, token }, (d) => `${d.amount} ${d.symbol} ${d.value}`));
await check("get_token", () => expectOk("get_token", { address: token }, (d) => `${d.symbol} ${d.price} ${d.marketCap} liq ${d.liquidity} thin=${d.thin}`));
await check("get_token_holders 485590", () => expectOk("get_token_holders", { chainId: 485590, address: token, limit: 3 }, (d) => `count ${d.holderCount}`));
await check("get_trades (token)", async () => {
  const r = await expectOk("get_trades", { token, limit: 3 }, (d) => `${d.trades.length} trades`);
  txHash = r.data.trades[0]?.tx ?? null;
  block = r.data.trades[0]?.block ?? null;
  return r;
});
await check("get_account_activity", () => expectOk("get_account_activity", { address: holder, limit: 3 }, (d) => `name=${d.name} partial=${d.partial}`));
await check("resolve_name (reverse)", () => expectOk("resolve_name", { address: holder }, (d) => `name=${d.name}`));
await check("get_transaction", async () => (txHash ? expectOk("get_transaction", { chainId: 485590, hash: txHash }, (d) => d.status) : { status: "SKIP", note: "no trade tx" }));
await check("explain_transaction", async () => (txHash ? expectOk("explain_transaction", { chainId: 485590, hash: txHash }, (d) => `${d.facts.status}, call ${d.facts.call?.function ?? d.facts.call?.selector}`) : { status: "SKIP", note: "no trade tx" }));
await check("get_logs (bounded)", async () => (block ? expectOk("get_logs", { chainId: 485590, address: token, fromBlock: Math.max(0, Number(block) - 2000), limit: 5 }, (d) => `${d.returned}/${d.total} logs`) : { status: "SKIP", note: "no block" }));
await check("get_contract_source (Gully Core Vault)", () => expectOk("get_contract_source", { chainId: 485590, address: VAULT, includeAbi: false }, (d) => `${d.name} ${d.match} files=${d.files.length}`));
await check("call_contract Vault.balanceOf(vault, vault)", () => expectOk("call_contract", { chainId: 485590, address: VAULT, function: "balanceOf(address,address)", args: [VAULT, VAULT] }, (d) => JSON.stringify(d.result)));
await check("get_gully_core_addresses", () => expectOk("get_gully_core_addresses", { chainId: 485590, contract: "router" }, (d) => `${Object.keys(d.chains[0].contracts).length} matches`));
await check("quote_swap (485590 -> honest answer)", () => expectOk("quote_swap", { chainId: 485590, tokenIn: token, tokenOut: "0x0000000000000000000000000000000000000001", amountIn: "1000000" }, () => "quote or not_available"));
await check("get_token_holders Base (Holder Map)", () => expectOk("get_token_holders", { chainId: 8453, address: "0x4200000000000000000000000000000000000006", limit: 3 }, (d) => JSON.stringify(d.summary ?? {}).slice(0, 80)));
await check("security_scan_summary Base", () => expectOk("security_scan_summary", { chainId: 8453, address: "0x4200000000000000000000000000000000000006" }, () => "score read"));
await check("get_balance Base (keyless RPC)", () => expectOk("get_balance", { chainId: 8453, address: "0x4200000000000000000000000000000000000006" }, (d) => d.native + " ETH"));
await check("get_balance Elysium (keyless RPC)", () => expectOk("get_balance", { chainId: 99901, address: "0xeeA52db4B0233c4170cca7ef109aE70FE8f67F4c" }, (d) => d.native));
await check("search_docs", () => expectOk("search_docs", { query: "fees" }, (d) => `${d.results.length} results`));

await client.close();
const w = Math.max(...results.map((r) => r.label.length));
for (const r of results) console.log(`${r.status.padEnd(5)} ${r.label.padEnd(w)}  ${String(r.ms).padStart(5)} ms  ${r.note}`);
const fails = results.filter((r) => r.status === "FAIL").length;
console.log(`\n${results.length - fails} ok/skip, ${fails} failed`);
process.exit(fails ? 1 : 0);
