import { Address, StrKey, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";

/** Largest value an i128 can hold. Commitment amounts are i128 in the contract. */
export const MAX_I128 = (1n << 127n) - 1n;

/** Domain separator the one-way-channel contract puts in every commitment. */
export const COMMITMENT_DOMAIN = "chancmmt";

/** Network ID: SHA-256 of the network passphrase, as `env.ledger().network_id()` returns it. */
export function networkId(networkPassphrase: string): Uint8Array {
  return new Uint8Array(hash(Buffer.from(networkPassphrase, "utf8")));
}

/** Throws unless `channel` is a contract address (C...). */
export function assertChannelId(channel: string): void {
  if (!StrKey.isValidContract(channel)) {
    throw new RangeError(`not a contract address: ${channel}`);
  }
}

/** Throws unless `amount` fits the contract's non-negative i128. */
export function assertAmount(amount: bigint): void {
  if (typeof amount !== "bigint") throw new TypeError("amount must be a bigint");
  if (amount < 0n || amount > MAX_I128) throw new RangeError(`amount out of range: ${amount}`);
}

/**
 * The exact bytes the channel contract verifies a signature over, built with
 * no network access. Equal to the contract's `prepare_commitment(amount)`:
 * the XDR of `ScVal::Map` with keys sorted alphabetically
 * `{ amount: I128, channel: Address, domain: Symbol("chancmmt"), network: BytesN<32> }`.
 */
export function commitmentBytes(channel: string, amount: bigint, networkPassphrase: string): Uint8Array {
  assertChannelId(channel);
  assertAmount(amount);
  const entry = (key: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val });
  const map = xdr.ScVal.scvMap([
    entry("amount", nativeToScVal(amount, { type: "i128" })),
    entry("channel", new Address(channel).toScVal()),
    entry("domain", xdr.ScVal.scvSymbol(COMMITMENT_DOMAIN)),
    entry("network", xdr.ScVal.scvBytes(Buffer.from(networkId(networkPassphrase)))),
  ]);
  return new Uint8Array(map.toXDR());
}
