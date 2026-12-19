import { useState } from "react";
import { useT } from "../lib/i18n";
import { Icon } from "./icons";
import { createVault, isValidPin, unlockVault, vaultExists, wipeVault, WrongPinError, type Role, type VaultSession } from "../lib/vault";

/** Create or unlock the PIN-encrypted vault for one role. */
export function Lock<T>({ role, initial, onOpen }: { role: Role; initial: () => T; onOpen: (s: VaultSession<T>) => void }) {
  const t = useT();
  const exists = vaultExists(role);
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!isValidPin(pin)) return setError(t.pinInvalid);
    if (!exists && pin !== pin2) return setError(t.pinsDiffer);
    setBusy(true);
    try {
      onOpen(exists ? await unlockVault<T>(role, pin) : await createVault(role, pin, initial()));
    } catch (err) {
      setError(err instanceof WrongPinError ? t.wrongPin : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card lock" onSubmit={submit}>
      <p className="muted small" style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
        <Icon name={role === "buyer" ? "wallet" : "store"} size={16} />
        {role === "buyer" ? t.roleBuyerPin : t.roleVendorPin}
      </p>
      <h2>{exists ? t.enterPin : t.createPin}</h2>
      {!exists && <p className="muted">{t.createPinHint}</p>}
      <input type="password" inputMode="numeric" autoComplete="off" autoFocus value={pin} onChange={(e) => setPin(e.target.value)} placeholder={t.pin} aria-label={t.pin} />
      {!exists && (
        <input type="password" inputMode="numeric" autoComplete="off" value={pin2} onChange={(e) => setPin2(e.target.value)} placeholder={t.confirmPin} aria-label={t.confirmPin} />
      )}
      {error && <p className="status err">{error}</p>}
      <button type="submit" className="primary lg" disabled={busy}>
        {busy ? <span className="spinner" /> : <Icon name="lock" size={18} />}
        {busy ? t.unlocking : exists ? t.unlock : t.create}
      </button>
      {exists && (
        <button
          type="button"
          className="link danger"
          onClick={() => {
            if (confirm(t.resetConfirm)) {
              wipeVault(role);
              location.reload();
            }
          }}
        >
          {t.resetDevice}
        </button>
      )}
    </form>
  );
}
