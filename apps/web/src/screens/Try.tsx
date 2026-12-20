// One-screen trial: a buyer and a vendor side by side, with throwaway testnet
// accounts. The offline part uses the same functions as the real screens
// (signVoucher, acceptVoucher); "no signal" is simulated, and a counter shows
// every network request the page makes while it is on.
import {
  demoAsset,
  ensureDemoToken,
  ensureTrustline,
  fund,
  explorerContract,
  explorerTx,
  mintDemo,
  openTab,
  settle,
  tokenBalance,
} from "@nosignal/chain";
import {
  DEFAULT_MIN_REFUND_WAITING_PERIOD,
  acceptVoucher,
  decodeVoucher,
  encodeVoucher,
  fetchTabSnapshot,
  parseAmount,
  signVoucher,
  type RejectReason,
  type TabSnapshot,
} from "@nosignal/offline-commit";
import { Keypair } from "@stellar/stellar-sdk";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/icons";
import { Money, QR, Status, dollars, useAction } from "../components/ui";
import { useT, type StringKey } from "../lib/i18n";
import { channelWasmHash, chain } from "../lib/net";

const KEY = "nsp-try-v1";
const DEPOSIT = parseAmount("20");
const ITEMS = [
  { price: "4.50", note: "2 tacos" },
  { price: "2.75", note: "lemonade" },
  { price: "1.00", note: "water" },
];

interface Scan {
  at: number;
  ok: boolean;
  paid?: bigint;
  note?: string;
  reason?: RejectReason;
  /** Which attempt this was, for the log. */
  kind: "pay" | "replay" | "edited" | "overspend";
}

interface TryData {
  buyerSecret: string;
  vendorSecret: string;
  commitSecret: string;
  funded?: boolean;
  minted?: boolean;
  tab?: string;
  openTx?: string;
  snapshot?: TabSnapshot;
  /** Buyer side: highest total signed, and the codes the vendor accepted. */
  buyerHighest: bigint;
  accepted: string[];
  /** Code on the buyer's screen that the vendor has not scanned yet. */
  pending?: { code: string; price: bigint; note: string };
  /** Vendor side. */
  vendorHighest: bigint;
  vendorSig: string | null;
  scans: Scan[];
  settlements: { at: number; amount: bigint; tx: string }[];
  vendorBalance?: bigint;
}

const fresh = (): TryData => ({
  buyerSecret: Keypair.random().secret(),
  vendorSecret: Keypair.random().secret(),
  commitSecret: Keypair.random().secret(),
  buyerHighest: 0n,
  accepted: [],
  vendorHighest: 0n,
  vendorSig: null,
  scans: [],
  settlements: [],
});

// Amounts are bigint; strings ending in "n" carry them through JSON.
const save = (d: TryData | null) =>
  d ? localStorage.setItem(KEY, JSON.stringify(d, (_k, v) => (typeof v === "bigint" ? `${v}n` : v))) : localStorage.removeItem(KEY);
const load = (): TryData | null => {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw, (_k, v) => (typeof v === "string" && /^-?\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v)) as TryData) : null;
  } catch {
    return null;
  }
};

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));

/** Counts every request the page starts (fetch, XHR, images, scripts) while `on` is true. */
function useRequestCounter(on: boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    setCount(0);
    if (!on || typeof PerformanceObserver === "undefined") return;
    const since = performance.now();
    const obs = new PerformanceObserver((list) => {
      const n = list.getEntries().filter((e) => e.startTime >= since).length;
      if (n) setCount((c) => c + n);
    });
    obs.observe({ type: "resource", buffered: false });
    return () => obs.disconnect();
  }, [on]);
  return count;
}

export function TryScreen({ online }: { online: boolean }) {
  const t = useT();
  const [data, setData] = useState<TryData | null>(load);
  const [noSignal, setNoSignal] = useState(false);
  const [last, setLast] = useState<Scan | null>(null);
  const action = useAction();
  const requests = useRequestCounter(noSignal);
  const ref = useRef(data);
  ref.current = data;

  const update = (fn: (d: TryData) => TryData) => {
    const next = fn(ref.current!);
    ref.current = next;
    save(next);
    setData(next);
  };

  const ready = !!data?.snapshot;
  const connected = online && !noSignal;
  const unsettled = data?.snapshot && data.vendorHighest > data.snapshot.withdrawn ? data.vendorHighest - data.snapshot.withdrawn : 0n;

  /** Resumable: each finished step is saved, so a retry picks up where it stopped. */
  const setup = () =>
    action.run(t.trySetup1, async () => {
      if (!ref.current) update(() => fresh());
      const d = () => ref.current!;
      const b = Keypair.fromSecret(d().buyerSecret);
      const v = Keypair.fromSecret(d().vendorSecret);
      if (!d().funded) {
        await Promise.all([fund(chain, b.publicKey()), fund(chain, v.publicKey())]);
        update((x) => ({ ...x, funded: true }));
      }
      action.setBusy(t.trySetup2);
      if (!d().minted) {
        await ensureDemoToken(chain);
        await Promise.all([mintDemo(chain, b, "100"), ensureTrustline(chain, v, demoAsset())]);
        update((x) => ({ ...x, minted: true }));
      }
      action.setBusy(t.trySetup3);
      if (!d().tab) {
        const sac = await ensureDemoToken(chain);
        const wasmHash = await channelWasmHash(b);
        const { tab, hash } = await openTab(chain, {
          buyer: b,
          vendor: v.publicKey(),
          token: sac,
          commitmentPublicKey: Keypair.fromSecret(d().commitSecret).rawPublicKey(),
          deposit: DEPOSIT,
          wasmHash,
        });
        update((x) => ({ ...x, tab, openTx: hash }));
      }
      action.setBusy(t.trySetup4);
      const snapshot = await fetchTabSnapshot(chain.server, d().tab!, v.publicKey());
      update((x) => ({ ...x, snapshot, vendorHighest: snapshot.withdrawn }));
    });

  // Buyer: sign a new running total. Works with no network.
  const pay = (price: string, note: string) => {
    const d = ref.current!;
    const amount = parseAmount(price);
    const total = d.buyerHighest + amount;
    if (total > DEPOSIT) return action.setError(t.tryNotEnough);
    const voucher = signVoucher({
      channel: d.tab!,
      amount: total,
      signer: Keypair.fromSecret(d.commitSecret),
      networkPassphrase: d.snapshot!.networkPassphrase,
      note,
    });
    action.setError(null);
    update((x) => ({ ...x, buyerHighest: total, pending: { code: encodeVoucher(voucher), price: amount, note } }));
  };

  // Not shown to the vendor yet, so taking it back is safe.
  const cancel = () => update((x) => (x.pending ? { ...x, buyerHighest: x.buyerHighest - x.pending.price, pending: undefined } : x));

  // Vendor: check a code on this device. No network call.
  const scan = (code: string, kind: Scan["kind"]) => {
    const d = ref.current!;
    const voucher = decodeVoucher(code);
    const r = acceptVoucher(
      voucher,
      d.snapshot,
      { highest: d.vendorHighest, highestSignature: d.vendorSig ? unhex(d.vendorSig) : null },
      { vendor: Keypair.fromSecret(d.vendorSecret).publicKey(), minRefundWaitingPeriod: DEFAULT_MIN_REFUND_WAITING_PERIOD },
    );
    const s: Scan = r.ok ? { at: Date.now(), ok: true, paid: r.paid, note: voucher.note, kind } : { at: Date.now(), ok: false, reason: r.reason, kind };
    setLast(s);
    update((x) => ({
      ...x,
      ...(r.ok ? { vendorHighest: r.state.highest, vendorSig: hex(r.state.highestSignature!) } : {}),
      ...(kind === "pay" ? { pending: undefined, accepted: r.ok ? [...x.accepted, code] : x.accepted } : {}),
      scans: [s, ...x.scans].slice(0, 20),
    }));
  };

  // A dishonest buyer's attempts. Each goes through the same vendor check.
  const replay = () => scan(ref.current!.accepted[0]!, "replay");
  const edited = () => {
    const parts = ref.current!.accepted.at(-1)!.split(":");
    parts[2] = (BigInt(parts[2]!) + parseAmount("1")).toString();
    scan(parts.join(":"), "edited");
  };
  const overspend = () => {
    const d = ref.current!;
    const voucher = signVoucher({
      channel: d.tab!,
      amount: DEPOSIT + parseAmount("5"),
      signer: Keypair.fromSecret(d.commitSecret),
      networkPassphrase: d.snapshot!.networkPassphrase,
      note: "too much",
    });
    scan(encodeVoucher(voucher), "overspend");
  };

  const collect = () =>
    action.run(t.settling, async () => {
      const d = ref.current!;
      const v = Keypair.fromSecret(d.vendorSecret);
      if (!d.vendorSig || d.vendorHighest <= d.snapshot!.withdrawn) return;
      const amount = d.vendorHighest;
      const tx = await settle(chain, v, d.tab!, amount, d.vendorSig);
      const snapshot = await fetchTabSnapshot(chain.server, d.tab!, v.publicKey());
      const vendorBalance = await tokenBalance(chain, snapshot.token, v.publicKey(), v.publicKey()).catch(() => undefined);
      update((x) => ({ ...x, snapshot, vendorBalance, settlements: [{ at: Date.now(), amount, tx }, ...x.settlements] }));
    });

  // Signal back: collect what was accepted offline, like the vendor app does.
  const wasConnected = useRef(connected);
  useEffect(() => {
    const back = connected && !wasConnected.current;
    wasConnected.current = connected;
    if (back && ready && unsettled > 0n) void collect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const reset = () => {
    if (!confirm(t.tryResetConfirm)) return;
    save(null);
    ref.current = null;
    setData(null);
    setLast(null);
    setNoSignal(false);
    action.setError(null);
  };

  const reason = (r?: RejectReason) => (r ? t[`r_${r}` as StringKey] : "");
  const next = !ready
    ? t.tryNextSetup
    : !noSignal && data!.scans.length === 0
      ? t.tryNextSignal
      : noSignal && data!.accepted.length === 0
        ? t.tryNextPay
        : noSignal
          ? t.tryNextCheat
          : data!.settlements.length > 0 && unsettled === 0n
            ? t.tryNextDone
            : t.tryNextSignal;

  return (
    <div className="try">
      <section className="try-intro">
        <h1>{t.tryTitle}</h1>
        <p className="lede">{t.tryBody}</p>
      </section>

      <section className="card try-bar" aria-label={t.tryControls}>
        <label className="switch">
          <input type="checkbox" role="switch" checked={noSignal} disabled={!ready || !!action.busy} onChange={(e) => setNoSignal(e.target.checked)} />
          <span className="track" aria-hidden />
          <span>
            <strong>{t.tryNoSignal}</strong>
            <span className="muted small">{noSignal ? t.tryNoSignalOn : t.tryNoSignalOff}</span>
          </span>
        </label>
        <div className={noSignal ? "counter on" : "counter"} aria-live="polite">
          <span className="figure-n">{noSignal ? requests : "–"}</span>
          <span className="muted small">{t.tryRequests}</span>
        </div>
        <p className="next">
          <Icon name="arrow" size={16} />
          {next}
        </p>
      </section>

      {!ready ? (
        <section className="card">
          <p>{t.trySetupBody}</p>
          <ol className="setup-steps muted small">
            <li>{t.trySetup1.replace("…", "")}</li>
            <li>{t.trySetup2.replace("…", "")}</li>
            <li>{t.trySetup3.replace("…", "")}</li>
            <li>{t.trySetup4.replace("…", "")}</li>
          </ol>
          <button type="button" className="primary lg" disabled={!online || !!action.busy} onClick={() => void setup()}>
            {data?.funded ? t.tryResume : t.tryStart}
          </button>
          {!online && <p className="banner">{t.tryNeedOnline}</p>}
          <Status busy={action.busy} error={action.error} />
        </section>
      ) : (
        <>
          <div className="try-grid">
            <section className="card phone" aria-labelledby="try-buyer">
              <header>
                <h2 id="try-buyer">
                  <Icon name="wallet" />
                  {t.buyer}
                </h2>
                <span className={connected ? "net ok" : "net off"}>
                  <span className="dot" aria-hidden />
                  {connected ? t.online : t.offline}
                </span>
              </header>
              <div className="figure">
                <span className="muted small">{t.tryLeftOnTab}</span>
                <Money value={DEPOSIT - data!.buyerHighest} big />
                <span className="faint small">
                  {t.tryOf} ${dollars(DEPOSIT)} ·{" "}
                  <a href={explorerContract(data!.tab!)} target="_blank" rel="noreferrer">
                    {t.tryTabOnChain}
                  </a>
                </span>
              </div>
              {data!.pending ? (
                <div className="slip pay-slip">
                  <div className="slip-head">
                    <span>{data!.pending.note}</span>
                    <span>${dollars(data!.pending.price)}</span>
                  </div>
                  <QR text={data!.pending.code} size={200} />
                  <span className="signed">
                    <Icon name="lock" size={14} />
                    {t.trySignedHint}
                  </span>
                  <button type="button" className="link" onClick={cancel}>
                    {t.cancelPayment}
                  </button>
                </div>
              ) : (
                <div className="form">
                  <span className="muted small">{t.tryPick}</span>
                  <div className="chips">
                    {ITEMS.map((i) => (
                      <button key={i.note} type="button" onClick={() => pay(i.price, i.note)}>
                        ${i.price} {i.note}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="card phone" aria-labelledby="try-vendor">
              <header>
                <h2 id="try-vendor">
                  <Icon name="store" />
                  {t.vendor}
                </h2>
                <span className={connected ? "net ok" : "net off"}>
                  <span className="dot" aria-hidden />
                  {connected ? t.online : t.offline}
                </span>
              </header>
              <div className="figure">
                <span className="muted small">{t.toCollect}</span>
                <Money value={unsettled} big />
                {data!.vendorBalance !== undefined && (
                  <span className="faint small">
                    {t.tryVendorBalance} ${dollars(data!.vendorBalance)}
                  </span>
                )}
              </div>
              <button type="button" className="primary lg block" disabled={!data!.pending} onClick={() => scan(data!.pending!.code, "pay")}>
                <Icon name="scan" />
                {t.tryScan}
              </button>
              {last && (
                <div className={last.ok ? "slip result ok" : "slip result bad"} role="status" aria-live="polite" key={last.at}>
                  <span className="mark" aria-hidden>
                    <Icon name={last.ok ? "check" : "x"} size={30} strokeWidth={2.6} />
                  </span>
                  <div>
                    <div className="result-title">{last.ok ? t.received : t.refused}</div>
                    {last.ok ? <Money value={last.paid!} big /> : <div className="reason">{reason(last.reason)}</div>}
                    <div className="muted small">{t.tryCheckedHere}</div>
                  </div>
                </div>
              )}
              {unsettled > 0n && (
                <button type="button" disabled={!connected || !!action.busy} onClick={() => void collect()}>
                  {connected ? t.settleNow : t.tryCollectLater}
                </button>
              )}
              <Status busy={action.busy} error={action.error} />
              {data!.settlements.length > 0 && (
                <ul className="ledger">
                  {data!.settlements.map((s) => (
                    <li key={s.tx}>
                      <span className="mark" aria-hidden>
                        <Icon name="check" size={16} />
                      </span>
                      <a className="what" href={explorerTx(s.tx)} target="_blank" rel="noreferrer">
                        <span>
                          {t.collected} ${dollars(s.amount)}
                        </span>
                        <span className="sub">
                          {t.tryOpenExplorer} <Icon name="external" size={12} />
                        </span>
                      </a>
                      <span className="faint small">{new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="card" aria-labelledby="try-cheat">
            <h2 id="try-cheat">{t.tryCheatTitle}</h2>
            <p className="muted small">{t.tryCheatBody}</p>
            <div className="chips">
              <button type="button" disabled={data!.accepted.length === 0} onClick={replay}>
                {t.tryReplay}
              </button>
              <button type="button" disabled={data!.accepted.length === 0} onClick={edited}>
                {t.tryEdit}
              </button>
              <button type="button" onClick={overspend}>
                {t.tryOverspend}
              </button>
            </div>
            {data!.scans.length > 0 && (
              <ul className="ledger">
                {data!.scans.map((s) => (
                  <li key={s.at + s.kind}>
                    <span className={s.ok ? "mark" : "mark bad"} aria-hidden>
                      <Icon name={s.ok ? "check" : "x"} size={16} />
                    </span>
                    <span className="what">
                      <span>{t[`tryKind_${s.kind}` as StringKey]}</span>
                      <span className={s.ok ? "sub" : "sub bad"}>{s.ok ? `${t.received} $${dollars(s.paid!)}` : reason(s.reason)}</span>
                    </span>
                    <span className="faint small">{new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="try-foot muted small">
            <p>
              {t.tryHonest}{" "}
              <a href={explorerTx(data!.openTx!)} target="_blank" rel="noreferrer">
                {t.tryOpenTx}
              </a>
            </p>
            <button type="button" className="link" disabled={!!action.busy} onClick={reset}>
              {t.tryReset}
            </button>
          </section>
        </>
      )}
    </div>
  );
}
