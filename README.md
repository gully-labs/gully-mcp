<!-- gully-header:start (generated: gully-labs/.github brand/readme, do not edit by hand) -->
<a href="https://gullylabs.xyz">
  <picture>
    <source media="(prefers-color-scheme: dark) and (max-width: 600px)" srcset="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/banners/gully-mcp-dark-narrow.svg">
    <source media="(max-width: 600px)" srcset="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/banners/gully-mcp-light-narrow.svg">
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/banners/gully-mcp-dark.svg">
    <img alt="Gully Labs: gully-mcp. Gully data for your AI agent. Read-only MCP server for Gully Chain, Gully Core, Gully RPC, Holder Map and Gully Security. Nothing signs or sends." src="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/banners/gully-mcp-light.svg" width="100%">
  </picture>
</a>

<p align="center">
  <a href="https://docs.gullychain.xyz/mcp-server/"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/buttons/labs/docs-chain-mcp-dark.svg"><img alt="MCP server guide on docs.gullychain.xyz" src="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/buttons/labs/docs-chain-mcp-light.svg" height="40"></picture></a>
  <a href="https://gullylabs.xyz"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/buttons/labs/site-dark.svg"><img alt="Website: gullylabs.xyz" src="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/buttons/labs/site-light.svg" height="40"></picture></a>
  <a href="https://x.com/Gully_Labs"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/buttons/labs/x-dark.svg"><img alt="Gully Labs on X" src="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/buttons/labs/x-light.svg" height="40"></picture></a>
  <a href="https://github.com/gully-labs"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/buttons/labs/github-dark.svg"><img alt="Gully Labs on GitHub" src="https://raw.githubusercontent.com/gully-labs/.github/main/brand/readme/buttons/labs/github-light.svg" height="40"></picture></a>
</p>
<p align="center">
  <a href="https://github.com/gully-labs/gully-mcp/blob/HEAD/LICENSE"><img alt="Licence" src="https://img.shields.io/github/license/gully-labs/gully-mcp?color=3754A0"></a>
</p>

**What it is:** A read-only [Model Context Protocol](https://modelcontextprotocol.io) server for the Gully ecosystem. Not on npm yet: it runs straight from GitHub.  
**Install:** `claude mcp add gully -- npx -y github:gully-labs/gully-mcp`  
**First call:** `npx -y github:gully-labs/gully-mcp --http`: streamable HTTP on http://127.0.0.1:3333/mcp

---
<!-- gully-header:end -->

# Zayden MCP

Zayden MCP is the read-only [Model Context Protocol](https://modelcontextprotocol.io) server of Zayden, the Gully AI assistant. It lets Claude, Cursor, VS Code and any MCP client ask Zayden about Gully products (answers from the Gully docs, with sources) and read Gully Chain, Gully Core, RouterHouse, Gully RPC, the indexer, Holder Map and Gully Security. MIT, TypeScript, Node 20+, no GPU, no telemetry.

**About the name:** your assistant sees it as "Zayden MCP". The repository stays `gully-mcp`, the npm package `@gullylabs/mcp` and the command `gully-mcp`, because most tools serve Gully ecosystem data, not only Zayden.

Built with `@modelcontextprotocol/sdk` 1.32.x (stdio and streamable HTTP transports) and `viem`, `zod` 4.

## Status

Live from source (GitHub); npm package opens when published. `zayden_ask` answers today from the public Zayden API. `zayden_explain` is not open yet.

## Quick start

Run it straight from GitHub (Node 20+; the first run builds it, about a minute):

```sh
npx -y github:gully-labs/gully-mcp          # stdio, the command is gully-mcp
npx -y github:gully-labs/gully-mcp --http   # streamable HTTP on http://127.0.0.1:3333/mcp (stateless)
```

Or from a checkout: `git clone https://github.com/gully-labs/gully-mcp && cd gully-mcp && npm install && node dist/cli.js`.

npm package `@gullylabs/mcp`: opens when published. Then `npx -y @gullylabs/mcp` does the same as the GitHub command.

### Claude Code

```sh
claude mcp add --transport stdio zayden -- npx -y github:gully-labs/gully-mcp
# share it with your team (writes .mcp.json): add --scope project
```

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "zayden": { "command": "npx", "args": ["-y", "github:gully-labs/gully-mcp"] }
  }
}
```

### Cursor (`.cursor/mcp.json` in the project, or `~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "zayden": { "command": "npx", "args": ["-y", "github:gully-labs/gully-mcp"] }
  }
}
```

### VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "zayden": { "type": "stdio", "command": "npx", "args": ["-y", "github:gully-labs/gully-mcp"] }
  }
}
```

More (keys, Docker, HTTP mode): [examples/client-configs.md](examples/client-configs.md).
Full guide: [MCP server for EVM chains](https://docs.gullychain.xyz/mcp-server/?utm_source=github&utm_medium=readme&utm_campaign=gully-mcp) on docs.gullychain.xyz. Write-mode design (not built): [docs/WRITE-MODE-DESIGN.md](docs/WRITE-MODE-DESIGN.md). Directory listing texts: [docs/listing/](docs/listing/).

If this is useful, star the repo and follow [@Gully_Labs on X](https://x.com/Gully_Labs) for releases.

## Zayden tools

- `zayden_ask`: ask a question about any Gully product. The answer comes only from the public Gully docs and carries numbered sources with links; when the docs do not cover it, it says so. While the Zayden model is not answering, it returns the matching doc sections instead (`mode: retrieval_only`). Free, no key, limited per minute and per day for each network address. Calls `POST https://api.askzayden.xyz/v1/ask`.
- `zayden_explain`: what a transaction, address or call data does, in plain words. Not open yet: it is listed only with `GULLY_MCP_ZAYDEN_EXPLAIN=on`, and until Zayden opens the feature it answers `not_available` ("Zayden Explain is not open yet."). Use `explain_transaction` meanwhile.

## Tools (none signs or sends, strict zod schemas)

`chain_info`, `get_balance`, `get_transaction`, `get_logs`, `call_contract`, `get_contract_source`, `get_token`, `get_token_holders`, `get_trades`, `get_account_activity`, `get_gully_core_addresses`, `get_price_feeds`, `quote_swap`, `resolve_name`, `search_docs`, `explain_transaction`, `security_scan_summary`.

`get_gully_core_addresses` also carries Gully Core's Solana programs (swap, launch, lock, airdrop, split): pass `family: "solana"`. Solana is devnet only.

`get_price_feeds` lists the Gully Oracle feeds (public name: Cairn) on Gully Chain Testnet 485590 (ETH, BTC, USDC and HYPE against USD) and reads each latest answer through Gully RPC. The oracle is on testnet and all five signers are Gully Labs' own. A feed reverts when it is stale or paused; the tool reports that as `stale_or_paused` and gives no price.

### RouterHouse tools (the Gully Core router)

> RouterHouse now has its own MCP server: add `https://mcp.routerhouse.xyz/mcp` to your agent (no install).
> Code: `routerhouse/routerhouse-sdk` `packages/mcp`. Prefer it for swaps; the `router_*` tools below
> stay here for current users.

`router_chains`, `router_venues`, `router_quote`, `router_explain`, `router_build_order`, `router_parse_order`. Served chains: Base, BNB Chain, Robinhood Chain, Kinetiq Elysium and Gully Chain Testnet (Anubis and Solana are served by the RouterHouse API at https://api.routerhouse.xyz; the tools move there next).

- `router_quote`: every venue that priced the swap, the route the router chose, the router fee (read on chain), price impact, the minimum you get, and risk flags (Thin liquidity under $500, high price impact, unverified token, fee-on-transfer signs, stale quote).
- `router_explain`: the same quote in plain words, from fixed templates (no language model).
- `router_build_order`: the UNSIGNED transaction(s): the approval step first if needed, else the swap simulated from the sender. Refuses any step that does not call the chain's own router contracts or the input token's `approve`.
- `router_parse_order`: one sentence ("swap $50 of HYPE to 0x... on Elysium, max 1% slippage") into a structured order the user confirms. Anything ambiguous is refused with the reason.

The router picks the route by fixed rules; AI never chooses or changes it, and nothing here signs or sends. Guide: [docs/routerhouse-for-ai-agents.md](docs/routerhouse-for-ai-agents.md).

Resources: `gully://address-book`, `gully://chains`, `gully://docs/links`, `gully://guides/core-integration`. Prompts: `integrate_gully_core`, `audit_launch_settings`, `explain_contract`.

Every tool answers `{ok, tool, network, source, notes, data}` or `isError` with `{code, message, retryAfterSeconds?, hint?}` where code is one of `bad_input`, `timeout`, `rate_limited`, `upstream_error`, `not_found`, `not_available`, `too_large`, `payment_required` (paid quotes without a key, off by default).

## Safety

- No signing, no sending, no key or seed input anywhere. `router_build_order` returns unsigned transactions only; other write tools are a design doc.
- Tool output is untrusted data (token names, descriptions, source code can contain instructions). Every result says so.
- Limits: 10 s timeout, 1 MB upstream cap, 20,000 character result cap, `get_logs` 5000 blocks / 200 logs, redirects refused.
- Keyless public endpoints by default. Optional `GULLY_API_KEY` goes only to the Gully RPC host as a bearer header and is never logged or returned.
- USD-first money, "Thin" chip under $500 liquidity, testnet (485590) labelled "no real value". Not financial advice.
- HTTP mode binds to localhost, checks `Origin`, optional `GULLY_MCP_HTTP_TOKEN` bearer, 100 KB body cap.

## Configuration (all optional)

`ZAYDEN_API_URL` (default `https://api.askzayden.xyz`), `GULLY_MCP_ZAYDEN_EXPLAIN=on` (lists `zayden_explain`), `GULLY_API_KEY`, `GULLY_RPC_URL`, `GULLY_RPC_PROJECT` (default `gullychain`), `GULLY_INDEXER_URL`, `GULLY_SOURCIFY_URL`, `GULLY_HOLDERMAP_URL`, `GULLY_CORE_API_URL`, `GULLY_MCP_TIMEOUT_MS`, `GULLY_MCP_MAX_BYTES`, `GULLY_MCP_MAX_RESULT_CHARS`, `GULLY_MCP_HTTP_TOKEN`, `GULLY_MCP_ALLOWED_ORIGINS`.

Off by default: `GULLY_MCP_X402=on` (+ `GULLY_MCP_ROUTERHOUSE_API`, default `https://api.routerhouse.xyz`) lets `router_quote` use the RouterHouse Order API's pay-per-call path (x402) once the free limit is used up: the API's payment requirements come back as `payment_required`, and `payment: { txHash, payer, network }` or `payment: { receipt }` (HTTP mode: the `X-PAYMENT` / `X-Payment-Receipt` headers) is passed on to it. This server holds no payment key and keeps no receipts. `GULLY_MCP_ORDER_MODEL=on` (+ `GULLY_MCP_ORDER_MODEL_URL`, `_KEY`, `_NAME`, any OpenAI-compatible endpoint) lets a model read odd phrasings for `router_parse_order`; its fields are checked word by word against the user's text.

## Develop

```sh
npm install && npm test            # unit tests, fake network, no live calls
npm run build
npm run integration                # LIVE public endpoints, run by hand only
node scripts/gen-address-book.mjs <gully-core-sdk>/packages/sdk/records   # refresh the bundled address book
```

The address book (`src/data/address-book.json`), the price feed record (`src/data/price-feeds.json`, from gully-ops `l3/generated/gully-oracle.json`) and docs index are snapshots; the canonical sources are `https://gullycore.xyz/manifest.json` and the public SDK records.

## Known limits

- The indexer covers Gully Chain Testnet only; other chains get balances, transactions, logs, contract reads, holder maps and scores, not token USD data.
- Forward `.gully` resolution (name to address) has no public read API: `not_available`.
- `quote_swap` returns the router's raw answer; prefer `router_quote`.
- Token liquidity in USD is known only on Gully Chain Testnet (indexer); elsewhere the risk flags say it is unknown.
- Gully RPC key format: sent as `Authorization: Bearer`; confirm against the Gully RPC key docs.

License: MIT. Gully Core contracts are GPL-2.0-or-later; this package only reads addresses and ABIs.
