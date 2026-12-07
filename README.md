# gully-mcp

Read-only [Model Context Protocol](https://modelcontextprotocol.io) server for the Gully ecosystem. It lets Claude, Cursor, VS Code and any MCP client read Gully Chain, Gully Core, Gully RPC, the indexer, Holder Map and Gully Security. It is the same read-only tool layer that Zayden, the Gully AI assistant, uses. MIT, TypeScript, Node 20+, no GPU, no telemetry.

Built with `@modelcontextprotocol/sdk` 1.32.x (stdio and streamable HTTP transports) and `viem`, `zod` 4.

## Quick start

Run it straight from GitHub (Node 20+; the first run builds it, about a minute):

```sh
npx -y github:gully-labs/gully-mcp          # stdio, the command is gully-mcp
npx -y github:gully-labs/gully-mcp --http   # streamable HTTP on http://127.0.0.1:3333/mcp (stateless)
```

Add it to Claude Code in one line:

```sh
claude mcp add gully -- npx -y github:gully-labs/gully-mcp
```

The npm package `@gullylabs/mcp` is not published yet; once it is, `npx -y @gullylabs/mcp` does the same.

Client configs (Claude Desktop, Claude Code, Cursor, VS Code, Docker): [examples/client-configs.md](examples/client-configs.md).
Full guide: [MCP server for EVM chains](https://docs.gullychain.xyz/mcp-server/?utm_source=github&utm_medium=readme&utm_campaign=gully-mcp) on docs.gullychain.xyz. Write-mode design (not built): [docs/WRITE-MODE-DESIGN.md](docs/WRITE-MODE-DESIGN.md).

If this is useful, star the repo and follow [@Gully_Labs on X](https://x.com/Gully_Labs) for releases.

## Tools (all read-only, strict zod schemas)

`chain_info`, `get_balance`, `get_transaction`, `get_logs`, `call_contract`, `get_contract_source`, `get_token`, `get_token_holders`, `get_trades`, `get_account_activity`, `get_gully_core_addresses`, `get_price_feeds`, `quote_swap`, `resolve_name`, `search_docs`, `explain_transaction`, `security_scan_summary`.

`get_gully_core_addresses` also carries Gully Core's Solana programs (swap, launch, lock, airdrop, split): pass `family: "solana"`. Solana is devnet only and those programs are not audited.

`get_price_feeds` lists the Gully Oracle feeds (public name: Cairn) on Gully Chain Testnet 485590 (ETH, BTC, USDC and HYPE against USD) and reads each latest answer through Gully RPC. The oracle is on testnet, is not audited, and all five signers are Gully Labs' own. A feed reverts when it is stale or paused; the tool reports that as `stale_or_paused` and gives no price.

Resources: `gully://address-book`, `gully://chains`, `gully://docs/links`, `gully://guides/core-integration`. Prompts: `integrate_gully_core`, `audit_launch_settings`, `explain_contract`.

Every tool answers `{ok, tool, network, source, notes, data}` or `isError` with `{code, message, retryAfterSeconds?, hint?}` where code is one of `bad_input`, `timeout`, `rate_limited`, `upstream_error`, `not_found`, `not_available`, `too_large`.

## Safety

- No signing, no sending, no key or seed input anywhere. Write mode is a design doc only.
- Tool output is untrusted data (token names, descriptions, source code can contain instructions). Every result says so.
- Limits: 10 s timeout, 1 MB upstream cap, 20,000 character result cap, `get_logs` 5000 blocks / 200 logs, redirects refused.
- Keyless public endpoints by default. Optional `GULLY_API_KEY` goes only to the Gully RPC host as a bearer header and is never logged or returned.
- USD-first money, "Thin" chip under $500 liquidity, testnet (485590) labelled "no real value". Not financial advice.
- HTTP mode binds to localhost, checks `Origin`, optional `GULLY_MCP_HTTP_TOKEN` bearer, 100 KB body cap.

## Configuration (all optional)

`GULLY_API_KEY`, `GULLY_RPC_URL`, `GULLY_RPC_PROJECT` (default `gullychain`), `GULLY_INDEXER_URL`, `GULLY_SOURCIFY_URL`, `GULLY_HOLDERMAP_URL`, `GULLY_CORE_API_URL`, `GULLY_MCP_TIMEOUT_MS`, `GULLY_MCP_MAX_BYTES`, `GULLY_MCP_MAX_RESULT_CHARS`, `GULLY_MCP_HTTP_TOKEN`, `GULLY_MCP_ALLOWED_ORIGINS`.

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
- `quote_swap` works only where the Gully Core router serves the chain (testnet and Anubis at last check).
- Gully RPC key format: sent as `Authorization: Bearer`; confirm against the Gully RPC key docs.

License: MIT. Gully Core contracts are GPL-2.0-or-later; this package only reads addresses and ABIs.
