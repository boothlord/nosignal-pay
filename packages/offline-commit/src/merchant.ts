import { verifyVoucherSignature, type Voucher } from "./voucher.js";

/**
 * What the vendor's device knew about a tab the last time it was online.
 * Everything here comes from the chain (see `fetchTabSnapshot`).
 */
export interface TabSnapshot {
  channel: string;
  token: string;
  /** Buyer (funder). */
  from: string;
  /** Vendor (recipient): the only address that can settle. */
  to: string;
  /** ed25519 commitment key, G... form. */
  commitmentKey: string;
  /** Total ever paid into the tab: current balance plus already withdrawn. */
  deposited: bigint;
  /** Cumulative amount already settled to the vendor. */
  withdrawn: bigint;
  /** Ledgers between the buyer's `close_start` and `refund`. */
  refundWaitingPeriod: number;
  /** Set once the buyer has called `close_start`. */
  closeEffectiveAtLedger: number | null;
  /** Ledger sequence when the snapshot was taken. */
  ledger: number;
  /** Unix time (ms) when the snapshot was taken. */
  syncedAt: number;
  networkPassphrase: string;
}

/** The vendor's local record for one tab. */
export interface TabState {
  /** Highest cumulative amount accepted so far (starts at `withdrawn`). */
  highest: bigint;
  /** Signature for `highest`: what the vendor submits to `settle`. Null until a voucher is accepted. */
  highestSignature: Uint8Array | null;
}

export interface AcceptPolicy {
  /** This vendor's address. Vouchers for tabs paying someone else are refused. */
  vendor: string;
  /** Refuse tabs whose refund waiting period is shorter than this many ledgers. */
  minRefundWaitingPeriod: number;
}

export type RejectReason =
  | "unknown_tab"
  | "wrong_vendor"
  | "tab_closing"
  | "waiting_period_too_short"
  | "bad_signature"
  | "not_increasing"
  | "exceeds_deposit";

export type AcceptResult =
  | { ok: true; paid: bigint; state: TabState }
  | { ok: false; reason: RejectReason };

/** About 7 days of 5-second ledgers. */
export const DEFAULT_MIN_REFUND_WAITING_PERIOD = 120_960;

export function initialTabState(snapshot: TabSnapshot): TabState {
  return { highest: snapshot.withdrawn, highestSignature: null };
}

/**
 * Decide, with no network, whether to accept a voucher. Pure: returns the new
 * state on success and never mutates its inputs.
 *
 * Accepting is safe when the vendor settles before the buyer can refund. A
 * snapshot that is not closing guarantees at least `refundWaitingPeriod`
 * ledgers after `syncedAt` (see `mustSettleBy`).
 */
export function acceptVoucher(
  voucher: Voucher,
  snapshot: TabSnapshot | undefined,
  state: TabState,
  policy: AcceptPolicy,
): AcceptResult {
  if (!snapshot || snapshot.channel !== voucher.channel) return { ok: false, reason: "unknown_tab" };
  if (snapshot.to !== policy.vendor) return { ok: false, reason: "wrong_vendor" };
  if (snapshot.closeEffectiveAtLedger !== null) return { ok: false, reason: "tab_closing" };
  if (snapshot.refundWaitingPeriod < policy.minRefundWaitingPeriod) {
    return { ok: false, reason: "waiting_period_too_short" };
  }
  if (!verifyVoucherSignature(voucher, snapshot.commitmentKey, snapshot.networkPassphrase)) {
    return { ok: false, reason: "bad_signature" };
  }
  if (voucher.amount <= state.highest) return { ok: false, reason: "not_increasing" };
  // `settle` pays `amount - withdrawn` out of the balance, so anything above
  // `deposited` could never be settled.
  if (voucher.amount > snapshot.deposited) return { ok: false, reason: "exceeds_deposit" };
  return {
    ok: true,
    paid: voucher.amount - state.highest,
    state: { highest: voucher.amount, highestSignature: voucher.signature },
  };
}

/** Amount still spendable on the tab as far as the vendor knows. */
export function remainingOnTab(snapshot: TabSnapshot, state: TabState): bigint {
  const left = snapshot.deposited - state.highest;
  return left > 0n ? left : 0n;
}

/**
 * Latest time (ms) the vendor must be back online to settle. Conservative:
 * assumes the buyer called `close_start` right after the snapshot.
 */
export function mustSettleBy(snapshot: TabSnapshot, ledgerCloseSeconds = 5): number {
  return snapshot.syncedAt + snapshot.refundWaitingPeriod * ledgerCloseSeconds * 1000;
}

/** Arguments for the contract's `settle`/`close`, or null if nothing new to settle. */
export function settleArgs(snapshot: TabSnapshot, state: TabState): { amount: bigint; sig: string } | null {
  if (!state.highestSignature || state.highest <= snapshot.withdrawn) return null;
  return { amount: state.highest, sig: Buffer.from(state.highestSignature).toString("hex") };
}
