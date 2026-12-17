# Directory listings (submission is the owner's)

Texts for MCP directories. Every claim here is checked against the code and the live API on 2026-12-17. Update them
when a tool opens or the npm package is published.

| Directory | What to submit | Blocker |
|---|---|---|
| Official MCP Registry (registry.modelcontextprotocol.io) | `server.json` in this folder, with `mcp-publisher` (GitHub login as gully-labs) | npm package must be published first; `package.json` already carries `mcpName` |
| Smithery (smithery.ai) | short + long text below, repo URL | none for a stdio listing from GitHub |
| mcp.so | short + long text below, repo URL | none |
| Glama (glama.ai/mcp/servers) | repo URL + short text | none |

## Name

Zayden MCP

## Short text (under 100 characters)

Ask Zayden about Gully products, with sources, and read Gully chains, tokens and routes. Read-only.

## Long text

Zayden MCP is the read-only MCP server of Zayden, the Gully AI assistant. Ask it about any Gully product
(Gully Chain, Gully Core, RouterHouse, Gully RPC, Gully ID, Gully Pay, Cairn, kre8) and the answer comes only from
the public Gully docs, with numbered sources and links. When the docs do not cover a question, it says so.

It also reads chains for your assistant: balances, transactions, logs, verified contracts, tokens, holders, trades,
Gully Core addresses, Cairn price feeds, and RouterHouse quotes with every venue compared. Nothing signs or sends: the
RouterHouse order tool returns unsigned transactions for the user to check.

Free and keyless. Works with Claude Desktop, Claude Code, Cursor, VS Code and any MCP client over stdio or streamable
HTTP. MIT licence, Node 20+.

Install: `npx -y github:gully-labs/gully-mcp` (npm package `@gullylabs/mcp` opens when published).

## Tags

mcp, web3, evm, blockchain, docs, defi, gully, zayden

## Status line (for the /download page)

Live from source; npm package opens when published.
