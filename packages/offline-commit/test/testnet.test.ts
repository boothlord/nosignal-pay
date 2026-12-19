// Live checks against the day-1 tab on Stellar testnet. Read-only: nothing is
// submitted. Run with `npm run test:testnet`. Set COMMITMENT_SECRET (the tab's
// commitment key, S...) to also simulate `settle` with a freshly signed voucher.
import { Keypair, Networks, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MIN_REFUND_WAITING_PERIOD,
  acceptVoucher,
  commitmentBytes,
  fetchTabSnapshot,
  initialTabState,
  signVoucher,
  simulateRead,
} from "../src/index.js";

const RPC_URL = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const TAB1 = "CCHNMVXLF5GSY55G2PMHRGAZ5MD7ROJ4RGJRRTJCRG3TFZC62RXO3HVQ";
const TUSDC = "CAQ7SXSW2OVJLJZ4KX26J6NXBJFTX7KH2DZALU3B3HG764JG4DQO4GCA";
const BUYER = "GDCLWO6E2MG7F5H7SKV2SMRQ3FXSMAAVPOWT2YH3BGYIFPBWDEW7OALT";
const VENDOR = "GAESFKC6DZ2YD2HZH3ZTI7JEAXETT3OPR6VAFZZ5JQDGNZYBKYPWP4FP";
const COMMITMENT_KEY = "GA5UQNAEPX7H2OUC4FYPEECLLTYK4OONVN3LEEBGU5XL5YVYEWDFAOYD";

const live = process.env.NOSIGNAL_TESTNET === "1";
const server = new rpc.Server(RPC_URL);
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });

describe.skipIf(!live)("testnet: day-1 tab", { timeout: 60_000 }, () => {
  it("reads the tab's configuration from instance storage", async () => {
    const snap = await fetchTabSnapshot(server, TAB1, VENDOR);
    expect(snap).toMatchObject({
      channel: TAB1,
      token: TUSDC,
      from: BUYER,
      to: VENDOR,
      commitmentKey: COMMITMENT_KEY,
      deposited: 100_000_000n,
      refundWaitingPeriod: DEFAULT_MIN_REFUND_WAITING_PERIOD,
      closeEffectiveAtLedger: null,
      networkPassphrase: Networks.TESTNET,
    });
    expect(snap.withdrawn).toBeGreaterThanOrEqual(35_000_000n);
  });

  it("builds the same bytes as prepare_commitment for several amounts", async () => {
    for (const amount of [0n, 1n, 35_000_000n, 99_999_999n, 10n ** 30n]) {
      const onChain = (await simulateRead(server, VENDOR, TAB1, "prepare_commitment", i128(amount))) as Buffer;
      expect(Buffer.from(commitmentBytes(TAB1, amount, Networks.TESTNET)).toString("hex")).toBe(Buffer.from(onChain).toString("hex"));
    }
  });

  it.skipIf(!process.env.COMMITMENT_SECRET)("a voucher the vendor accepts offline also passes the contract's settle", async () => {
    const signer = Keypair.fromSecret(process.env.COMMITMENT_SECRET!);
    const snap = await fetchTabSnapshot(server, TAB1, VENDOR);
    const amount = snap.withdrawn + 1_000_000n;
    const v = signVoucher({ channel: TAB1, amount, signer, networkPassphrase: Networks.TESTNET });

    const decision = acceptVoucher(v, snap, initialTabState(snap), { vendor: VENDOR, minRefundWaitingPeriod: DEFAULT_MIN_REFUND_WAITING_PERIOD });
    expect(decision.ok).toBe(true);

    const sig = xdr.ScVal.scvBytes(Buffer.from(v.signature));
    await expect(simulateRead(server, VENDOR, TAB1, "settle", i128(amount), sig)).resolves.toBeNull();
    // Same signature, different amount: the contract must refuse it too.
    await expect(simulateRead(server, VENDOR, TAB1, "settle", i128(amount + 1n), sig)).rejects.toThrow(/simulation of settle failed/);
  });
});
