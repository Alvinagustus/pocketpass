# PocketPass Development Guide

## Stack
- Next.js App Router (TypeScript, Tailwind CSS)
- `smart-account-kit@0.11.1` (includes `smart-account-kit-bindings@0.6.0`)
- `@stellar/stellar-sdk@17.4.0`
- Vitest for unit tests

## Environment Variables
Copy `.env.example` to `.env.local`:
- `PRIVATE_RELAYER_API_KEY`: server-side only OpenZeppelin Channels Testnet API key (`GET https://channels.openzeppelin.com/testnet/gen`). Never expose via `NEXT_PUBLIC_*`.
- `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`: optional non-custodial pass label store.

## Commands
- Install: `pnpm install --frozen-lockfile`
- Dev: `pnpm dev`
- Test: `pnpm test`
- Build: `pnpm build`
