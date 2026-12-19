import { useCallback, useReducer, useRef } from "react";
import type { VaultSession } from "./vault";

/**
 * Vault data as React state. `update` applies to the latest value (safe across
 * awaits) and persists it encrypted.
 */
export function useVaultData<T>(session: VaultSession<T>): [T, (fn: (d: T) => T) => T] {
  const ref = useRef(session.data);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const update = useCallback(
    (fn: (d: T) => T) => {
      ref.current = fn(ref.current);
      session.data = ref.current;
      void session.save(ref.current);
      rerender();
      return ref.current;
    },
    [session],
  );
  return [ref.current, update];
}
