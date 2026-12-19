import { Networks } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { MAX_I128, commitmentBytes } from "../src/index.js";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

// Returned by the deployed contract's prepare_commitment(35000000) on testnet (day 1).
const TAB1 = "CCHNMVXLF5GSY55G2PMHRGAZ5MD7ROJ4RGJRRTJCRG3TFZC62RXO3HVQ";
const TAB1_PREPARE_35000000 =
  "0000001100000001000000040000000f00000006616d6f756e7400000000000a00000000000000000000000002160ec0" +
  "0000000f000000076368616e6e656c0000000012000000018ed656eb2f4d2c77a6d3d8789819eb07f8b93c899318cd22" +
  "89b732e45ed46eed0000000f00000006646f6d61696e00000000000f000000086368616e636d6d740000000f00000007" +
  "6e6574776f726b000000000d00000020cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472";

describe("commitmentBytes", () => {
  it("matches the contract's prepare_commitment byte for byte", () => {
    expect(hex(commitmentBytes(TAB1, 35_000_000n, Networks.TESTNET))).toBe(TAB1_PREPARE_35000000);
  });

  it("binds the network, so a testnet voucher is not valid on mainnet", () => {
    expect(hex(commitmentBytes(TAB1, 1n, Networks.TESTNET))).not.toBe(hex(commitmentBytes(TAB1, 1n, Networks.PUBLIC)));
  });

  it("accepts the full i128 range and rejects outside it", () => {
    expect(() => commitmentBytes(TAB1, 0n, Networks.TESTNET)).not.toThrow();
    expect(() => commitmentBytes(TAB1, MAX_I128, Networks.TESTNET)).not.toThrow();
    expect(() => commitmentBytes(TAB1, -1n, Networks.TESTNET)).toThrow(RangeError);
    expect(() => commitmentBytes(TAB1, MAX_I128 + 1n, Networks.TESTNET)).toThrow(RangeError);
  });

  it("rejects addresses that are not contracts", () => {
    expect(() => commitmentBytes("GDCLWO6E2MG7F5H7SKV2SMRQ3FXSMAAVPOWT2YH3BGYIFPBWDEW7OALT", 1n, Networks.TESTNET)).toThrow(RangeError);
    expect(() => commitmentBytes("nope", 1n, Networks.TESTNET)).toThrow(RangeError);
  });
});
