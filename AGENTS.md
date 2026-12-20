# AGENTS.md

Guide for AI agents and reviewers running or changing NoSignal Pay.

## Run it

Requirements: Node.js 22.12+ and network access to Stellar testnet (`https://soroban-testnet.stellar.org`, `https://friendbot.stellar.org`). No secrets or environment variables are needed.

```bash
npm install
npm run demo   # end-to-end on testnet; exits non-zero if any balance or check is wrong
npm test       # offline unit and property tests
npm run dev    # web app on http://localhost:5173 (#/buyer, #/vendor, #/try)
```

Optional environment variables:

| Variable | Used by | Default |
|---|---|---|
| `STELLAR_RPC_URL` | `npm run demo`, `npm run test:testnet` | `https://soroban-testnet.stellar.org` |
| `VITE_STELLAR_RPC_URL` | web app | same |
| `COMMITMENT_SECRET` | `npm run test:testnet` (enables the `settle` simulation test for the day-1 tab) | unset, test skipped |

## Layout and build order

`packages/offline-commit` → `packages/chain` → `apps/web` and `scripts/`. The packages compile to `dist/` with `tsc`; `npm run build` builds both and every root script runs it first. Imports between workspaces use the built `dist/`, so rebuild after changing a package.

## Invariants (do not break)

- `commitmentBytes` must stay byte-identical to the contract's `prepare_commitment`. `test/commitment.test.ts` pins a vector taken from testnet; `npm run test:testnet` checks several amounts live.
- `acceptVoucher` must stay pure and must never accept a total above `snapshot.deposited`: `settle` fails outright if the amount exceeds what the channel holds.
- Library code must work with the browser `buffer` polyfill (no `base64url` or other Node-only encodings). `test/browser-buffer.test.ts` covers this.
- The vendor's offline path (scan → `acceptVoucher`) must make no network calls.
- The contract in `contracts/one-way-channel` is used unmodified. If you rebuild it (`stellar contract build` with Stellar CLI 30), update `contracts/wasm/channel.wasm` and `SHA256SUMS`.

## What is mocked or simplified

- `TUSDC` is a public testnet faucet token whose issuer key is derived from a fixed string; anyone can mint it.
- `#/try` simulates "no signal" in the page (it simply makes no network calls and counts any that happen); it keeps throwaway testnet keys unencrypted in `localStorage` under `nsp-try-v1`.
- Exchange rates come from `open.er-api.com` and are display-only.
- PIN encryption protects keys at rest only lightly (see README, Security notes).
