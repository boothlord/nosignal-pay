// NoSignal Pay end-to-end demo on Stellar testnet. No secrets needed:
// every account is created fresh and funded by Friendbot.
//
//   npm run demo
//
// 1. Online: issue a test dollar (TUSDC), buyer opens a 20 TUSDC tab with a vendor.
// 2. Offline: buyer pays three times with signed QR vouchers; vendor checks each
//    on-device and refuses a replay, an overspend and a forgery.
// 3. Online again: vendor settles the latest voucher in one transaction.
// 4. Buyer starts closing the tab; the vendor's device now refuses new vouchers,
//    and the vendor closes the tab, which refunds the rest to the buyer.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import {
  DEFAULT_MIN_REFUND_WAITING_PERIOD,
  acceptVoucher,
  decodeVoucher,
  encodeVoucher,
  fetchTabSnapshot,
  formatAmount,
  initialTabState,
  mustSettleBy,
  parseAmount,
  remainingOnTab,
  settleArgs,
  signVoucher,
  type TabState,
} from "@nosignal/offline-commit";
import {
  closeStart,
  closeTab,
  ensureWasm,
  fund,
  explorerContract,
  explorerTx,
  openTab,
  sendClassic,
  sendSoroban,
  settle,
  testnet,
  tokenBalance,
} from "@nosignal/chain";

const chain = testnet(process.env.STELLAR_RPC_URL);
const NETWORK = chain.networkPassphrase;
const server = chain.server;

async function newFundedAccount(): Promise<Keypair> {
  const kp = Keypair.random();
  await fund(chain, kp.publicKey());
  return kp;
}

const WASM_PATH = new URL("../contracts/wasm/channel.wasm", import.meta.url);
const TAB_DEPOSIT = parseAmount("20");
const proof: Record<string, string> = {};

const c = { dim: "\x1b[2m", green: "\x1b[32m", red: "\x1b[31m", bold: "\x1b[1m", cyan: "\x1b[36m", reset: "\x1b[0m" };
const step = (t: string) => console.log(`\n${c.bold}${c.cyan}== ${t}${c.reset}`);
const info = (t: string) => console.log(`   ${t}`);
const ok = (t: string) => console.log(`   ${c.green}✓${c.reset} ${t}`);
const no = (t: string) => console.log(`   ${c.red}✗${c.reset} ${t}`);
const tx = (label: string, h: string) => {
  proof[label] = h;
  console.log(`   ${c.dim}${label}: ${explorerTx(h)}${c.reset}`);
};

async function main() {
  step("1. Online setup on testnet");
  info("Creating issuer, buyer and vendor accounts with Friendbot...");
  const [issuer, buyer, vendor] = await Promise.all([newFundedAccount(), newFundedAccount(), newFundedAccount()]);
  ok(`buyer  ${buyer.publicKey()}`);
  ok(`vendor ${vendor.publicKey()}`);

  info("Issuing test dollar TUSDC and its Stellar Asset Contract...");
  const asset = new Asset("TUSDC", issuer.publicKey());
  for (const h of [buyer, vendor]) await sendClassic(chain, h, Operation.changeTrust({ asset }));
  await sendSoroban(chain, issuer, Operation.createStellarAssetContract({ asset }));
  const sac = asset.contractId(NETWORK);
  await sendClassic(chain, issuer, Operation.payment({ destination: buyer.publicKey(), asset, amount: "100" }));
  ok(`TUSDC contract ${sac}, buyer holds 100 TUSDC`);

  const wasmHash = await ensureWasm(chain, buyer, readFileSync(WASM_PATH));
  ok(`channel wasm on testnet: ${wasmHash.toString("hex").slice(0, 16)}...`);

  // The commitment key stays on the buyer's phone. It is not the account key:
  // losing it can cost at most what is left on this one tab.
  const commitmentKey = Keypair.random();
  info(`Buyer opens a ${formatAmount(TAB_DEPOSIT)} TUSDC tab with the vendor...`);
  const opened = await openTab(chain, {
    buyer,
    vendor: vendor.publicKey(),
    token: sac,
    commitmentPublicKey: commitmentKey.rawPublicKey(),
    deposit: TAB_DEPOSIT,
    wasmHash,
    refundWaitingPeriod: DEFAULT_MIN_REFUND_WAITING_PERIOD,
  });
  const tab = { id: opened.tab, hash: opened.hash };
  ok(`tab ${tab.id}`);
  info(`${c.dim}${explorerContract(tab.id)}${c.reset}`);
  tx("open tab", tab.hash);

  info("Vendor syncs the tab while online...");
  let snapshot = await fetchTabSnapshot(server, tab.id, vendor.publicKey());
  let state: TabState = initialTabState(snapshot);
  const policy = { vendor: vendor.publicKey(), minRefundWaitingPeriod: DEFAULT_MIN_REFUND_WAITING_PERIOD };
  ok(`deposit ${formatAmount(snapshot.deposited)} TUSDC, refund window ${snapshot.refundWaitingPeriod} ledgers`);
  ok(`vendor must be back online by ${new Date(mustSettleBy(snapshot)).toISOString()}`);

  step("2. Offline: no RPC calls from here until step 3");
  const pay = (total: string, note: string) =>
    encodeVoucher(signVoucher({ channel: tab.id, amount: parseAmount(total), signer: commitmentKey, networkPassphrase: NETWORK, note }));
  const scan = (qr: string, label: string) => {
    const r = acceptVoucher(decodeVoucher(qr), snapshot, state, policy);
    if (r.ok) {
      state = r.state;
      ok(`${label}: accepted ${formatAmount(r.paid)} TUSDC (left on tab ${formatAmount(remainingOnTab(snapshot, state))})`);
    } else {
      no(`${label}: refused (${r.reason})`);
    }
    return r.ok;
  };

  const qr1 = pay("4.5", "taco x2");
  info(`${c.dim}QR: ${qr1}${c.reset}`);
  const results = [
    scan(qr1, "taco x2       "),
    scan(pay("7.25", "lemonade"), "lemonade      "),
    scan(pay("12", "t-shirt"), "t-shirt       "),
  ];
  const refusals = [
    !scan(qr1, "replay taco QR"),
    !scan(pay("25", "too much"), "overspend     "),
    !scan(
      encodeVoucher(signVoucher({ channel: tab.id, amount: parseAmount("13"), signer: Keypair.random(), networkPassphrase: NETWORK })),
      "forged key    ",
    ),
  ];
  if (results.includes(false) || refusals.includes(false)) throw new Error("offline checks did not behave as expected");

  step("3. Back online: vendor settles the latest voucher");
  const args = settleArgs(snapshot, state);
  if (!args) throw new Error("nothing to settle");
  tx("settle", await settle(chain, vendor, tab.id, args.amount, args.sig));
  const vendorBal = await tokenBalance(chain, sac, vendor.publicKey(), vendor.publicKey());
  ok(`vendor received ${formatAmount(vendorBal)} TUSDC on-chain for 3 offline payments`);
  if (vendorBal !== parseAmount("12")) throw new Error(`expected 12 TUSDC, got ${formatAmount(vendorBal)}`);

  step("4. Buyer starts closing the tab");
  tx("close_start", await closeStart(chain, buyer, tab.id));
  snapshot = await fetchTabSnapshot(server, tab.id, vendor.publicKey());
  state = initialTabState(snapshot);
  ok(`vendor re-synced: closing at ledger ${snapshot.closeEffectiveAtLedger}`);
  if (scan(pay("13", "after close"), "new voucher   ")) throw new Error("a closing tab must refuse vouchers");

  info("Vendor closes the tab with its latest voucher; the rest goes back to the buyer...");
  tx("close", await closeTab(chain, vendor, tab.id, args.amount, args.sig));
  const buyerBal = await tokenBalance(chain, sac, buyer.publicKey(), buyer.publicKey());
  ok(`buyer holds ${formatAmount(buyerBal)} TUSDC (100 - 12 spent)`);
  if (buyerBal !== parseAmount("88")) throw new Error(`expected 88 TUSDC, got ${formatAmount(buyerBal)}`);

  mkdirSync(new URL("./out/", import.meta.url), { recursive: true });
  const out = new URL(`./out/demo-${Date.now()}.json`, import.meta.url);
  writeFileSync(out, JSON.stringify({ network: "testnet", token: sac, tab: tab.id, buyer: buyer.publicKey(), vendor: vendor.publicKey(), transactions: proof }, null, 2));
  console.log(`\n${c.green}${c.bold}Demo complete.${c.reset} On-chain proof written to ${out.pathname}`);
}

main().catch((e) => {
  console.error(`\n${c.red}Demo failed:${c.reset}`, e instanceof Error ? e.message : e);
  process.exit(1);
});
