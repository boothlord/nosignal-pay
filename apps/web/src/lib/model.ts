import type { TabSnapshot } from "@nosignal/offline-commit";

/** One purchase from the buyer's side. */
export interface Payment {
  at: number;
  /** Price of this purchase. */
  amount: bigint;
  /** Cumulative total signed in the voucher. */
  total: bigint;
  note?: string;
  /** The QR text, kept so the buyer can show it again. */
  code: string;
  cancelled?: boolean;
}

export interface BuyerTab {
  tab: string;
  vendor: string;
  label: string;
  token: string;
  deposit: bigint;
  /** Secret of the tab's commitment key (S...). Never leaves this device. */
  commitmentSecret: string;
  /** Highest cumulative amount this device has signed. */
  highest: bigint;
  payments: Payment[];
  openedTx: string;
  openedAt: number;
  closingTx?: string;
  /** The tab holds nothing any more (closed and paid out). */
  closed?: boolean;
  /** Aid Mode: this tab was funded by someone else and imported as a spending card. */
  fundedBy?: string;
}

export interface BuyerData {
  secret?: string;
  tabs: BuyerTab[];
  /** Aid Mode: cards this device funded for other people. */
  issuedCards: IssuedCard[];
}

export interface IssuedCard {
  tab: string;
  vendor: string;
  label: string;
  deposit: bigint;
  openedTx: string;
  openedAt: number;
}

export interface Receipt {
  at: number;
  paid: bigint;
  total: bigint;
  note?: string;
}

export interface Settlement {
  at: number;
  amount: bigint;
  tx: string;
  kind: "settle" | "close";
}

export interface VendorTab {
  snapshot: TabSnapshot;
  highest: bigint;
  /** Hex signature for `highest`; null until a voucher is accepted. */
  highestSig: string | null;
  receipts: Receipt[];
  settlements: Settlement[];
  closed?: boolean;
}

export interface ScanEvent {
  at: number;
  ok: boolean;
  tab?: string;
  paid?: bigint;
  note?: string;
  reason?: string;
}

export interface VendorData {
  secret?: string;
  /** Business name shown to buyers on the vendor code. */
  name: string;
  tabs: Record<string, VendorTab>;
  autoSettle: boolean;
  log: ScanEvent[];
}

export const emptyBuyer = (): BuyerData => ({ tabs: [], issuedCards: [] });
export const emptyVendor = (): VendorData => ({ name: "", tabs: {}, autoSettle: true, log: [] });

/** What a buyer has left on a tab, as far as this device knows. */
export const buyerRemaining = (t: BuyerTab) => (t.deposit > t.highest ? t.deposit - t.highest : 0n);

/** Accepted on this device but not yet withdrawn on-chain. */
export const vendorUnsettled = (t: VendorTab) => (t.highest > t.snapshot.withdrawn ? t.highest - t.snapshot.withdrawn : 0n);
