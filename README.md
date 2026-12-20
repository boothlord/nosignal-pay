# NoSignal Pay

**Offline, guaranteed stablecoin payments on Stellar.**

Pay in dollars where the network can't reach. The vendor's phone verifies each payment with no signal, the money behind it is already locked on-chain, and it settles on Stellar once a connection returns.

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) (December 2026). Runs on **Stellar testnet** with test dollars only.

**Demo video (2:27):** https://youtu.be/fb67bT65KD0

**Try it live:** https://boothlord.github.io/nosignal-pay/ (open `#/vendor` on a phone and `#/buyer` on another phone or a laptop, then turn both offline; nothing to install).

**Only one device?** Open [`#/try`](https://boothlord.github.io/nosignal-pay/#/try): a buyer and a vendor side by side with throwaway testnet accounts. Turn on *No signal*, pay, and watch the vendor side accept each code with a counter showing zero network requests; try replaying a code, raising its amount or overspending, and see each one refused; turn the signal back on and the vendor collects on testnet. *No signal* is simulated there; on phones, use airplane mode.

<p>
  <img src="docs/screenshots/buyer.jpg" alt="Buyer screen: balance and an open tab with a Pay button" width="240">
  <img src="docs/screenshots/pay-slip.jpg" alt="Payment slip: a $0.50 QR code signed on the buyer's phone" width="240">
  <img src="docs/screenshots/vendor-received.jpg" alt="Vendor screen after scanning: Received $0.50" width="240">
</p>

*Buyer's tab, the signed payment slip, and the vendor's check. The slip is shown as a QR code; the vendor's verdict needs no network.*

## The problem

Payments fail exactly where crowds and distances are largest: stadiums and festivals with saturated cell networks, ferries, flights and long-distance trains, rural markets, and disaster zones. Card terminals do have an offline mode ("store and forward"), but it **shifts the risk to the merchant**: if the card is declined when the terminal reconnects, the merchant has already handed over the goods and loses the money.

## Who it's for

- **Vendors at events and on transport** who lose sales whenever the network drops.
- **Buyers in rural or low-connectivity areas** who already hold dollar stablecoins.
- **Aid programs** that need to deliver spending power where networks are down, with an audit trail donors can check (see [Aid Mode](#aid-mode)).

## How it works

The buyer opens a **tab** with a vendor while online: a one-way payment channel on Soroban, holding a stablecoin deposit (say $20). From then on:

1. **Buyer, offline:** each purchase is a QR code carrying a **signed cumulative total** for the tab (4.50, then 7.25, then 12.00…). Signing needs no network.
2. **Vendor, offline:** the vendor's phone checks the QR on-device against what it learned at its last sync: right tab, pays this vendor, not closing, valid ed25519 signature, total higher than the last one, and within the deposit. It shows the amount actually received for this purchase.
3. **Vendor, back online:** one `settle` transaction withdraws the latest total. Many purchases, one fee.

Why the vendor is safe while offline: the money is already locked in the contract, only the vendor can withdraw it, and a buyer who tries to pull the deposit back must call `close_start` and wait a refund window (7 days by default) during which the vendor can still collect. The app refuses tabs with a shorter window and tells the vendor the latest time to reconnect.

```
 online            offline (no network at all)                 online
 ───────           ─────────────────────────────               ─────────
 Buyer opens tab   Buyer: sign total=4.50 → QR ─▶ Vendor: ✓ $4.50  Vendor: settle(7.25, sig)
 (deposit $20)     Buyer: sign total=7.25 → QR ─▶ Vendor: ✓ $2.75  → 7.25 TUSDC on-chain
 Vendor syncs      Replay old QR            ─▶ Vendor: ✗ already used
```

The channel contract is [`stellar-experimental/one-way-channel`](https://github.com/stellar-experimental/one-way-channel), used **unmodified**. NoSignal Pay's own work is the offline layer around it: building the exact bytes the contract verifies with no RPC (`prepare_commitment` needs one), the vendor's offline acceptance rules, the QR format, and the apps.

## How to run

Needs **Node.js 22.12 or later**. No Rust, no wallet and no secrets: everything uses fresh testnet accounts funded by Friendbot.

```bash
npm install
npm run demo        # the whole flow on testnet from the terminal, about a minute
npm run dev         # the web app at http://localhost:5173
npm test            # 51 unit and property tests, no network
```

### `npm run demo` (terminal)

1. **Online:** issues a test dollar (TUSDC); the buyer opens a 20 TUSDC tab with a vendor.
2. **Offline**, with no RPC calls at all: three purchases (4.50, 2.75, 4.75) are accepted on the vendor side, then a replayed QR, an overspend and a voucher signed by the wrong key are refused.
3. **Back online:** the vendor settles once and receives 12 TUSDC.
4. The buyer starts closing the tab; after re-syncing the vendor refuses new vouchers, then closes the tab, which refunds the remaining 8 TUSDC to the buyer.

It checks every balance and exits with an error if anything is off. Each run prints StellarExpert links and writes its contract IDs and transaction hashes to `scripts/out/`.

### `npm run dev` (web app, two roles)

Open **two browser tabs** (or two phones on the live site): `http://localhost:5173/#/vendor` and `http://localhost:5173/#/buyer`. Each role has its own PIN-encrypted storage, so both can run side by side in one browser.

1. **Vendor tab:** create a PIN (6+ digits), then *Create testnet account*. Under *My vendor code*, press **QR** or **Copy**.
2. **Buyer tab:** create a PIN, *Create testnet account* (you get 100 test dollars), paste the vendor code into *Open a tab* and open a $20 tab.
3. Optional: *Share tab* on the buyer side and paste that code on the vendor side, so the vendor knows the tab before going offline. (Otherwise the vendor loads it automatically on the first payment it sees while online.)
4. **Go offline** (DevTools → Network → Offline, or airplane mode on phones). Buyer: **Pay** → amount → **Show QR**. Vendor: scan it, or paste the code (a laptop can't scan its own screen). The vendor sees **Received** with the amount.
5. **Go back online.** The vendor app collects automatically (*Collect automatically when back online*) and links the `settle` transaction on StellarExpert.

Camera scanning needs HTTPS or `localhost`, so to try with phones use the live site above. It is deployed from `main` by `.github/workflows/pages.yml`, which runs the tests first. The app is a PWA: after the first visit it opens with no network.

## Aid Mode

A funder (an NGO, a family member abroad) opens a tab **for someone else**: the app generates the tab's signing key and shows it once as a *spending card* QR. The card holder imports it and pays offline at the chosen vendor; the funder never holds the card's key, and every settlement is visible on-chain. Same contract, different roles: no new on-chain code.

## On-chain proof (testnet)

| What | Contract or transaction (opens StellarExpert) |
|---|---|
| First tab, deployed from the CLI (day 1) | [`CCHNMVXLF5GSY55G2PMHRGAZ5MD7ROJ4RGJRRTJCRG3TFZC62RXO3HVQ`](https://stellar.expert/explorer/testnet/contract/CCHNMVXLF5GSY55G2PMHRGAZ5MD7ROJ4RGJRRTJCRG3TFZC62RXO3HVQ) |
| `settle` of a voucher built offline (3.50) | [`a2350800…6798`](https://stellar.expert/explorer/testnet/tx/a2350800ff0a5bae31233460a10241e62d3691fa1628d3ecaf9ddf5244e06798) |
| `npm run demo` tab | [`CAOWXRJABZ6F7QJWBORCDGBMA7HHSYJRJD2QBVOJP5Q2QOAIKHSVCP7I`](https://stellar.expert/explorer/testnet/contract/CAOWXRJABZ6F7QJWBORCDGBMA7HHSYJRJD2QBVOJP5Q2QOAIKHSVCP7I) |
| … open / settle 12.00 / close_start / close | [`7800680c…6164`](https://stellar.expert/explorer/testnet/tx/7800680c1d3159ca60eca22406bd156f75f1db2a58ca7290058eae459f7a6164) / [`8754cf22…c4b2`](https://stellar.expert/explorer/testnet/tx/8754cf2229b1ca2f160f0ffb8c4b17dbd105a9a365417db8029a24e5cdd1c4b2) / [`137e21e5…8c1c`](https://stellar.expert/explorer/testnet/tx/137e21e5a20ac209b1512672cb60b87d0856e985ae90b458942b5dd053178c1c) / [`5be18c6d…f18b`](https://stellar.expert/explorer/testnet/tx/5be18c6db7034ae7a47be43ed42e92f315ac2161fba5dfbf7669d05f0917f18b) |
| Tab opened from the web app | [`CBX5CYTCOSKN63R4NCV757OWVYUPYTJLEI664EA3B5EWGCQCZKM4KIVK`](https://stellar.expert/explorer/testnet/contract/CBX5CYTCOSKN63R4NCV757OWVYUPYTJLEI664EA3B5EWGCQCZKM4KIVK) |
| … automatic `settle` of two offline payments (7.25) when the vendor app came back online | [`6d005c80…70f4`](https://stellar.expert/explorer/testnet/tx/6d005c804a955831de9cc968b9fff424ba227fdcac35ec875e3ed9e1e90570f4) |
| One-screen trial (`#/try`): `settle` of 4.50 + 2.75 accepted with *No signal* on | [`1e8bc5aa…ed88`](https://stellar.expert/explorer/testnet/tx/1e8bc5aa405c67921f96c2eb220a31e717456f5afd8b98bae7990f1d7bfaed88) |
| Aid Mode spending card (5.00), funded by one account and spent by another | [`CB26MALCZNB5HJOAZKWGRYJU63HTMDRLG753LWBFX6YAL6U7SRZNFIZC`](https://stellar.expert/explorer/testnet/contract/CB26MALCZNB5HJOAZKWGRYJU63HTMDRLG753LWBFX6YAL6U7SRZNFIZC) |
| … vendor collects (3.00, then 1.50, then 0.50) | [`32120371…a0cf`](https://stellar.expert/explorer/testnet/tx/32120371000f6000ac6e9b1acfd60f3bec20c6851cb267df1dd39dc66ef0a0cf) / [`e2919e66…037a`](https://stellar.expert/explorer/testnet/tx/e2919e66faac500be873af8540b9572a3991dc3af0f65ba0bc2032d5df3f037a) / [`5e655fe7…bca1`](https://stellar.expert/explorer/testnet/tx/5e655fe7f50b4ec0f2bc829c17bd4c04ab09b299b154f92da3396fa5153fbca1) |
| Channel wasm (SHA-256), as deployed | `aec4018844380c755946487a0b8d25b9665d17373f75a2e5731f1e0d8f7a3565` |

Each `npm run demo` run creates fresh accounts and prints its own links.

## Repository layout

```
packages/offline-commit/  Core library, works with no network (+ tests)
packages/chain/           Testnet transactions: open/settle/close tabs, demo token
apps/web/                 React + Vite PWA, buyer and vendor roles
scripts/demo.ts           `npm run demo`
contracts/one-way-channel Submodule, unmodified (Rust, Soroban SDK 25.3)
contracts/wasm/           Built channel.wasm + SHA256SUMS, so running needs no Rust
```

### `@nosignal/offline-commit`

| Function | What it does |
|---|---|
| `commitmentBytes(channel, amount, network)` | The exact bytes the contract verifies, byte-identical to its `prepare_commitment` |
| `signVoucher` / `verifyVoucherSignature` | Buyer signs a cumulative amount; vendor checks it on-device |
| `encodeVoucher` / `decodeVoucher` | QR text `nsp1:<tab>:<amount>:<sig base64url>[:<note>]`, about 160 characters |
| `acceptVoucher(voucher, snapshot, state, policy)` | The vendor's offline decision, pure function, returns the price paid or a reason |
| `fetchTabSnapshot` | While online, reads the tab's configuration straight from contract instance storage (the contract has no getter for the commitment key or close state) |
| `mustSettleBy`, `settleArgs`, `remainingOnTab` | When the vendor must reconnect, what to pass to `settle`, what is left |

### Tests

```bash
npm test             # 41 library tests (unit + fast-check properties, incl. the browser Buffer polyfill) + 10 web tests
npm run test:testnet # live, read-only: compares offline bytes with prepare_commitment, simulates settle
```

Property tests check, over random sequences, that a vendor never accepts more than the deposit in total and that the prices it reports sum to the amount it can settle.

## Security notes and limitations

- **Per-vendor tabs.** A tab pays one vendor. Paying any vendor offline needs collateral and slashing; that is the roadmap, not this build.
- **Vendor must reconnect within the refund window** (7 days by default) after a buyer starts closing. The app shows the deadline for each tab with unsettled payments.
- **Unsigned note.** The note on a QR ("2 tacos") is a label only; amounts always come from the signed total.
- **"Vendor didn't scan it".** A buyer can cancel the last QR if the vendor never scanned it. If the vendor did scan it, the vendor's next receipt simply shows less than the price, so the vendor would refuse the sale; the buyer can never be charged twice.
- **Keys on the device.** Keys are stored encrypted with a PIN (PBKDF2, 310,000 rounds, AES-GCM). That deters casual access to a lost phone, not a determined attacker; a tab is meant to hold a small balance, like a prepaid card. Production would use platform key storage or passkey-derived keys.
- **Demo token.** `TUSDC`'s issuer key is derived from a published string (see `packages/chain`), so anyone can mint it. That is deliberate: the demo needs no secrets. It has no value and never should.
- **Unaudited contract,** testnet only. The `one-way-channel` contract and the smart-account kits it would pair with have not had a public audit.
- **Exchange rates** for the local-currency estimate come from a free public API and are cached for offline use, with a "rate as of" date. Test dollars are treated as USD.

## Roadmap

- Open-loop payments to any vendor, backed by buyer collateral.
- Passkey smart accounts for the buyer's main account, with sponsored fees.
- NFC instead of QR; real USDC and EURC on mainnet after an audit.

## License

Apache-2.0. The `one-way-channel` contract is © its authors, Apache-2.0.
