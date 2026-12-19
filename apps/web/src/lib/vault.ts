// PIN-encrypted local storage. One vault per role, so a buyer tab and a vendor
// tab open side by side in the same browser never overwrite each other.
//
// Honest limits: a 6-digit PIN behind PBKDF2 slows down casual access to a
// lost phone, it does not stop a determined attacker with the file. That is
// why a tab holds only a small balance, like a prepaid card.

export type Role = "buyer" | "vendor";

const PBKDF2_ITERATIONS = 310_000;
const storageKey = (role: Role) => `nsp.vault.${role}.v1`;

interface Sealed {
  v: 1;
  salt: string;
  iv: string;
  ct: string;
}

export class WrongPinError extends Error {
  constructor() {
    super("wrong PIN");
    this.name = "WrongPinError";
  }
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));

/** JSON that keeps bigints exact. */
export function serialize(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? { $big: v.toString() } : v));
}
export function deserialize<T>(text: string): T {
  return JSON.parse(text, (_k, v) => (v && typeof v === "object" && typeof v.$big === "string" ? BigInt(v.$big) : v)) as T;
}

async function deriveKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export interface VaultSession<T> {
  role: Role;
  data: T;
  save(data: T): Promise<void>;
}

function makeSession<T>(role: Role, key: CryptoKey, salt: Uint8Array, data: T): VaultSession<T> {
  // Serialize writes so a slow encryption never lands after a newer one.
  let queue: Promise<void> = Promise.resolve();
  return {
    role,
    data,
    save(next: T) {
      queue = queue.then(async () => {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(
          await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(serialize(next))),
        );
        const sealed: Sealed = { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
        localStorage.setItem(storageKey(role), JSON.stringify(sealed));
      });
      return queue;
    },
  };
}

export function vaultExists(role: Role): boolean {
  return localStorage.getItem(storageKey(role)) !== null;
}

export function wipeVault(role: Role): void {
  localStorage.removeItem(storageKey(role));
}

export function isValidPin(pin: string): boolean {
  return /^\d{6,12}$/.test(pin);
}

export async function createVault<T>(role: Role, pin: string, initial: T): Promise<VaultSession<T>> {
  if (!isValidPin(pin)) throw new RangeError("PIN must be 6 to 12 digits");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const session = makeSession(role, await deriveKey(pin, salt), salt, initial);
  await session.save(initial);
  return session;
}

export async function unlockVault<T>(role: Role, pin: string): Promise<VaultSession<T>> {
  const raw = localStorage.getItem(storageKey(role));
  if (!raw) throw new Error("no vault");
  const sealed = JSON.parse(raw) as Sealed;
  const salt = unb64(sealed.salt);
  const key = await deriveKey(pin, salt);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(sealed.iv) as BufferSource }, key, unb64(sealed.ct) as BufferSource);
  } catch {
    throw new WrongPinError();
  }
  return makeSession(role, key, salt, deserialize<T>(new TextDecoder().decode(plain)));
}
