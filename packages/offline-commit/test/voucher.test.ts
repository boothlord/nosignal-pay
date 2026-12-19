import { Keypair, Networks } from "@stellar/stellar-sdk";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MAX_I128,
  VoucherFormatError,
  decodeVoucher,
  encodeVoucher,
  signVoucher,
  verifyVoucherSignature,
  type Voucher,
} from "../src/index.js";

const TAB = "CCHNMVXLF5GSY55G2PMHRGAZ5MD7ROJ4RGJRRTJCRG3TFZC62RXO3HVQ";
const key = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7));
const other = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9));
const net = Networks.TESTNET;

const sign = (amount: bigint, note?: string) =>
  signVoucher({ channel: TAB, amount, signer: key, networkPassphrase: net, note });

describe("sign and verify", () => {
  it("verifies with the G... key and with the raw hex key", () => {
    const v = sign(52_500_000n);
    expect(verifyVoucherSignature(v, key.publicKey(), net)).toBe(true);
    expect(verifyVoucherSignature(v, Buffer.from(key.rawPublicKey()).toString("hex"), net)).toBe(true);
  });

  it("fails for a changed amount, another key, or another network", () => {
    const v = sign(52_500_000n);
    expect(verifyVoucherSignature({ ...v, amount: 52_500_001n }, key.publicKey(), net)).toBe(false);
    expect(verifyVoucherSignature(v, other.publicKey(), net)).toBe(false);
    expect(verifyVoucherSignature(v, key.publicKey(), Networks.PUBLIC)).toBe(false);
  });

  it("does not sign with a public-only keypair", () => {
    expect(() =>
      signVoucher({ channel: TAB, amount: 1n, signer: Keypair.fromPublicKey(key.publicKey()), networkPassphrase: net }),
    ).toThrow(TypeError);
  });

  it("refuses notes over 64 characters", () => {
    expect(() => sign(1n, "x".repeat(65))).toThrow(RangeError);
  });
});

describe("QR encoding", () => {
  it("round-trips, including unicode notes", () => {
    const v = sign(35_000_000n, "taco x2 · café ☕");
    const text = encodeVoucher(v);
    expect(text.startsWith(`nsp1:${TAB}:35000000:`)).toBe(true);
    expect(text.length).toBeLessThan(260);
    expect(decodeVoucher(text)).toEqual(v);
  });

  it("omits an empty note", () => {
    expect(encodeVoucher(sign(1n, "")).split(":")).toHaveLength(4);
  });

  it.each([
    ["empty", ""],
    ["wrong prefix", `nsp2:${TAB}:1:${"A".repeat(86)}`],
    ["account not contract", `nsp1:GDCLWO6E2MG7F5H7SKV2SMRQ3FXSMAAVPOWT2YH3BGYIFPBWDEW7OALT:1:${"A".repeat(86)}`],
    ["leading zero", `nsp1:${TAB}:01:${"A".repeat(86)}`],
    ["negative", `nsp1:${TAB}:-1:${"A".repeat(86)}`],
    ["decimal amount", `nsp1:${TAB}:1.5:${"A".repeat(86)}`],
    ["over i128", `nsp1:${TAB}:${MAX_I128 + 1n}:${"A".repeat(86)}`],
    ["short signature", `nsp1:${TAB}:1:AAAA`],
    ["bad base64", `nsp1:${TAB}:1:${"*".repeat(86)}`],
    ["too many parts", `nsp1:${TAB}:1:${"A".repeat(86)}:a:b`],
  ])("rejects %s", (_name, text) => {
    expect(() => decodeVoucher(text)).toThrow(VoucherFormatError);
  });

  it("rejects non-canonical base64 so each signature has one text form", () => {
    const text = encodeVoucher(sign(1n));
    const sig = text.split(":")[3]!;
    // The last base64url char of a 64-byte value carries 2 unused bits; flipping one keeps the bytes.
    const last = sig.at(-1)!;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const tweaked = alphabet[alphabet.indexOf(last) ^ 1]!;
    expect(() => decodeVoucher(text.replace(sig, sig.slice(0, -1) + tweaked))).toThrow(VoucherFormatError);
  });
});

describe("properties", () => {
  const amount = fc.bigInt({ min: 0n, max: MAX_I128 });
  const note = fc.option(fc.string({ maxLength: 64 }), { nil: undefined });

  it("decode(encode(v)) == v for any amount, signature and note", () => {
    fc.assert(
      fc.property(amount, fc.uint8Array({ minLength: 64, maxLength: 64 }), note, (amt, sig, n) => {
        const v: Voucher = n === undefined || n === "" ? { channel: TAB, amount: amt, signature: sig } : { channel: TAB, amount: amt, signature: sig, note: n };
        expect(decodeVoucher(encodeVoucher(v))).toEqual(v);
      }),
    );
  });

  it("decodeVoucher only ever throws VoucherFormatError", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.constantFrom("nsp1:", `nsp1:${TAB}:`)).chain((s) => fc.tuple(fc.constant(s), fc.string())), ([a, b]) => {
        try {
          decodeVoucher(a + b);
        } catch (e) {
          expect(e).toBeInstanceOf(VoucherFormatError);
        }
      }),
    );
  });

  it("a signature only verifies for the amount it was made for", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 15n }), fc.bigInt({ min: 1n, max: 10n ** 9n }), (amt, delta) => {
        const v = sign(amt);
        expect(verifyVoucherSignature(v, key.publicKey(), net)).toBe(true);
        expect(verifyVoucherSignature({ ...v, amount: amt + delta }, key.publicKey(), net)).toBe(false);
      }),
      { numRuns: 50 },
    );
  });
});
