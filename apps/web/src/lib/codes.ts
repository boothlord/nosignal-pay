// Text codes shown as QR, besides payment vouchers (`nsp1:...`, see offline-commit).
import { StrKey } from "@stellar/stellar-sdk";
import { decodeVoucher, VoucherFormatError, type Voucher } from "@nosignal/offline-commit";

export type ScannedCode =
  | { kind: "voucher"; voucher: Voucher }
  | { kind: "vendor"; address: string; name?: string }
  | { kind: "tab"; tab: string }
  | { kind: "card"; tab: string; secret: string; vendor: string; deposit: bigint; label: string; fundedBy: string };

export const vendorCode = (address: string, name: string) => `nsp1-vendor:${address}${name ? `:${encodeURIComponent(name.slice(0, 40))}` : ""}`;
export const tabCode = (tab: string) => `nsp1-tab:${tab}`;
/** Aid Mode spending card. Contains the card's commitment secret: show once, to its holder only. */
export const cardCode = (c: { tab: string; secret: string; vendor: string; deposit: bigint; label: string; fundedBy: string }) =>
  ["nsp1-card", c.tab, c.secret, c.vendor, c.deposit.toString(), c.fundedBy, encodeURIComponent(c.label.slice(0, 40))].join(":");

export function parseCode(raw: string): ScannedCode {
  const text = raw.trim();
  if (text.startsWith("nsp1:")) return { kind: "voucher", voucher: decodeVoucher(text) };
  if (StrKey.isValidEd25519PublicKey(text)) return { kind: "vendor", address: text };
  const [prefix, ...rest] = text.split(":");
  if (prefix === "nsp1-vendor" && rest[0] && StrKey.isValidEd25519PublicKey(rest[0])) {
    return { kind: "vendor", address: rest[0], name: rest[1] ? safeDecode(rest[1]) : undefined };
  }
  if (prefix === "nsp1-tab" && rest[0] && StrKey.isValidContract(rest[0])) return { kind: "tab", tab: rest[0] };
  if (prefix === "nsp1-card" && rest.length === 6) {
    const [tab, secret, vendor, deposit, fundedBy, label] = rest as [string, string, string, string, string, string];
    if (
      StrKey.isValidContract(tab) &&
      StrKey.isValidEd25519SecretSeed(secret) &&
      StrKey.isValidEd25519PublicKey(vendor) &&
      StrKey.isValidEd25519PublicKey(fundedBy) &&
      /^\d{1,30}$/.test(deposit)
    ) {
      return { kind: "card", tab, secret, vendor, deposit: BigInt(deposit), label: safeDecode(label), fundedBy };
    }
  }
  throw new VoucherFormatError("unrecognized code");
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
