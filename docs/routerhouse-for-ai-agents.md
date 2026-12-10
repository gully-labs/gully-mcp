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
       max slippage 1%. That is <n> HYPE." (price: Cairn HYPE/USD feed, beta)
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

## Pay per quote without a key (x402, off until switched on)

An agent with no key gets the free limit. Past it, the RouterHouse Order API (`api.routerhouse.xyz`)
sells the quote: $0.001 per quote, USDC on Base. The API does the charging and keeps the used receipts
(on disk, so a receipt cannot be used twice, also after a restart). This server only carries the
messages; it holds no payment key and keeps no receipts.

1. Call `router_quote`. Past the free limit the answer is `payment_required` with the API's own
   requirements: `accepts[]` (network, asset, amount in base units, pay-to address).
2. Send the amount on chain to the pay-to address. Paying N times the amount buys N calls.
3. Call `router_quote` again with `payment: { txHash, payer, network }`. The answer carries the quote,
   `payment.receipt` and `payment.callsRemaining`.
4. Later calls: `payment: { receipt }` until the calls are used or the receipt expires (one hour).

Only an answered quote is charged. Over HTTP the headers `X-PAYMENT` and `X-Payment-Receipt` work the
same way and are passed on as they came. Developers with a key use their plan's quota (one key, one
bill) and pay nothing per quote.

Off unless `GULLY_MCP_X402=on` (`GULLY_MCP_ROUTERHOUSE_API` names the API, default
`https://api.routerhouse.xyz`). Paid calls on the API itself are switched on separately; until then a
call past the free limit is `rate_limited`, as before.

## Plain-language orders with a model (optional, off)

`GULLY_MCP_ORDER_MODEL=on` with an OpenAI-compatible endpoint lets a model read phrasings the fixed rules
do not know ("could you turn 2 USDC into ETH on Base"). The model only fills fields; each token, the
amount and the chain must appear in the person's own words, and the result goes back through the same
fixed parser. It is never asked when the fixed rules refused for safety. Off without a model key.

## Not in scope

Cross-chain orders, limit orders, leverage, transfers to another address, auto-trading.
