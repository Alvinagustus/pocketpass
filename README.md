# PocketPass

**Non-custodial, capped, hardware Passkey spending passes on Stellar Testnet.**

Live app: https://pocketpass-delta.vercel.app
60-Second Solo Judge Sandbox (no Touch ID required): https://pocketpass-delta.vercel.app/sandbox

Built for **Stellar Hacks: Full Orbit** on **OpenZeppelin v0.8.0 Smart Accounts**, **Protocol 30 `CAP-84` (`W...`) muxed pass routing**, and our custom Rust **`PausableSpendingLimit` v2** Soroban policy contract (`contracts/pausable-spending-limit/src/lib.rs`) featuring non-resetting pause/unpause, per-transaction tap caps (`max_per_tx`), and optional merchant allowlists (`allowed_recipients`).

## 10-Second Judge Verification

Run one command locally to verify the deployed policy contract and every recorded Testnet transaction live:

```bash
pnpm verify:testnet
```

| Proof Item | Verified Stellar Testnet Link | Notes |
| :--- | :--- | :--- |
| **`PausableSpendingLimit` v2 Contract** | [`CCG2WEZXAJDKIHJFPUJVN6YXXPKFDRXKF63TCIKIWDMBFLJ5TAGI5EUU`](https://stellar.expert/explorer/testnet/contract/CCG2WEZXAJDKIHJFPUJVN6YXXPKFDRXKF63TCIKIWDMBFLJ5TAGI5EUU) | Custom Rust v2 (`max_per_tx`, `allowed_recipients`, WASM `d24fd2bb...6cbcfa`) |
| **v2 Policy WASM Upload** | [`b3ae576c2b38...8f0c62`](https://stellar.expert/explorer/testnet/tx/b3ae576c2b3837b7b66829e8c66a9d5d21b9b0e8aa5b0658908e3418c88f0c62) | Optimized 20,597-byte WASM (12 exported functions, 14 Rust tests) |
| **v2 Policy Contract Deploy** | [`6ccf5b2d8f2d...a63beb`](https://stellar.expert/explorer/testnet/tx/6ccf5b2d8f2d278f1aa19424ca7d38ddf1bb2c498cd6705fb8d38421f8a63beb) | Deployed `CCG2WE...I5EUU` on Protocol 30 Testnet |
| **v2 `set_max_per_tx` (2 XLM)** | [`e80dfb406e33...7096e0`](https://stellar.expert/explorer/testnet/tx/e80dfb406e33563b88ade3e2f2957906885cdc42d32e0e6841ca87dd7b7096e0) | Rejects 3 XLM tap (`PerTxLimitExceeded #3251`) |
| **v2 `set_allowed_recipients`** | [`5cc23aa5e332...72bbe2`](https://stellar.expert/explorer/testnet/tx/5cc23aa5e332e211376061ce59ae23297b3430517431c8dafb3cddf8c872bbe2) | Rejects unlisted destination (`RecipientNotAllowed #3252`) |
| **v2 Allowed Spend (1.5 XLM)** | [`01caba5d660c...e3527a`](https://stellar.expert/explorer/testnet/tx/01caba5d660c6ea1036ffa0014b078fd21e1602f1c6d7fcc15cf7280d4e3527a) | Succeeds to allowlisted merchant under 2 XLM per-tx cap |
| **Protocol 30 `CAP-84` `W...` Top-Up** | [`17ab16bdb24a...fce893`](https://stellar.expert/explorer/testnet/tx/17ab16bdb24a9d68b498f5bed87f32f14bbcd2eb1b0b0fb4ee324a7aa4fce893) | 1 XLM routed to `WAND6F...AAER2E` (`muxId=1`, zero memo) |
| **`PausableSpendingLimit` v1 Contract** | [`CBWPRHKOR5CACQ2X2KGWGUEQXEZWTUX3EVYTHFQO22L3SU2GIQUEPHIG`](https://stellar.expert/explorer/testnet/contract/CBWPRHKOR5CACQ2X2KGWGUEQXEZWTUX3EVYTHFQO22L3SU2GIQUEPHIG) | Kept for backward compatibility (WASM `a21a911ff066...885fdc6`) |
| **Hardware WebAuthn Spend (0.5 XLM)** | [`88b271066735...05a7f7`](https://stellar.expert/explorer/testnet/tx/88b271066735ef2e4c3499a4b6e3ec471e428020c13595dd879b887b8705a7f7) | Ledger `#6351076`, Android Chrome P-256 Passkey, 0 XLM spender gas |
| **Policy WASM Upload** | [`01755ff3c1f4...8aa504`](https://stellar.expert/explorer/testnet/tx/01755ff3c1f4e35bafa552d592a905fc77adbfaee07c0c904ead9d68ca8aa504) | Uploaded optimized `pausable_spending_limit.wasm` |
| **Policy Contract Deploy** | [`a5610d72e9a8...039935`](https://stellar.expert/explorer/testnet/tx/a5610d72e9a8eadef8a0c441c92095f4166402beb4d9be7c8dd227fac1039935) | Deployed `CBWPRH...EPHIG` on Testnet |
| **Test Vault Deploy** | [`4d267d1c0890...055b20`](https://stellar.expert/explorer/testnet/tx/4d267d1c089070a6b590ec21f28ab54a6fb5e01098e43c07a3ad0200a3055b20) | Vault [`CCUXV2...IO3Y7`](https://stellar.expert/explorer/testnet/contract/CCUXV2GVGQ2KVDUQBH66TINJW4TMMDAUM2PYJRSK6IP6M6OBLOYIO3Y7) |
| **Add Pausable Rule (5 XLM/day)** | [`96f0c10a9a21...d680f5`](https://stellar.expert/explorer/testnet/tx/96f0c10a9a21df0e6aeba4cbc495dc397d2733e38bb6abc3c478db3c2d4680f5) | Installed `PausableSpendingLimit` on rule `#1` |
| **Partial Spend (1.5 XLM)** | [`a860fdfb71c5...3717dc4`](https://stellar.expert/explorer/testnet/tx/a860fdfb71c516c2bc77d018385dd1f4e4041d22308cbe2daf494e8463717dc4) | `spent = 15_000_000` stroops |
| **On-Chain `pause()`** | [`de054a52be1c...9dc6f9`](https://stellar.expert/explorer/testnet/tx/de054a52be1c86139751ac83acccd632511c9b15cfcd7f47f25c06439d9dc6f9) | Blocks spends with `PassPaused (3250)` |
| **On-Chain `unpause()`** | [`316101dec8e1...31dd25`](https://stellar.expert/explorer/testnet/tx/316101dec8e1d612908eb1b8200f8c021488365d16761d01663530e53431dd25) | `spent` preserved at `15_000_000` (not reset to 0) |
| **Spend Remaining (3.5 XLM)** | [`03bde5417280...e266e3`](https://stellar.expert/explorer/testnet/tx/03bde5417280f49c903f9beee46a099cf3574c20a23fdf686224e7a3b8e266e3) | Exact cap reached (`1.5 + 3.5 = 5.0 XLM`) |
| **Two-Party Ed25519 Approval** | [`4f047a7416aa...62f461`](https://stellar.expert/explorer/testnet/tx/4f047a7416aa2e990a99b4be35a8852391169e07d575262fa84d443b0862f461) | Solo/non-WebAuthn signer approval proof |
| **Two-Party Ed25519 Spend** | [`8e311576a74c...56bb2a`](https://stellar.expert/explorer/testnet/tx/8e311576a74c4a07d00e783e9c9a75c9439234e90b534507dc78cc8cb256bb2a) | Gasless Ed25519 spend proof |

> **Reviewing in Chrome Incognito or a VM without Touch ID?** Open the **[60-Second Solo Judge Sandbox](https://pocketpass-delta.vercel.app/sandbox)** to run the full split-screen Owner/Spender flow (deploy, Friendbot XLM, 2-step SAS handshake, SEP-7 coffee shop payment, pause/unpause, and 4 live attack checks) on real Stellar Testnet with zero biometrics required.

## What PocketPass Solves

Sharing a wallet with a family member, travel companion, or secondary device usually forces a bad choice: share a seed phrase, trust a custodial app, or manually send small transfers every day.

PocketPass turns OpenZeppelin v0.8.0 Smart Account rules and our custom `PausableSpendingLimit` contract into a consumer-friendly **XLM and USDC spending pass**:

1. **Passkey-First Owner Vault**: The Owner creates a Smart Account secured by a hardware-bound **WebAuthn P-256 Passkey** (FaceID, TouchID, Windows Hello, or Android screen lock). WebAuthn Passkeys store zero private keys on the server or in `localStorage`; browsers without WebAuthn can fall back to an ephemeral local Ed25519 key.
2. **Self-Funded Balances (Zero Sponsor Drain)**: Owners fund their own Vault via SDF Friendbot (10 XLM on Testnet) or direct transfer from any Stellar wallet (`G...` or `C...`).
3. **2-Step Anti-Hijack Invite (`/pass/[id]`)**: Invite links hold zero spending power. The recipient opens the link on their own device, registers their own Passkey (producing a deterministic 4-digit SAS code), and submits only their public key.
4. **On-Chain Owner Approval & Single-Use Burn**: After verifying the 4-digit SAS code, the Owner approves with their Passkey, adding the recipient's key and `PausableSpendingLimit` rule on-chain and immediately burning the invite link.
5. **Gasless Spending, Non-Resetting Pause/Unpause & In-Place Limit Updates**: Recipients pay any Stellar `G...` / `C...` address or SEP-7 `web+stellar:pay` URI with **0 XLM gas**. Owners can pause (`PassPaused #3250`), resume without resetting daily spent history, update the daily cap in place, set optional `valid_until` expiry, or revoke the pass anytime.

## Security Architecture

- **Custom Rust `PausableSpendingLimit` v2 Policy**: Wraps OpenZeppelin `stellar-accounts = "0.8.0"` `spending_limit` with persistent per-`(smart_account, context_rule_id)` pause flags, per-transaction tap caps (`max_per_tx`, error `#3251`), and optional merchant allowlists (`allowed_recipients`, error `#3252`), verified with **14 adversarial Rust unit tests** (`cargo test`).
- **Protocol 30 Native `CAP-84` (`W...`) Routing**: Every spending pass gets a deterministic `W...` muxed contract address encoding `(vaultContractId, muxId = contextRuleId)` so anyone can top up or refund a specific pass without a memo (`src/lib/muxed-pass.ts`).
- **WebAuthn P-256 Primary Signer**: Uses `crypto.subtle` to extract exact 65-byte uncompressed secp256r1 (`0x04...`) public keys and normalizes ASN.1 DER signatures to 64-byte low-S compact format (`src/lib/webauthn-p256.ts`). Ed25519 is offered for browsers without WebAuthn and the `/sandbox` demo.
- **Relay & Sponsor XDR Inspection (`/api/relay`, `/api/tx/sponsor`)**: Parses incoming host functions and authorization entries with `@stellar/stellar-sdk` before forwarding or signing. Enforces explicit `(contract, method)` allowlists, rejects `execute`/`__check_auth` on arbitrary contracts, enforces a hard fee ceiling (`5,000,000` stroops) and payload size limits, and rejects `AccountMerge`, `SetOptions`, fee bumps, and malformed auth entries.
- **Zero-Trust Auth, SAS Lockout & Redis Scoping**:
  - `GET /api/claims` requires `?vault=<C...>` and `x-vault-token` (`HTTP 401` otherwise). Uses per-vault Redis Sets (`SMEMBERS`) with no global `KEYS *` scans.
  - `POST /api/claims/[id]` requires matching `x-vault-token` (`HTTP 401` otherwise). Enforces single-use burn, 15-minute TTL, required 4-digit `sasCode` verification on `approve`, and **max 3 failed SAS attempts lockout** (`HTTP 423`, `SAS_LOCKED`).
  - Public `GET /api/claims/[id]` redacts `sasCode`, `publicKey`, and `credentialId` unless authenticated with `x-vault-token` (Owner) or `x-claim-token` (Recipient).
- **Global Upstash Redis Rate Limiting**: Fixed-window `INCR` + `EXPIRE` rate limits across `/api/account/deploy`, `/api/account/state`, `/api/faucet`, `/api/claims`, `/api/tx/sponsor`, and `/api/relay`.
- **Hardened HTTP Headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`.
- **Gas-Only Server Sponsor**: Server routes only pay XLM transaction fees for already client-signed authorization entries and never hold user signing keys.

## Verified Stellar Testnet Contracts

| Component | Testnet Contract ID |
| :--- | :--- |
| **PausableSpendingLimit v2 (Custom Rust)** | `CCG2WEZXAJDKIHJFPUJVN6YXXPKFDRXKF63TCIKIWDMBFLJ5TAGI5EUU` |
| **PausableSpendingLimit v1 (Legacy)** | `CBWPRHKOR5CACQ2X2KGWGUEQXEZWTUX3EVYTHFQO22L3SU2GIQUEPHIG` |
| **SpendingLimit Policy (OZ v0.8.0 legacy)** | `CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5` |
| **WeightedThreshold Policy (OZ v0.8.0)** | `CDBYLFLUNPAYGE3AHZSMB4TFWECFCCHX6CJFMFO6HRPKK2W5PFU2LCKE` |
| **Threshold Policy (OZ v0.8.0)** | `CAZ2WFUDXGX265LOEARFEOYYUL6F4BYWXZLGUAWZNJY3MRFPNLSZVS4S` |
| **WebAuthn Verifier (OZ v0.8.0)** | `CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F` |
| **Ed25519 Verifier (OZ v0.8.0)** | `CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4` |
| **Native XLM SAC** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| **USDC SAC (Testnet)** | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |

## Honest Security Boundaries

- **Dual-network config (`Testnet` default, `Mainnet` ready)**: `src/lib/stellar-config.ts` supports both Stellar `testnet` (default for free judge testing) and `mainnet` (Protocol 30 native XLM/USDC SAC addresses) via `NEXT_PUBLIC_STELLAR_NETWORK`. Deploying custom policy contracts to Mainnet requires a funded Mainnet deployer account (15-20 XLM recommended).
- **`smart-account-kit` is unaudited**: PocketPass uses `smart-account-kit@0.11.1` and `smart-account-kit-bindings@0.6.0` for hackathon Testnet flows; treat as unaudited software before any mainnet funds.
- **OpenZeppelin v0.8.0 `spending_limit` constraints**: The underlying policy meters direct SAC `transfer` calls only (not `approve` or indirect DeFi outflows) and caps rolling history at `MAX_HISTORY_ENTRIES = 815`.
- **Start with 1-click XLM**: Both `XLM` and `USDC` are supported across Vault state reads, invites, rules, and transfers. Because SDF Friendbot funds only XLM, start testing with 1-click XLM. Live Testnet USDC transfers require funding a `G...` account with a USDC trustline (issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) from `https://faucet.circle.com/` (manual Captcha), then transferring to the Vault `C...`.

## Roadmap: Moving from Hackathon Testnet to Mainnet Production

PocketPass is intentionally **defaulted to Stellar Testnet for the hackathon** so judges and users can test every Passkey, 2-step SAS, pause/unpause, and Protocol 30 `CAP-84` flow with zero real-fund risk, while `src/lib/stellar-config.ts` already ships Mainnet network constants (`CAS3J7...XOWMA` Native XLM SAC, `CCW67T...JMI75` Circle USDC SAC, `https://mainnet.sorobanrpc.com`). Moving from Hackathon Testnet to Stellar Mainnet Production requires these 5 milestones:

1. **Mainnet Contract Deployment & Network Switch:** Deploy `PausableSpendingLimit` v2 (`contracts/pausable-spending-limit`) to Stellar Mainnet (budget 15-20 XLM for WASM upload and ledger rent), verify the Mainnet OpenZeppelin v0.8.0 verifiers, and activate `NEXT_PUBLIC_STELLAR_NETWORK=mainnet` plus `NEXT_PUBLIC_MAINNET_POLICY_CONTRACT_ID`.
2. **Independent Security Audit & Audited Smart Account Runtime:** Commission an external security audit of `PausableSpendingLimit` v2 and upgrade from the unaudited hackathon `smart-account-kit@0.11.1` package to an audited OpenZeppelin Stellar Smart Accounts release before routing real user funds.
3. **Full v2 Policy Controls in Owner UI:** Expose the already-deployed v2 Rust contract primitives (`set_max_per_tx` per-transaction tap caps and `set_allowed_recipients` merchant allowlists) directly inside Owner Card Studio alongside existing pause/unpause, daily limit updates, and expiry controls.
4. **Mainnet Fee Sponsorship, KMS & Anti-Abuse Budgets:** Replace single-key environment gas sponsorship (`TESTNET_DEMO_SPONSOR_SECRET`) with KMS/HSM-backed OpenZeppelin Channels Mainnet relayers, per-vault daily gas budgets, and optional owner-funded fee reserves via Protocol 30 `CAP-84` (`W...`) muxed addresses.
5. **Passkey Social Recovery & Merchant SEP-7 Checkout:** Wire OpenZeppelin `WeightedThreshold` / `Threshold` recovery guardians so an owner never loses vault access if a hardware Passkey device is lost, and add mobile QR scanning for instant SEP-7 `web+stellar:pay` merchant checkout.

View the web roadmap at https://pocketpass-delta.vercel.app/mainnet.

## Local Development

```bash
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm test
pnpm verify:testnet
pnpm build
pnpm dev
```

To run the custom Rust policy contract tests:

```bash
cd contracts/pausable-spending-limit
cargo test
```

Required environment variables for full live functionality:
- `PRIVATE_RELAYER_API_KEY`: Free Testnet key from `https://channels.openzeppelin.com/testnet/gen`
- `TESTNET_DEMO_SPONSOR_SECRET`: Testnet `S...` account used solely to sponsor gas fees (never owns user Vaults)
- `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`): Upstash Redis REST credentials for claims, per-vault Sets, and global rate limiting
