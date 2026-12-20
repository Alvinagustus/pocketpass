# PocketPass

On-chain capped, auto-expiring passkey spending passes for families and secondary devices on Stellar Testnet, powered by OpenZeppelin v0.8.0 Smart Accounts and `SpendingLimit` policy contracts (zero custom Rust).

## Features
- **2-Step Owner Approval Handshake:** Invite links (`/pass/[id]`) hold zero spending power until the recipient creates a WebAuthn Passkey (or Demo Ed25519 key), displays a deterministic 4-digit SAS verification code, and the Owner approves on-chain and burns the one-time invite.
- **Hard On-Chain Spending Caps:** Scoped `CallContract` rules backed by the canonical OpenZeppelin v0.8.0 `SpendingLimit` contract (`period_ledgers: 17280`, ~24h).
- **Zero-XLM Spender Experience:** Server-side `/api/relay` proxy for OpenZeppelin Channels Testnet Relayer keeps `PRIVATE_RELAYER_API_KEY` isolated on the server (rate-limited to 20 req/min).
- **SEP-7 Payment Parsing:** Parses `web+stellar:pay?...` URIs for safe destination and amount prefill.

## Verified Live Testnet Proof
Recorded in [`deployments/testnet.json`](deployments/testnet.json) via `node scripts/testnet-proof.mjs`:

- **Smart Account v0.8.0:** [`CC5W5BCU6KQW7UXS2SU5JFGTAEQUXHIDNGJJ33QZUL6ZKXGCDVKGOWBY`](https://stellar.expert/explorer/testnet/contract/CC5W5BCU6KQW7UXS2SU5JFGTAEQUXHIDNGJJ33QZUL6ZKXGCDVKGOWBY)
- **Deploy TX:** [`e57a0fd4...63e7`](https://stellar.expert/explorer/testnet/tx/e57a0fd438a980cb658303d89573c5127f06a15cbdd0c17a22618e08e1c763e7)
- **Add `SpendingLimit` Rule TX (5 XLM/day, `context_rules_count: 2`):** [`9c1c1de3...de19`](https://stellar.expert/explorer/testnet/tx/9c1c1de344310af353bb39f9a5a2663bca1a1ef424871120fcdf135d104cde19)
- **Overspend Rejection (6 XLM > 5 XLM cap):** Rejected at RPC simulation (`HostError: Error(Auth, InvalidAction)`)
- **Valid Spend TX (2 XLM <= 5 XLM cap, 0 XLM Spender):** [`b7f38173...a0a9`](https://stellar.expert/explorer/testnet/tx/b7f38173633bd2b3a9320f3cfc5d6a02602095c97d8c957913c43afdc3b4a0a9)

> **Note:** The automated proof script uses the Native XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) because Stellar Friendbot funds Testnet XLM rather than Circle Testnet USDC.

## Honest Boundaries
- **Stellar USDC only (not Visa/Mastercard):** Pays Stellar `G...`/`C...` addresses and `web+stellar:pay` SEP-7 URIs.
- **Testnet only:** Targets `https://soroban-testnet.stellar.org`.
- **SDK versions:** `smart-account-kit@0.11.1`, `smart-account-kit-bindings@0.6.0`, `@stellar/stellar-sdk@17.4.0`.

## Local Run
```bash
cp .env.example .env.local
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm dev
```

Generate a free Testnet relayer key with:
```bash
curl https://channels.openzeppelin.com/testnet/gen
```
Paste the returned `apiKey` into `PRIVATE_RELAYER_API_KEY` inside `.env.local`.
