# PocketPass

On-chain capped, auto-expiring passkey spending passes for families and secondary devices on Stellar Testnet, powered by OpenZeppelin v0.8 Smart Accounts and `SpendingLimit` policy contracts (zero custom Rust).

## Honest Boundaries
- **Stellar USDC only (not Visa/Mastercard):** Pays Stellar `G...`/`C...` addresses and `web+stellar:pay` SEP-7 URIs.
- **Testnet only:** Targets `https://soroban-testnet.stellar.org`.

## Verified Testnet Contracts
See `deployments/testnet.json` for all live contract IDs.

## Local Run
```bash
cp .env.example .env.local
pnpm install --frozen-lockfile
pnpm test
pnpm dev
```

Generate a free Testnet relayer key with:
```bash
curl https://channels.openzeppelin.com/testnet/gen
```
Paste the returned `apiKey` into `PRIVATE_RELAYER_API_KEY` inside `.env.local`.
