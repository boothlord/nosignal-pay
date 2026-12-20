// On-chain operations for NoSignal Pay. Works in Node and in the browser.
// Everything here needs a network connection; the offline parts live in
// @nosignal/offline-commit.
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import type { Transaction } from "@stellar/stellar-sdk";
import { DEFAULT_MIN_REFUND_WAITING_PERIOD, simulateRead } from "@nosignal/offline-commit";

export interface Chain {
  server: rpc.Server;
  networkPassphrase: string;
  /** Explorer links are only offered for testnet. */
  name: "testnet";
}

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";

export function testnet(rpcUrl: string = TESTNET_RPC_URL): Chain {
  return { server: new rpc.Server(rpcUrl), networkPassphrase: Networks.TESTNET, name: "testnet" };
}

export const explorerTx = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const explorerContract = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
export const explorerAccount = (id: string) => `https://stellar.expert/explorer/testnet/account/${id}`;

const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });

/** Fund an account with Friendbot (testnet only). */
export async function fund(chain: Chain, address: string): Promise<void> {
  await chain.server.fundAddress(address);
}

export async function accountExists(chain: Chain, address: string): Promise<boolean> {
  try {
    await chain.server.getAccount(address);
    return true;
  } catch {
    return false;
  }
}

async function submit(chain: Chain, tx: Transaction, signer: Keypair): Promise<rpc.Api.GetSuccessfulTransactionResponse & { hash: string }> {
  tx.sign(signer);
  const sent = await chain.server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`transaction rejected: ${sent.errorResult?.result?.type ?? "unknown"}`);
  const final = await chain.server.pollTransaction(sent.hash, { attempts: 30 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`transaction ${sent.hash} ended with status ${final.status}`);
  }
  return { ...(final as rpc.Api.GetSuccessfulTransactionResponse), hash: sent.hash };
}

/** Submit classic operations with `signer` as source. Returns the transaction hash. */
export async function sendClassic(chain: Chain, signer: Keypair, ...ops: xdr.Operation[]): Promise<string> {
  const account = await chain.server.getAccount(signer.publicKey());
  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: chain.networkPassphrase }).setTimeout(60);
  for (const op of ops) builder.addOperation(op);
  return (await submit(chain, builder.build(), signer)).hash;
}

/** Submit one Soroban operation. `signer` is the source, which covers its own `require_auth`. */
export async function sendSoroban(chain: Chain, signer: Keypair, op: xdr.Operation): Promise<{ hash: string; returnValue: xdr.ScVal | undefined }> {
  const account = await chain.server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: chain.networkPassphrase }).addOperation(op).setTimeout(60).build();
  const prepared = (await chain.server.prepareTransaction(tx)) as Transaction;
  const res = await submit(chain, prepared, signer);
  return { hash: res.hash, returnValue: res.returnValue };
}

export function invoke(chain: Chain, signer: Keypair, contractId: string, method: string, ...args: xdr.ScVal[]) {
  return sendSoroban(chain, signer, new Contract(contractId).call(method, ...args));
}

// ---------- tokens ----------

/** SEP-41 balance of `who`. `source` is any existing account, used for simulation. */
export async function tokenBalance(chain: Chain, sac: string, who: string, source: string): Promise<bigint> {
  return BigInt((await simulateRead(chain.server, source, sac, "balance", new Address(who).toScVal())) as bigint);
}

/** The classic asset behind a Stellar Asset Contract (its `name()` is "CODE:ISSUER"). */
export async function assetOfSac(chain: Chain, sac: string, source: string): Promise<Asset> {
  const name = (await simulateRead(chain.server, source, sac, "name")) as string;
  if (name === "native") return Asset.native();
  const [code, issuer] = name.split(":");
  if (!code || !issuer) throw new Error(`not a Stellar Asset Contract: ${sac}`);
  return new Asset(code, issuer);
}

/** True if `holder` can receive `asset` (native always can). */
export async function hasTrustline(chain: Chain, holder: string, asset: Asset): Promise<boolean> {
  if (asset.isNative() || asset.getIssuer() === holder) return true;
  const account = await chain.server.getAccount(holder);
  const balances = (account as unknown as { balances?: { asset_code?: string; asset_issuer?: string }[] }).balances;
  if (balances) return balances.some((b) => b.asset_code === asset.getCode() && b.asset_issuer === asset.getIssuer());
  // RPC accounts carry no balances: look the trustline up directly.
  const key = xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({ accountId: Keypair.fromPublicKey(holder).xdrAccountId(), asset: asset.toTrustLineXDRObject() }),
  );
  return (await chain.server.getLedgerEntries(key)).entries.length > 0;
}

export async function ensureTrustline(chain: Chain, holder: Keypair, asset: Asset): Promise<string | null> {
  if (await hasTrustline(chain, holder.publicKey(), asset)) return null;
  return sendClassic(chain, holder, Operation.changeTrust({ asset }));
}

/** Deploy the Stellar Asset Contract for `asset` unless it exists. Returns its address. */
export async function ensureSac(chain: Chain, payer: Keypair, asset: Asset): Promise<string> {
  const sac = asset.contractId(chain.networkPassphrase);
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(sac).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  if ((await chain.server.getLedgerEntries(key)).entries.length === 0) {
    await sendSoroban(chain, payer, Operation.createStellarAssetContract({ asset }));
  }
  return sac;
}

/**
 * Public testnet faucet token. The issuer key is derived from a published
 * string, so ANYONE can mint it: it is worthless by design and exists only so
 * the demo needs no secrets. Never use this pattern for anything of value.
 */
export const DEMO_TOKEN_CODE = "TUSDC";
export function demoIssuer(): Keypair {
  return Keypair.fromRawEd25519Seed(Buffer.from(hash(Buffer.from("nosignal-pay:testnet-demo-issuer:v1"))));
}
export function demoAsset(): Asset {
  return new Asset(DEMO_TOKEN_CODE, demoIssuer().publicKey());
}

/** Make sure the demo issuer and its SAC exist on testnet. Returns the SAC address. */
export async function ensureDemoToken(chain: Chain): Promise<string> {
  const issuer = demoIssuer();
  if (!(await accountExists(chain, issuer.publicKey()))) await fund(chain, issuer.publicKey());
  return ensureSac(chain, issuer, demoAsset());
}

/** Give `holder` test dollars from the public faucet (adds the trustline first). */
export async function mintDemo(chain: Chain, holder: Keypair, amount: string): Promise<string> {
  await ensureDemoToken(chain);
  await ensureTrustline(chain, holder, demoAsset());
  return sendClassic(chain, demoIssuer(), Operation.payment({ destination: holder.publicKey(), asset: demoAsset(), amount }));
}

// ---------- channel ("tab") ----------

/** Upload the channel wasm unless this exact code is on the network. Returns its hash. */
export async function ensureWasm(chain: Chain, signer: Keypair, wasm: Uint8Array): Promise<Buffer> {
  const wasmHash = Buffer.from(hash(Buffer.from(wasm)));
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash }));
  if ((await chain.server.getLedgerEntries(key)).entries.length === 0) {
    await sendSoroban(chain, signer, Operation.uploadContractWasm({ wasm: Buffer.from(wasm) }));
  }
  return wasmHash;
}

export interface OpenTabParams {
  buyer: Keypair;
  vendor: string;
  token: string;
  /** Raw 32-byte ed25519 public key of the tab's commitment key. */
  commitmentPublicKey: Uint8Array;
  deposit: bigint;
  wasmHash: Uint8Array;
  refundWaitingPeriod?: number;
}

/** Deploy a one-way channel funded by the buyer. Returns the tab's contract address. */
export async function openTab(chain: Chain, p: OpenTabParams): Promise<{ tab: string; hash: string }> {
  const op = Operation.createCustomContract({
    address: new Address(p.buyer.publicKey()),
    wasmHash: Buffer.from(p.wasmHash),
    salt: Keypair.random().rawPublicKey(),
    constructorArgs: [
      new Address(p.token).toScVal(),
      new Address(p.buyer.publicKey()).toScVal(),
      xdr.ScVal.scvBytes(Buffer.from(p.commitmentPublicKey)),
      new Address(p.vendor).toScVal(),
      i128(p.deposit),
      nativeToScVal(p.refundWaitingPeriod ?? DEFAULT_MIN_REFUND_WAITING_PERIOD, { type: "u32" }),
    ],
  });
  const { hash: h, returnValue } = await sendSoroban(chain, p.buyer, op);
  if (!returnValue) throw new Error("deploy returned no address");
  return { tab: Address.fromScVal(returnValue).toString(), hash: h };
}

const sigVal = (sigHex: string) => xdr.ScVal.scvBytes(Buffer.from(sigHex, "hex"));

/** Vendor withdraws up to `amount` (cumulative) and keeps the tab open. */
export async function settle(chain: Chain, vendor: Keypair, tab: string, amount: bigint, sigHex: string): Promise<string> {
  return (await invoke(chain, vendor, tab, "settle", i128(amount), sigVal(sigHex))).hash;
}

/** Vendor withdraws up to `amount` and closes the tab; the rest is refunded to the buyer. */
export async function closeTab(chain: Chain, vendor: Keypair, tab: string, amount: bigint, sigHex: string): Promise<string> {
  return (await invoke(chain, vendor, tab, "close", i128(amount), sigVal(sigHex))).hash;
}

export async function topUp(chain: Chain, buyer: Keypair, tab: string, amount: bigint): Promise<string> {
  return (await invoke(chain, buyer, tab, "top_up", i128(amount))).hash;
}

/** Buyer starts closing; refund is possible after the waiting period. */
export async function closeStart(chain: Chain, buyer: Keypair, tab: string): Promise<string> {
  return (await invoke(chain, buyer, tab, "close_start")).hash;
}

export async function refund(chain: Chain, buyer: Keypair, tab: string): Promise<string> {
  return (await invoke(chain, buyer, tab, "refund")).hash;
}
