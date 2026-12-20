import { formatAmount } from "@nosignal/offline-commit";
import QRCode from "qrcode";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "../lib/i18n";
import { Icon } from "./icons";

/** Exchange context for showing a local-currency estimate next to stablecoin amounts. */
export const FxContext = createContext<{ currency: string; rate: number | null }>({ currency: "", rate: null });

/** "4.5" -> "4.50": cents always shown, extra precision kept. */
export function dollars(value: bigint): string {
  const [whole, frac = ""] = formatAmount(value).split(".");
  return `${whole}.${frac.padEnd(2, "0")}`;
}

/** A stablecoin amount, with an estimate in the chosen local currency. */
export function Money({ value, big, sign }: { value: bigint; big?: boolean; sign?: "+" | "-" }) {
  const { currency, rate } = useContext(FxContext);
  const usd = Number(value) / 1e7;
  const local =
    currency && currency !== "USD" && rate
      ? new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: rate > 100 ? 0 : 2 }).format(usd * rate)
      : null;
  return (
    <span className={big ? "money big" : "money"}>
      <span className="amt">
        {sign}${dollars(value)}
      </span>
      {local && <span className="local"> ≈ {local}</span>}
    </span>
  );
}

export function QR({ text, size = 280 }: { text: string; size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current) QRCode.toCanvas(canvas.current, text, { width: size, margin: 2, errorCorrectionLevel: "M" });
  }, [text, size]);
  return <canvas ref={canvas} className="qr" aria-label="QR code" data-code={text} />;
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="small"
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      <Icon name={done ? "check" : "copy"} size={16} />
      {done ? t.copied : (label ?? t.copy)}
    </button>
  );
}

export const short = (addr: string) => `${addr.slice(0, 4)}…${addr.slice(-4)}`;

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className ? `card ${className}` : "card"}>
      {(title || actions) && (
        <header>
          {title && <h2>{title}</h2>}
          {actions && <div className="actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Modal({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal onClick={(e) => e.stopPropagation()}>
        <button type="button" className="quiet icon-only modal-close" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={18} />
        </button>
        {children}
      </div>
    </div>
  );
}

/** Run an async action with busy and error state. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message.split("\n")[0]!.slice(0, 240) : String(e));
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, run, setError, setBusy };
}

export function Status({ busy, error }: { busy: string | null; error: string | null }) {
  const t = useT();
  if (busy)
    return (
      <p className="status busy" role="status">
        <span className="spinner" />
        {busy}
      </p>
    );
  if (error) return <p className="status err">{t.error}: {error}</p>;
  return null;
}
