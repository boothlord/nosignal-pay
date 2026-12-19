import { ensureWasm, testnet, type Chain } from "@nosignal/chain";
import type { Keypair } from "@stellar/stellar-sdk";
import wasmUrl from "../../../../contracts/wasm/channel.wasm?url";

export const chain: Chain = testnet(import.meta.env.VITE_STELLAR_RPC_URL || undefined);

let wasmHash: Promise<Buffer> | null = null;

/** Make sure the channel contract code is on testnet; uploads it once if needed. */
export function channelWasmHash(payer: Keypair): Promise<Buffer> {
  wasmHash ??= fetch(wasmUrl)
    .then((r) => r.arrayBuffer())
    .then((buf) => ensureWasm(chain, payer, new Uint8Array(buf)))
    .catch((e) => {
      wasmHash = null;
      throw e;
    });
  return wasmHash;
}

/** Turn SDK and RPC errors into one readable line. */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message.split("\n")[0]!.slice(0, 200);
  return String(e).slice(0, 200);
}
