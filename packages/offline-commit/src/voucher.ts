import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { assertAmount, assertChannelId, commitmentBytes } from "./commitment.js";

/**
 * A signed, cumulative payment authorization for one channel ("tab").
 * `amount` is the running total the buyer has authorized on this tab, in the
 * token's base units, not the price of this one purchase.
 */
export interface Voucher {
  channel: string;
  amount: bigint;
  /** 64-byte ed25519 signature over `commitmentBytes(channel, amount, network)`. */
  signature: Uint8Array;
  /** Optional label shown to the vendor. Not signed: never trust it for amounts. */
  note?: string;
}

export const VOUCHER_PREFIX = "nsp1";
export const MAX_NOTE_LENGTH = 64;

export class VoucherFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VoucherFormatError";
  }
}

export interface SignVoucherParams {
  channel: string;
  amount: bigint;
  /** The tab's commitment key. Holds a secret, so it lives only on the buyer's device. */
  signer: Keypair;
  networkPassphrase: string;
  note?: string;
}

/** Sign a cumulative amount offline. */
export function signVoucher({ channel, amount, signer, networkPassphrase, note }: SignVoucherParams): Voucher {
  if (!signer.canSign()) throw new TypeError("signer has no secret key");
  checkNote(note);
  const signature = new Uint8Array(signer.sign(Buffer.from(commitmentBytes(channel, amount, networkPassphrase))));
  return note === undefined ? { channel, amount, signature } : { channel, amount, signature, note };
}

/** Accepts a Stellar public key (G...) or a 64-character hex ed25519 key. */
export function toCommitmentKeypair(commitmentKey: string): Keypair {
  if (StrKey.isValidEd25519PublicKey(commitmentKey)) return Keypair.fromPublicKey(commitmentKey);
  if (/^[0-9a-fA-F]{64}$/.test(commitmentKey)) {
    return Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(Buffer.from(commitmentKey, "hex")));
  }
  throw new RangeError("commitment key must be G... or 64 hex characters");
}

/** True if the voucher was signed by `commitmentKey` for this network. Needs no network. */
export function verifyVoucherSignature(voucher: Voucher, commitmentKey: string, networkPassphrase: string): boolean {
  if (voucher.signature.length !== 64) return false;
  let message: Uint8Array;
  try {
    message = commitmentBytes(voucher.channel, voucher.amount, networkPassphrase);
  } catch {
    return false;
  }
  return toCommitmentKeypair(commitmentKey).verify(Buffer.from(message), Buffer.from(voucher.signature));
}

/**
 * Compact text for a QR code:
 * `nsp1:<channel>:<amount>:<signature base64url>[:<note, URI-encoded>]`, about 160 characters.
 */
export function encodeVoucher(voucher: Voucher): string {
  assertChannelId(voucher.channel);
  assertAmount(voucher.amount);
  if (voucher.signature.length !== 64) throw new RangeError("signature must be 64 bytes");
  checkNote(voucher.note);
  const parts = [VOUCHER_PREFIX, voucher.channel, voucher.amount.toString(10), toBase64Url(voucher.signature)];
  if (voucher.note !== undefined && voucher.note !== "") parts.push(encodeURIComponent(voucher.note));
  return parts.join(":");
}

/** Parse QR text. Throws `VoucherFormatError` for anything malformed. Does not check the signature. */
export function decodeVoucher(text: string): Voucher {
  if (typeof text !== "string" || text.length > 512) throw new VoucherFormatError("not a voucher");
  const parts = text.trim().split(":");
  if (parts.length < 4 || parts.length > 5 || parts[0] !== VOUCHER_PREFIX) {
    throw new VoucherFormatError("not a NoSignal voucher");
  }
  const [, channel, amountText, sigText, noteText] = parts as [string, string, string, string, string?];
  if (!StrKey.isValidContract(channel)) throw new VoucherFormatError("bad channel address");
  if (!/^(0|[1-9][0-9]{0,38})$/.test(amountText)) throw new VoucherFormatError("bad amount");
  const amount = BigInt(amountText);
  try {
    assertAmount(amount);
  } catch {
    throw new VoucherFormatError("amount out of range");
  }
  const signature = fromBase64Url(sigText);
  if (!signature || signature.length !== 64) throw new VoucherFormatError("bad signature encoding");
  let note: string | undefined;
  if (noteText !== undefined) {
    try {
      note = decodeURIComponent(noteText);
    } catch {
      throw new VoucherFormatError("bad note encoding");
    }
    if (note.length > MAX_NOTE_LENGTH) throw new VoucherFormatError("note too long");
  }
  return note === undefined ? { channel, amount, signature } : { channel, amount, signature, note };
}

function checkNote(note: string | undefined): void {
  if (note !== undefined && note.length > MAX_NOTE_LENGTH) {
    throw new RangeError(`note longer than ${MAX_NOTE_LENGTH} characters`);
  }
}

// Plain base64 plus character swaps: browser Buffer polyfills lack "base64url".
function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) return null;
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  const bytes = new Uint8Array(Buffer.from(b64, "base64"));
  // Reject non-canonical encodings so one signature has exactly one text form.
  return toBase64Url(bytes) === text ? bytes : null;
}
