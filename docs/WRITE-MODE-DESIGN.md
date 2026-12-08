# Write mode: design only (not built, not in v1)

v1 has no state-changing tools. This note fixes the rules for a possible v2.

## Principle
The server never holds keys and never signs or sends. A write tool only PREPARES an unsigned transaction and returns it for the user's own wallet (Gully ID, Safe, MetaMask) to review and sign.

## Shape
- Opt-in: `GULLY_MCP_WRITE=1` (default off) registers the `prepare_*` tools. Without it they do not exist.
- Candidates: `prepare_swap` (from the Gully Core router `/swap`, which already simulates the exact bytes from the sender), `prepare_approve`, `prepare_transfer`.
- Output: `{ chainId, to, data, value, simulation: {ok, gasUsed, balanceChanges}, humanSummary, expiresAt }`. Calldata is shown decoded; the client must display it before the user signs.
- Never accepted as input: private keys, seed phrases, signatures, API secrets. Inputs matching key or mnemonic patterns are rejected and not logged.
- Guards: per-call USD cap (default $100, mainnet) and a mainnet confirmation field the model cannot fill by itself (the user must retype the amount), allow-listed target contracts only (Gully Core address book, Gully Pay), simulation required, testnet labelled "no real value".
- Prompt injection: a prepared transaction is built only from the user's explicit arguments, never from tool output text; any address that came from a tool result is flagged "from tool output: verify".
- MCP elicitation (user confirmation in the client) is used where the client supports it; otherwise the tool refuses.
- Audit: owner and counsel review before any write tool ships. Not financial advice wording.

## Update 2026-12-08: `router_build_order`

The one prepare tool that exists. It is always on because it returns exactly what the public router API
(`POST /v1/chains/:id/swap`) returns, with stricter checks: every step must call the chain's own router
contracts (fill router, universal router, Permit2) or the input token's `approve()` for the exact swap
amount, the swap must be simulated from the stated sender on the stated chain, and the result is marked
`sent: false`, `signs: "your wallet"`. It accepts no key, no signature and no seed. Anything else in this
design (transfers, arbitrary approvals) is still not built.
