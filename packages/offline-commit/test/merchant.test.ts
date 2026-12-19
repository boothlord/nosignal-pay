import { Keypair, Networks } from "@stellar/stellar-sdk";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MIN_REFUND_WAITING_PERIOD,
  acceptVoucher,
  formatAmount,
  initialTabState,
  mustSettleBy,
  parseAmount,
  remainingOnTab,
  settleArgs,
  signVoucher,
  type TabSnapshot,
  type TabState,
} from "../src/index.js";

const TAB = "CCHNMVXLF5GSY55G2PMHRGAZ5MD7ROJ4RGJRRTJCRG3TFZC62RXO3HVQ";
const OTHER_TAB = "CAQ7SXSW2OVJLJZ4KX26J6NXBJFTX7KH2DZALU3B3HG764JG4DQO4GCA";
const VENDOR = "GAESFKC6DZ2YD2HZH3ZTI7JEAXETT3OPR6VAFZZ5JQDGNZYBKYPWP4FP";
const BUYER = "GDCLWO6E2MG7F5H7SKV2SMRQ3FXSMAAVPOWT2YH3BGYIFPBWDEW7OALT";
const key = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7));
const net = Networks.TESTNET;
const policy = { vendor: VENDOR, minRefundWaitingPeriod: DEFAULT_MIN_REFUND_WAITING_PERIOD };

function snapshot(over: Partial<TabSnapshot> = {}): TabSnapshot {
  return {
    channel: TAB,
    token: OTHER_TAB,
    from: BUYER,
    to: VENDOR,
    commitmentKey: key.publicKey(),
    deposited: 100_000_000n, // 10 TUSDC
    withdrawn: 0n,
    refundWaitingPeriod: DEFAULT_MIN_REFUND_WAITING_PERIOD,
    closeEffectiveAtLedger: null,
    ledger: 6_333_959,
    syncedAt: 1_797_693_450_000,
    networkPassphrase: net,
    ...over,
  };
}

const voucher = (amount: bigint, channel = TAB) => signVoucher({ channel, amount, signer: key, networkPassphrase: net });

describe("acceptVoucher", () => {
  it("accepts a run of offline payments and reports each price", () => {
    const snap = snapshot();
    let state = initialTabState(snap);
    const prices: bigint[] = [];
    for (const total of ["2", "3.5", "5.25"].map((t) => parseAmount(t))) {
      const r = acceptVoucher(voucher(total), snap, state, policy);
      if (!r.ok) throw new Error(r.reason);
      prices.push(r.paid);
      state = r.state;
    }
    expect(prices.map((p) => formatAmount(p))).toEqual(["2", "1.5", "1.75"]);
    expect(formatAmount(remainingOnTab(snap, state))).toBe("4.75");
    expect(settleArgs(snap, state)?.amount).toBe(52_500_000n);
  });

  it("refuses a replayed or older voucher", () => {
    const snap = snapshot();
    const first = acceptVoucher(voucher(30_000_000n), snap, initialTabState(snap), policy);
    if (!first.ok) throw new Error(first.reason);
    expect(acceptVoucher(voucher(30_000_000n), snap, first.state, policy)).toEqual({ ok: false, reason: "not_increasing" });
    expect(acceptVoucher(voucher(20_000_000n), snap, first.state, policy)).toEqual({ ok: false, reason: "not_increasing" });
  });

  it("starts from what was already settled", () => {
    const snap = snapshot({ withdrawn: 35_000_000n });
    const state = initialTabState(snap);
    expect(acceptVoucher(voucher(35_000_000n), snap, state, policy)).toEqual({ ok: false, reason: "not_increasing" });
    const r = acceptVoucher(voucher(40_000_000n), snap, state, policy);
    expect(r.ok && r.paid).toBe(5_000_000n);
  });

  it("accepts exactly the deposit and refuses one unit more", () => {
    const snap = snapshot();
    expect(acceptVoucher(voucher(100_000_000n), snap, initialTabState(snap), policy).ok).toBe(true);
    expect(acceptVoucher(voucher(100_000_001n), snap, initialTabState(snap), policy)).toEqual({ ok: false, reason: "exceeds_deposit" });
  });

  it.each<[string, Partial<TabSnapshot> | undefined, string]>([
    ["unknown_tab", undefined, "no snapshot"],
    ["wrong_vendor", { to: BUYER }, "tab pays someone else"],
    ["tab_closing", { closeEffectiveAtLedger: 6_400_000 }, "buyer called close_start"],
    ["waiting_period_too_short", { refundWaitingPeriod: 100 }, "refund too soon"],
    ["bad_signature", { commitmentKey: Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1)).publicKey() }, "wrong key"],
    ["bad_signature", { networkPassphrase: Networks.PUBLIC }, "wrong network"],
  ])("refuses with %s (%s)", (reason, over, _why) => {
    const snap = over === undefined ? undefined : snapshot(over);
    const state: TabState = { highest: 0n, highestSignature: null };
    expect(acceptVoucher(voucher(1n), snap, state, policy)).toEqual({ ok: false, reason });
  });

  it("refuses a voucher for a different tab", () => {
    const snap = snapshot();
    expect(acceptVoucher(voucher(1n, OTHER_TAB), snap, initialTabState(snap), policy)).toEqual({ ok: false, reason: "unknown_tab" });
  });

  it("does not mutate its inputs", () => {
    const snap = snapshot();
    const state = initialTabState(snap);
    acceptVoucher(voucher(10n), snap, state, policy);
    expect(state).toEqual({ highest: 0n, highestSignature: null });
  });
});

describe("settle helpers", () => {
  it("has nothing to settle before any voucher", () => {
    const snap = snapshot();
    expect(settleArgs(snap, initialTabState(snap))).toBeNull();
  });

  it("gives about 7 days to reconnect with the default waiting period", () => {
    const snap = snapshot();
    expect(mustSettleBy(snap) - snap.syncedAt).toBe(7 * 24 * 3600 * 1000);
  });
});

describe("properties", () => {
  it("never accepts more than the deposit in total, and sums prices to the highest voucher", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 9n }),
        fc.array(fc.bigInt({ min: 0n, max: 2n * 10n ** 9n }), { maxLength: 25 }),
        (deposited, attempts) => {
          const snap = snapshot({ deposited });
          let state = initialTabState(snap);
          let total = 0n;
          for (const amt of attempts) {
            const r = acceptVoucher(voucher(amt), snap, state, policy);
            if (r.ok) {
              expect(r.paid).toBeGreaterThan(0n);
              total += r.paid;
              state = r.state;
            }
          }
          expect(total).toBe(state.highest);
          expect(state.highest).toBeLessThanOrEqual(deposited);
        },
      ),
      { numRuns: 40 },
    );
  });

  it("formatAmount and parseAmount are inverses", () => {
    fc.assert(fc.property(fc.bigInt({ min: 0n, max: 10n ** 20n }), (n) => {
      expect(parseAmount(formatAmount(n))).toBe(n);
    }));
  });
});
