// Browsers get Buffer from the `buffer` polyfill, which lacks some Node
// encodings (it has no "base64url"). Run the QR round trip under it.
import { Buffer as BrowserBuffer } from "buffer";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodeVoucher, encodeVoucher, signVoucher, verifyVoucherSignature } from "../src/index.js";

const TAB = "CCHNMVXLF5GSY55G2PMHRGAZ5MD7ROJ4RGJRRTJCRG3TFZC62RXO3HVQ";

describe("with the browser Buffer polyfill", () => {
  const nodeBuffer = globalThis.Buffer;
  beforeAll(() => {
    (globalThis as { Buffer: unknown }).Buffer = BrowserBuffer;
  });
  afterAll(() => {
    globalThis.Buffer = nodeBuffer;
  });

  it("encodes, decodes and verifies a voucher", () => {
    const key = Keypair.random();
    for (let i = 0; i < 50; i++) {
      const v = signVoucher({ channel: TAB, amount: BigInt(i * 1_000_003), signer: key, networkPassphrase: Networks.TESTNET, note: "taco ☕" });
      const back = decodeVoucher(encodeVoucher(v));
      expect(back).toEqual(v);
      expect(verifyVoucherSignature(back, key.publicKey(), Networks.TESTNET)).toBe(true);
    }
  });
});
