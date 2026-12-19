import { useEffect, useState, useSyncExternalStore } from "react";
import type { Lang } from "./i18n";

// Non-secret preferences, stored in plain localStorage.
export interface Settings {
  lang: Lang;
  /** ISO currency to show next to stablecoin amounts, or "" for none. */
  currency: string;
  /** Light by default because vendors work in daylight; "system" follows the OS. */
  theme: "system" | "light" | "dark";
}

const KEY = "nsp.settings.v1";
const FX_KEY = "nsp.fx.v1";

function detectLang(): Lang {
  return navigator.language?.toLowerCase().startsWith("id") ? "id" : "en";
}

let settings: Settings = { lang: detectLang(), currency: "", theme: "light", ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
const listeners = new Set<() => void>();

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const value = useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    () => settings,
  );
  return [
    value,
    (patch) => {
      settings = { ...settings, ...patch };
      localStorage.setItem(KEY, JSON.stringify(settings));
      listeners.forEach((l) => l());
    },
  ];
}

export const CURRENCIES = ["USD", "EUR", "GBP", "NGN", "KES", "BRL", "MXN", "ARS", "PHP", "IDR", "INR", "TRY"];

interface FxCache {
  /** Units of each currency per 1 USD. */
  rates: Record<string, number>;
  at: number;
}

/**
 * USD exchange rates, cached for offline use. Test dollars are treated as
 * USD-pegged. Fetched from a free public endpoint; no user data is sent.
 */
export function useFx(online: boolean): FxCache | null {
  const [fx, setFx] = useState<FxCache | null>(() => JSON.parse(localStorage.getItem(FX_KEY) ?? "null"));
  useEffect(() => {
    if (!online) return;
    if (fx && Date.now() - fx.at < 6 * 3600_000) return;
    let cancelled = false;
    fetch("https://open.er-api.com/v6/latest/USD")
      .then((r) => r.json())
      .then((j: { result?: string; rates?: Record<string, number>; time_last_update_unix?: number }) => {
        if (cancelled || j.result !== "success" || !j.rates) return;
        const next = { rates: j.rates, at: (j.time_last_update_unix ?? Date.now() / 1000) * 1000 };
        localStorage.setItem(FX_KEY, JSON.stringify(next));
        setFx(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [online, fx]);
  return fx;
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener("online", cb);
      window.addEventListener("offline", cb);
      return () => {
        window.removeEventListener("online", cb);
        window.removeEventListener("offline", cb);
      };
    },
    () => navigator.onLine,
  );
}
