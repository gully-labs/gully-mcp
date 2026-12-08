# RouterHouse for AI agents (draft)

RouterHouse is the Gully Core router: one API that compares the DEX venues on a chain and returns the
best route by fixed rules. This page is for people who connect an AI agent (Claude, Cursor, any MCP
client, or your own agent) to it through the Gully MCP server.

> Draft, 2026-12-08. The tools are in `@gullylabs/mcp` 0.2.0 (not on npm yet: run it from GitHub).

## Three rules

1. **The router picks the route, never the AI.** Routes come from the router's fixed ranking (output
   after the network fee). The agent can explain a route; it cannot choose or change one.
2. **Nothing signs or sends.** `router_build_order` returns unsigned transactions. The person signs in
   their own wallet after reading them.
3. **Plain-language orders are confirmed first.** `router_parse_order` turns a sentence into a
   structured order and a confirm line. The agent shows it and waits for a yes. Anything that can be
   read two ways is refused with the reason.

## Chains

Base 8453, BNB Chain 56, Robinhood Chain 4663, Kinetiq Elysium 99901 (Gully Core pools only today) and
Gully Chain Testnet 485590 (no real value). `router_chains` reads the live list. The native coin is
`0x0000000000000000000000000000000000000000` in every tool.

## Tools

| Tool | What it returns |
|---|---|
| `router_chains` | Served chains, venue count, per-chain limits, tokens the parser knows by symbol |
| `router_venues` | Venues on a chain, how each is executed, the router fee read on chain |
| `router_quote` | Every venue that priced the swap, the chosen route, router fee, price impact, minimum out, risk flags |
| `router_explain` | The same quote in plain words, from fixed templates (no language model) |
| `router_build_order` | Unsigned approval step(s) or the simulated swap transaction |
| `router_parse_order` | A structured order + confirm line + `router_quote` arguments, or a refusal with the reason |

### Risk flags

Facts the person should see before signing, never advice:

- `thin_liquidity`: pool liquidity under $500 (known on Gully Chain Testnet; elsewhere `liquidity_unknown`)
- `high_impact` (1 %+) and `very_high_impact` (5 %+)
- `unverified_token`: source not found on the Sourcify server checked
- `fee_on_transfer_signs`: the verified contract has functions such as `_taxFee` or `setMaxTxAmount`
- `stale_quote` / `quote_expires_soon`, `high_slippage` (over 3 %), `gas_heavy`, `single_venue`
- `real_money` on mainnets, `testnet` on 485590

### What `router_build_order` refuses

Any step that does not call this chain's own RouterHouse contracts (fill router, universal router,
Permit2) or the input token's `approve()`; a swap built for another sender or chain. Approvals are for
the exact amount of the swap, never unlimited.

## A session

```
user:  swap $50 of HYPE to 0x... on Elysium, max 1% slippage
agent: router_parse_order -> "Swap $50 of HYPE (native) for 0x...(by address) on Kinetiq Elysium,
       max slippage 1%. That is <n> HYPE." (price: Cairn HYPE/USD feed, beta, not audited)
       Shall I quote it?
user:  yes
agent: router_quote -> venues compared, chosen route, fee, minimum, flags
agent: router_explain -> plain words
user:  build it for 0xMyWallet
agent: router_build_order -> 1 unsigned transaction. "Open your wallet and read it before signing."
```

## Setup

```json
{ "mcpServers": { "gully": { "command": "npx", "args": ["-y", "github:gully-labs/gully-mcp"] } } }
```

## Pay per quote (x402, prototype, off)

Agents without an account can pay per quote through Gully Pay's x402 flow:

1. Call `router_quote`. With payments on, the answer is `payment_required` with Gully Pay's
   requirements (network, asset, amount, pay-to address).
2. Pay on chain and post the transaction to Gully Pay `POST /x402/pay`. Gully Pay returns a receipt.
3. Repeat the call over HTTP with `X-Payment-Receipt: <receipt>`. The server checks it with Gully Pay
   and accepts each receipt once.

**Price: PROPOSED, not set.** $0.001 per quote (USDC on Base), only for agents with no key. Developers
with a Gully RPC key use their plan's quota (one key, one bill) and pay nothing per quote. Owner confirms.

Prototype limits: the used-receipt list is kept in memory by one process; production needs a shared
store. Off unless `GULLY_MCP_X402=on`.

## Plain-language orders with a model (optional, off)

`GULLY_MCP_ORDER_MODEL=on` with an OpenAI-compatible endpoint lets a model read phrasings the fixed rules
do not know ("could you turn 2 USDC into ETH on Base"). The model only fills fields; each token, the
amount and the chain must appear in the person's own words, and the result goes back through the same
fixed parser. It is never asked when the fixed rules refused for safety. Off without a model key.

## Not in scope

Cross-chain orders, limit orders, leverage, transfers to another address, auto-trading. The fill router
is not audited; RouterHouse wording says so.
