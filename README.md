# PocketPass

**Non-custodial, capped, hardware Passkey spending passes on Stellar Testnet.**

Live app: https://pocketpass-delta.vercel.app

Built for **Stellar Hacks: Full Orbit** using **zero custom Rust**: every vault, daily cap, freeze/unfreeze action, and gasless payment runs directly on OpenZeppelin v0.8.0 Smart Accounts and `SpendingLimit` policy contracts on Stellar Soroban Testnet.

## What PocketPass Solves

Sharing a wallet with a family member, travel companion, or secondary device usually forces a bad choice: share a seed phrase, trust a custodial app, or manually send small transfers every day.

PocketPass turns OpenZeppelin v0.8.0 Smart Account rules into a consumer-friendly **XLM and USDC spending pass**:

1. **Passkey-First Owner Vault**: The Owner creates a Smart Account secured by a hardware-bound **WebAuthn P-256 Passkey** (FaceID, TouchID, Windows Hello, or Android screen lock). Zero private keys are stored on the server or in `localStorage`.
2. **Self-Funded Balances (Zero Sponsor Drain)**: Owners fund their own Vault via SDF Friendbot (10 XLM on Testnet) or direct transfer from any Stellar wallet (`G...` or `C...`).
3. **2-Step Anti-Hijack Invite (`/pass/[id]`)**: Invite links hold zero spending power. The recipient opens the link on their own device, registers their own Passkey (producing a deterministic 4-digit SAS code), and submits only their public key.
4. **On-Chain Owner Approval & Single-Use Burn**: After verifying the 4-digit SAS code, the Owner approves with their Passkey, adding the recipient's key and `SpendingLimit` rule on-chain and immediately burning the invite link.
5. **Gasless Spending, Hard Caps & Instant Freeze/Unfreeze**: Recipients pay any Stellar `G...` / `C...` address or SEP-7 `web+stellar:pay` URI with **0 XLM gas** using biometric verification. Overspends are rejected on-chain. Owners can **Freeze** (remove rule) and **Unfreeze** (re-add rule) anytime on-chain.

## Verified Live Proof (Hardware WebAuthn Passkey)

Tested end-to-end across a real laptop (Owner) and a real Android phone (Spender), with zero private keys in `localStorage`:

- **Owner Passkey Vault**: [`CAVBF4GCGQEHN2SPOGATCJ5Y3RQYZSSCHKQMK6765P3G6BWRUXC24A5J`](https://stellar.expert/explorer/testnet/contract/CAVBF4GCGQEHN2SPOGATCJ5Y3RQYZSSCHKQMK6765P3G6BWRUXC24A5J)
- **Spender Destination**: [`CBOG7X7FRJ2KFINWRFTMMNBAXGRYDBWEVLC4RG7JHG2LFMDAZPRB6UWU`](https://stellar.expert/explorer/testnet/contract/CBOG7X7FRJ2KFINWRFTMMNBAXGRYDBWEVLC4RG7JHG2LFMDAZPRB6UWU)
- **Verified Gasless 0.5 XLM Spend TX (Android Passkey)**: [`88b271066735ef2e4c3499a4b6e3ec471e428020c13595dd879b887b8705a7f7`](https://stellar.expert/explorer/testnet/tx/88b271066735ef2e4c3499a4b6e3ec471e428020c13595dd879b887b8705a7f7) (ledger `#6351076`, confirmed `0.5000000` XLM transfer on Horizon API)
- **Verified On-Chain Rejections**:
  - Overspend (`4 XLM > 3 XLM` daily cap): blocked on-chain before valid spend.
  - Post-freeze spend (`0.5 XLM` after Owner clicked Freeze): blocked on-chain immediately.

## Security Architecture

- **WebAuthn P-256 Primary Signer**: Uses `crypto.subtle` to extract exact 65-byte uncompressed secp256r1 (`0x04...`) public keys and normalizes ASN.1 DER signatures to 64-byte low-S compact format (`src/lib/webauthn-p256.ts`). Ed25519 is offered strictly as a fallback for browsers without WebAuthn.
- **Zero-Trust Auth & Redis Scoping**:
  - `GET /api/claims` requires `?vault=<C...>` and `x-vault-token` (`HTTP 401` otherwise). Uses per-vault Redis Sets (`SMEMBERS`) with no global `KEYS *` scans.
  - `POST /api/claims/[id]` (`approve`, `reject`, `freeze`, `unfreeze`) requires matching `x-vault-token` (`HTTP 401` otherwise).
  - Public `GET /api/claims/[id]` redacts `sasCode`, `publicKey`, and `credentialId` unless authenticated with `x-vault-token` (Owner) or `x-claim-token` (Recipient).
- **Global Upstash Redis Rate Limiting**: Sliding-window `INCR` + `EXPIRE` rate limits across `/api/account/deploy`, `/api/claims`, `/api/tx/sponsor`, and `/api/relay`.
- **Hardened HTTP Headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`.
- **Gas-Only Server Sponsor**: Server routes only pay XLM transaction fees for already client-signed authorization entries and never hold user signing keys.

## Verified Stellar Testnet Contracts (OZ v0.8.0)

| Component | Testnet Contract ID |
| :--- | :--- |
| **SpendingLimit Policy** | `CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5` |
| **WeightedThreshold Policy** | `CDBYLFLUNPAYGE3AHZSMB4TFWECFCCHX6CJFMFO6HRPKK2W5PFU2LCKE` |
| **Threshold Policy** | `CAZ2WFUDXGX265LOEARFEOYYUL6F4BYWXZLGUAWZNJY3MRFPNLSZVS4S` |
| **WebAuthn Verifier** | `CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F` |
| **Ed25519 Verifier** | `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4` |
| **Native XLM SAC** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| **USDC SAC (Testnet)** | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |

## Honest Boundaries

- **Stellar Testnet only**: Payments work exclusively on Stellar Testnet (`G...` / `C...` addresses and `web+stellar:pay` SEP-7 URIs), not Visa/Mastercard rails.
- **USDC funding**: Both `XLM` and `USDC` are supported across Vault state reads, invites, rules, and transfers. Because SDF Friendbot funds only XLM, live Testnet USDC transfers require funding a `G...` account with a USDC trustline (issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) from `https://faucet.circle.com/` first, then transferring to the Vault `C...`.

## Local Development

```bash
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm test
pnpm build
pnpm dev
```

Required environment variables for full live functionality:
- `PRIVATE_RELAYER_API_KEY`: Free Testnet key from `https://channels.openzeppelin.com/testnet/gen`
- `TESTNET_DEMO_SPONSOR_SECRET`: Testnet `S...` account used solely to sponsor gas fees (never owns user Vaults)
- `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`): Upstash Redis REST credentials for claims, per-vault Sets, and global rate limiting
