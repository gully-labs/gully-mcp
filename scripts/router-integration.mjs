// RouterHouse live check, QUOTE ONLY. Run by hand from a Gully box (the laptop's network filters some hosts):
//   npm run build && node scripts/router-integration.mjs
// Calls the public router API read routes only (sources, fee-config, quote). Builds nothing, signs nothing.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const N = "0x0000000000000000000000000000000000000000";
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const client = new Client({ name: "routerhouse-integration", version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli], env: { ...process.env } }));

const results = [];
async function run(label, name, args, note) {
  const t0 = Date.now();
  try {
    const r = await client.callTool({ name, arguments: args });
    const j = JSON.parse(r.content[0].text);
    if (r.isError && j.error.code === "not_available") {
      results.push({ label, status: "PASS", ms: Date.now() - t0, note: `not_available (honest): ${j.error.message.slice(0, 160)}` });
      return;
    }
    if (r.isError) throw new Error(`${j.error.code}: ${j.error.message}`);
    results.push({ label, status: "PASS", ms: Date.now() - t0, note: note(j.data) });
  } catch (e) {
    results.push({ label, status: "FAIL", ms: Date.now() - t0, note: String(e?.message ?? e).slice(0, 200) });
  }
}
const q = (d) => `${d.amountInFormatted} -> ${d.chosen.amountOutFormatted} via ${d.chosen.venue} (min ${d.chosen.minAmountOutFormatted}), fee ${d.routerFee.bps} bps, impact ${d.priceImpactBps} bps, ${d.venues.length} venues, flags ${d.riskFlags.map((f) => f.code).join(",")}, block ${d.blockNumber}`;

await run("router_chains", "router_chains", {}, (d) => d.chains.map((c) => `${c.chainId}:${c.served ? c.venues : "off"}`).join(" "));
for (const c of [8453, 56, 4663, 99901]) await run(`router_venues ${c}`, "router_venues", { chainId: c }, (d) => `${d.venues.length} venues, fee ${JSON.stringify(d.routerFee?.feeBps ?? d.routerFee?.configured)}`);
await run("router_quote Base ETH->USDC", "router_quote", { chainId: 8453, tokenIn: N, tokenOut: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: "0.01", slippageBps: 50 }, q);
await run("router_quote BNB BNB->USDT", "router_quote", { chainId: 56, tokenIn: N, tokenOut: "0x55d398326f99059fF775485246999027B3197955", amount: "0.02", slippageBps: 50 }, q);
await run("router_quote BNB USDC(18 dec)->USDT", "router_quote", { chainId: 56, tokenIn: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", tokenOut: "0x55d398326f99059fF775485246999027B3197955", amount: "10" }, q);
await run("router_quote Robinhood ETH->USDG", "router_quote", { chainId: 4663, tokenIn: N, tokenOut: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", amount: "0.005", slippageBps: 50 }, q);
await run("router_explain Base", "router_explain", { chainId: 8453, tokenIn: N, tokenOut: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: "0.01" }, (d) => d.explanation.slice(0, 240));
await run("router_parse_order Base", "router_parse_order", { text: "swap 0.01 ETH to USDC on Base, max 1% slippage" }, (d) => `${d.confirm} | args ${JSON.stringify(d.quoteArgs)}`);
await run("router_parse_order Elysium $ via Cairn", "router_parse_order", { text: "swap $5 of HYPE to 0x2222222222222222222222222222222222222222 on Elysium" }, (d) => `${d.amountNote} | args ${JSON.stringify(d.quoteArgs)}`);

await client.close();
const w = Math.max(...results.map((r) => r.label.length));
for (const r of results) console.log(`${r.status.padEnd(5)} ${r.label.padEnd(w)}  ${String(r.ms).padStart(5)} ms  ${r.note}`);
const fails = results.filter((r) => r.status === "FAIL").length;
console.log(`\n${results.length - fails} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
