import {
  Address,
  BASE_FEE,
  Contract,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { assertChannelId } from "./commitment.js";
import type { TabSnapshot } from "./merchant.js";

/** Storage keys of the one-way-channel contract (`DataKey` enum). */
type ChannelStorage = Partial<{
  Token: string;
  From: string;
  CommitmentKey: Uint8Array;
  To: string;
  RefundWaitingPeriod: number;
  WithdrawnAmount: bigint;
  CloseEffectiveAtLedger: number;
}>;

/**
 * Read the contract's instance storage directly. The contract has no getter
 * for the commitment key or the close state, but both live in instance storage.
 */
export async function readChannelStorage(server: rpc.Server, channel: string): Promise<{ storage: ChannelStorage; ledger: number }> {
  assertChannelId(channel);
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(channel).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const res = await server.getLedgerEntries(key);
  const entry = res.entries[0];
  if (!entry) throw new Error(`channel not found on this network: ${channel}`);
  const data = entry.val;
  if (data.type !== "contractData" || data.contractData.val.type !== "scvContractInstance") {
    throw new Error(`not a contract instance: ${channel}`);
  }
  const storage: Record<string, unknown> = {};
  for (const item of data.contractData.val.instance.storage ?? []) {
    const k = scValToNative(item.key) as unknown;
    // Unit enum variants are encoded as a one-element vec: [Symbol("Name")].
    const name = Array.isArray(k) ? k[0] : k;
    if (typeof name === "string") storage[name] = scValToNative(item.val);
  }
  return { storage: storage as ChannelStorage, ledger: res.latestLedger };
}

/** Run a read-only contract call through simulation. `source` must be an existing account. */
export async function simulateRead(server: rpc.Server, source: string, channel: string, method: string, ...args: xdr.ScVal[]): Promise<unknown> {
  const account = await server.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: (await server.getNetwork()).passphrase })
    .addOperation(new Contract(channel).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    throw new Error(`simulation of ${method} failed: ${"error" in sim ? sim.error : "no result"}`);
  }
  return scValToNative(sim.result.retval);
}

/**
 * Take a fresh snapshot of a tab while online. `source` is any existing
 * account (normally the vendor) used to simulate `deposited`.
 */
export async function fetchTabSnapshot(server: rpc.Server, channel: string, source: string): Promise<TabSnapshot> {
  const [{ storage, ledger }, deposited, network] = await Promise.all([
    readChannelStorage(server, channel),
    simulateRead(server, source, channel, "deposited"),
    server.getNetwork(),
  ]);
  const { Token, From, To, CommitmentKey, RefundWaitingPeriod } = storage;
  if (!Token || !From || !To || !CommitmentKey || RefundWaitingPeriod === undefined) {
    throw new Error("contract storage does not look like a one-way-channel");
  }
  return {
    channel,
    token: Token,
    from: From,
    to: To,
    commitmentKey: StrKey.encodeEd25519PublicKey(Buffer.from(CommitmentKey)),
    deposited: BigInt(deposited as bigint),
    withdrawn: storage.WithdrawnAmount ?? 0n,
    refundWaitingPeriod: RefundWaitingPeriod,
    closeEffectiveAtLedger: storage.CloseEffectiveAtLedger ?? null,
    ledger,
    syncedAt: Date.now(),
    networkPassphrase: network.passphrase,
  };
}
