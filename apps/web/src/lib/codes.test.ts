import { Keypair, Networks } from "@stellar/stellar-sdk";
import { VoucherFormatError, encodeVoucher, signVoucher } from "@nosignal/offline-commit";
import { describe, expect, it } from "vitest";
import { cardCode, parseCode, tabCode, vendorCode } from "./codes";
import { deserialize, serialize } from "./vault";

const TAB = "CCHNMVXLF5GSY55G2PMHRGAZ5MD7ROJ4RGJRRTJCRG3TFZC62RXO3HVQ";
const VENDOR = "GAESFKC6DZ2YD2HZH3ZTI7JEAXETT3OPR6VAFZZ5JQDGNZYBKYPWP4FP";
const FUNDER = "GDCLWO6E2MG7F5H7SKV2SMRQ3FXSMAAVPOWT2YH3BGYIFPBWDEW7OALT";

describe("parseCode", () => {
  it("reads vendor codes with and without a name, and bare addresses", () => {
    expect(parseCode(vendorCode(VENDOR, "Taco Truck"))).toEqual({ kind: "vendor", address: VENDOR, name: "Taco Truck" });
    expect(parseCode(vendorCode(VENDOR, ""))).toEqual({ kind: "vendor", address: VENDOR, name: undefined });
    expect(parseCode(VENDOR)).toEqual({ kind: "vendor", address: VENDOR });
  });

  it("reads tab codes", () => {
    expect(parseCode(tabCode(TAB))).toEqual({ kind: "tab", tab: TAB });
  });

  it("reads payment vouchers", () => {
    const v = signVoucher({ channel: TAB, amount: 45_000_000n, signer: Keypair.random(), networkPassphrase: Networks.TESTNET, note: "2 tacos" });
    const code = parseCode(encodeVoucher(v));
    expect(code.kind).toBe("voucher");
    expect(code.kind === "voucher" && code.voucher.amount).toBe(45_000_000n);
  });

  it("round-trips Aid Mode spending cards", () => {
    const secret = Keypair.random().secret();
    const card = { tab: TAB, secret, vendor: VENDOR, deposit: 50_000_000n, label: "Amina: rice & beans", fundedBy: FUNDER };
    expect(parseCode(cardCode(card))).toEqual({ kind: "card", ...card });
  });

  it.each(["", "hello", "nsp1-tab:GABC", `nsp1-card:${TAB}:notasecret:${VENDOR}:5:${FUNDER}:x`, "nsp1:junk"])("rejects %j", (text) => {
    expect(() => parseCode(text)).toThrow(VoucherFormatError);
  });
});

describe("vault serialization", () => {
  it("keeps bigints exact", () => {
    const data = { deposit: 2n ** 100n + 1n, list: [{ total: 72_500_000n }], name: "x" };
    expect(deserialize(serialize(data))).toEqual(data);
  });
});
