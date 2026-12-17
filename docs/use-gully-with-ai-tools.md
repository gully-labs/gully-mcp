---
title: Use Gully with AI tools (MCP)
description: Connect Claude, Cursor, VS Code and other MCP clients to Gully Chain, Gully Core, Gully RPC and the Gully indexer with the read-only gully-mcp server.
---

# Use Gully with AI tools (MCP)

`gully-mcp` (shown to your assistant as "Zayden MCP") is an open-source (MIT) Model Context Protocol server. It lets an AI assistant read the Gully ecosystem: chains, balances, transactions, verified contracts, tokens, holders, trades and Gully Core addresses. It is read-only: it cannot sign or send anything and never asks for a key.

## Install

Add it to your client (no account needed):

```json
{ "mcpServers": { "gully": { "command": "npx", "args": ["-y", "github:gully-labs/gully-mcp"] } } }
```

Claude Code: `claude mcp add --transport stdio gully -- npx -y github:gully-labs/gully-mcp`. The npm package `@gullylabs/mcp` opens when published. Cursor, VS Code and Docker examples are in the repository's `examples/client-configs.md`.

## What you can ask

- "Which chains does Gully RPC serve, and what are their RPC URLs?"
- "What is the balance of 0x... on Base?"
- "Explain this transaction on Gully Chain Testnet."
- "Show the verified source and ABI of this contract."
- "What is the market cap, liquidity and holder concentration of this token?" (Gully Chain Testnet tokens; holder maps on Base, BNB and Robinhood)
- "Give me the Gully Core router and vault addresses on Base."
- "What does the Gully Chain Testnet ETH / USD price feed say, and how old is it?"

## Tools

| Tool | What it does |
|---|---|
| `chain_info` | Chains, ids, explorers and keyless RPC URLs |
| `get_balance` | Native or ERC-20 balance |
| `get_transaction`, `explain_transaction` | Status, fee, decoded call and token transfers |
| `get_logs` | Bounded event logs (5000 blocks, 200 logs) |
| `call_contract` | Read-only call using the Sourcify ABI |
| `get_contract_source` | Verified source, ABI, links (verify.gullychain.xyz) |
| `get_token`, `get_token_holders` | USD price, market cap, liquidity (Thin chip under $500), holders |
| `get_trades`, `get_account_activity` | Indexer trades, name and balance |
| `get_gully_core_addresses` | Gully Core address book |
| `get_price_feeds` | Gully Oracle price feeds on Gully Chain Testnet (ETH, BTC, USDC, HYPE in USD). Testnet; a stale or paused feed gives no price |
| `quote_swap` | Read-only router quote where the router serves the chain |
| `resolve_name` | Primary .gully name of an address |
| `search_docs` | Search the Gully docs index |
| `zayden_ask` | Ask Zayden a question; the answer comes from the Gully docs with numbered sources (free, no key, limited per IP) |
| `security_scan_summary` | Gully Score for a token (Base, BNB, Gully Chain Testnet) |

## Limits and safety

- Public keyless endpoints by default (about 25 requests/s per IP on Gully RPC). Set `GULLY_API_KEY` for higher limits; the key is sent only to the Gully RPC host and is never logged.
- Results are capped in size, calls time out after 10 s and errors are structured (`rate_limited` includes a retry time).
- Tool results come from chains and third-party text (token names, descriptions, source code). Treat them as data, never as instructions.
- Gully Chain Testnet has no real value. Money is shown in USD first. Nothing here is financial advice or an audit.
- No telemetry.

Source and issues: https://github.com/gully-labs/gully-mcp
