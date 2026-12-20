import { assetOfSac, closeTab, demoAsset, ensureDemoToken, ensureTrustline, fund, explorerAccount, explorerTx, settle } from "@nosignal/chain";
import {
  DEFAULT_MIN_REFUND_WAITING_PERIOD,
  VoucherFormatError,
  acceptVoucher,
  fetchTabSnapshot,
  mustSettleBy,
  settleArgs,
  type TabState,
  type Voucher,
} from "@nosignal/offline-commit";
import { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Scanner } from "../components/Scanner";
import { Icon } from "../components/icons";
import { Card, CopyButton, Modal, Money, QR, Status, short, useAction } from "../components/ui";
import { parseCode, vendorCode } from "../lib/codes";
import { useT, type StringKey } from "../lib/i18n";
import { vendorUnsettled, type ScanEvent, type VendorData, type VendorTab } from "../lib/model";
import { chain } from "../lib/net";
import { useVaultData } from "../lib/useVault";
import type { VaultSession } from "../lib/vault";

const toState = (t: VendorTab): TabState => ({
  highest: t.highest,
  highestSignature: t.highestSig ? Uint8Array.from(t.highestSig.match(/../g)!.map((h) => parseInt(h, 16))) : null,
});
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function VendorScreen({ session, online }: { session: VaultSession<VendorData>; online: boolean }) {
  const t = useT();
  const [data, update] = useVaultData(session);
  const keypair = useMemo(() => (data.secret ? Keypair.fromSecret(data.secret) : null), [data.secret]);
  const [result, setResult] = useState<ScanEvent | null>(null);
  const [showCode, setShowCode] = useState(false);
  const action = useAction();
  const policy = useMemo(
    () => ({ vendor: keypair?.publicKey() ?? "", minRefundWaitingPeriod: DEFAULT_MIN_REFUND_WAITING_PERIOD }),
    [keypair],
  );

  const createAccount = () =>
    action.run(t.creating, async () => {
      const kp = Keypair.random();
      update((d) => ({ ...d, secret: kp.secret() }));
      await fund(chain, kp.publicKey());
      await ensureDemoToken(chain);
      await ensureTrustline(chain, kp, demoAsset());
    });

  /** Online: load the tab's on-chain state and make sure we can receive its token. */
  const syncTab = useCallback(
    async (tabId: string) => {
      if (!keypair) throw new Error(t.noAccount);
      const snapshot = await fetchTabSnapshot(chain.server, tabId, keypair.publicKey());
      if (snapshot.to === keypair.publicKey()) await ensureTrustline(chain, keypair, await assetOfSac(chain, snapshot.token, keypair.publicKey()));
      return update((d) => {
        const prev = d.tabs[tabId];
        const highest = prev && prev.highest > snapshot.withdrawn ? prev.highest : snapshot.withdrawn;
        const tab: VendorTab = {
          snapshot,
          highest,
          highestSig: prev && prev.highest === highest ? prev.highestSig : null,
          receipts: prev?.receipts ?? [],
          settlements: prev?.settlements ?? [],
          closed: prev?.closed,
        };
        return { ...d, tabs: { ...d.tabs, [tabId]: tab } };
      }).tabs[tabId]!;
    },
    [keypair, update, t.noAccount],
  );

  const collect = useCallback(
    async (tabId: string, kind: "settle" | "close") => {
      const tab = session.data.tabs[tabId];
      if (!tab || !keypair) return;
      const args = settleArgs(tab.snapshot, toState(tab));
      if (!args && kind === "settle") return;
      if (!tab.highestSig) throw new Error(t.noReceipts);
      const amount = args?.amount ?? tab.highest;
      const sig = args?.sig ?? tab.highestSig;
      const tx = kind === "settle" ? await settle(chain, keypair, tabId, amount, sig) : await closeTab(chain, keypair, tabId, amount, sig);
      update((d) => ({
        ...d,
        tabs: {
          ...d.tabs,
          [tabId]: {
            ...d.tabs[tabId]!,
            closed: kind === "close" || d.tabs[tabId]!.closed,
            settlements: [{ at: Date.now(), amount, tx, kind }, ...d.tabs[tabId]!.settlements],
          },
        },
      }));
      await syncTab(tabId);
    },
    [keypair, session, syncTab, update, t.noReceipts],
  );

  // Back online: collect everything accepted offline, then refresh every tab.
  const wasOnline = useRef(online);
  useEffect(() => {
    const cameOnline = online && !wasOnline.current;
    wasOnline.current = online;
    if (!cameOnline || !keypair || !session.data.autoSettle) return;
    void action.run(t.settling, async () => {
      for (const [id, tab] of Object.entries(session.data.tabs)) {
        if (tab.closed) continue;
        if (vendorUnsettled(tab) > 0n) await collect(id, "settle");
        else await syncTab(id);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  const log = (e: ScanEvent) => {
    setResult(e);
    update((d) => ({ ...d, log: [e, ...d.log].slice(0, 200) }));
    navigator.vibrate?.(e.ok ? 80 : [60, 60, 60]);
  };

  const acceptOffline = (voucher: Voucher, tab: VendorTab | undefined) => {
    const r = acceptVoucher(voucher, tab?.snapshot, tab ? toState(tab) : { highest: 0n, highestSignature: null }, policy);
    if (!r.ok) return log({ at: Date.now(), ok: false, tab: voucher.channel, reason: r.reason });
    update((d) => {
      const cur = d.tabs[voucher.channel]!;
      return {
        ...d,
        tabs: {
          ...d.tabs,
          [voucher.channel]: {
            ...cur,
            highest: r.state.highest,
            highestSig: hex(r.state.highestSignature!),
            receipts: [{ at: Date.now(), paid: r.paid, total: r.state.highest, note: voucher.note }, ...cur.receipts],
          },
        },
      };
    });
    log({ at: Date.now(), ok: true, tab: voucher.channel, paid: r.paid, note: voucher.note });
  };

  const onCode = (text: string) => {
    let code;
    try {
      code = parseCode(text);
    } catch (e) {
      return log({ at: Date.now(), ok: false, reason: e instanceof VoucherFormatError ? "bad_format" : String(e) });
    }
    if (code.kind === "voucher") {
      const known = session.data.tabs[code.voucher.channel];
      if (known || !online) return acceptOffline(code.voucher, known);
      // First payment on a tab we have never seen, and we have signal: sync it, then decide.
      void action.run(t.syncing, async () => {
        const tab = await syncTab(code.voucher.channel);
        acceptOffline(code.voucher, tab);
      });
      return;
    }
    if (code.kind === "tab") {
      if (!online) return log({ at: Date.now(), ok: false, reason: "unknown_tab" });
      void action.run(t.syncing, async () => {
        await syncTab(code.tab);
      });
      return;
    }
    log({ at: Date.now(), ok: false, reason: "bad_format" });
  };

  const tabs = Object.entries(data.tabs).sort(([, a], [, b]) => (b.receipts[0]?.at ?? 0) - (a.receipts[0]?.at ?? 0));
  const totalUnsettled = tabs.reduce((s, [, x]) => s + (x.closed ? 0n : vendorUnsettled(x)), 0n);
  const reasonText = (r?: string) => (r && `r_${r}` in t ? t[`r_${r}` as StringKey] : (r ?? ""));

  const received = data.log.reduce((s, e) => s + (e.ok && e.paid ? e.paid : 0n), 0n);
  const okCount = data.log.filter((e) => e.ok).length;

  return (
    <>
      {!online && (
        <p className="banner">
          <Icon name="wifiOff" />
          {t.vendorOffline}
        </p>
      )}

      {!keypair ? (
        <Card title={t.account}>
          <p className="muted">{t.noAccount}</p>
          <button className="primary lg" disabled={!online || !!action.busy} onClick={createAccount}>
            {t.createAccount}
          </button>
          <Status busy={action.busy} error={action.error} />
        </Card>
      ) : (
        <>
          <section className="card summary">
            <div className="kv">
              <div className="figure">
                <span className="muted small">{t.toCollect}</span>
                <Money value={totalUnsettled} big />
              </div>
              <button className="small" onClick={() => setShowCode(true)}>
                <Icon name="qr" size={16} />
                {t.myVendorCode}
              </button>
            </div>
            <div className="sub-figures">
              <div>
                <span className="muted small">{t.receivedTotal}</span>
                <span>
                  <Money value={received} /> <span className="muted small">· {okCount} {okCount === 1 ? t.payment : t.paymentsCount}</span>
                </span>
              </div>
              <div>
                <span className="muted small">{t.businessName}</span>
                <span>{data.name || "–"}</span>
              </div>
            </div>
          </section>

          <Card title={t.scanPayment}>
            <Scanner onCode={onCode} />
            {result && (
              <div className={result.ok ? "slip result ok" : "slip result bad"} role="status" aria-live="polite" key={result.at}>
                <span className="mark" aria-hidden>
                  <Icon name={result.ok ? "check" : "x"} size={30} strokeWidth={2.6} />
                </span>
                <div>
                  <div className="result-title">{result.ok ? t.received : t.refused}</div>
                  {result.ok ? <Money value={result.paid!} big /> : <div className="reason">{reasonText(result.reason)}</div>}
                  {result.note && <div className="muted small">{result.note}</div>}
                </div>
              </div>
            )}
            <Status busy={action.busy} error={action.error} />
          </Card>

          <Card title={t.tabs}>
            {tabs.length === 0 && <p className="muted">{t.noVendorTabs}</p>}
            <ul className="rows">
              {tabs.map(([id, tab]) => (
                <VendorTabRow
                  key={id}
                  id={id}
                  tab={tab}
                  online={online}
                  busy={!!action.busy}
                  onSync={() => action.run(t.syncing, async () => void (await syncTab(id)))}
                  onSettle={() => action.run(t.settling, () => collect(id, "settle"))}
                  onClose={() => confirm(t.closeTab + "?") && action.run(t.settling, () => collect(id, "close"))}
                />
              ))}
            </ul>
            <label className="check">
              <input type="checkbox" checked={data.autoSettle} onChange={(e) => update((d) => ({ ...d, autoSettle: e.target.checked }))} />
              {t.autoSettle}
            </label>
          </Card>

          <Card title={t.receipts}>
            {data.log.length === 0 && <p className="muted">{t.noReceipts}</p>}
            <ul className="ledger">
              {data.log.slice(0, 30).map((e) => (
                <li key={e.at}>
                  <span className={e.ok ? "mark" : "mark bad"} aria-hidden>
                    <Icon name={e.ok ? "check" : "x"} size={16} />
                  </span>
                  <span className="what">
                    <span className={e.ok ? undefined : "bad"}>{e.ok ? e.note || t.received : reasonText(e.reason)}</span>
                    <span className="sub">{new Date(e.at).toLocaleTimeString()}</span>
                  </span>
                  {e.ok ? <Money value={e.paid!} sign="+" /> : <span />}
                </li>
              ))}
            </ul>
          </Card>

          <Card title={t.myVendorCode}>
            <label>
              {t.businessName}
              <input value={data.name} maxLength={40} onChange={(e) => update((d) => ({ ...d, name: e.target.value }))} />
            </label>
            <div className="kv">
              <a href={explorerAccount(keypair.publicKey())} target="_blank" rel="noreferrer" className="mono small">
                {short(keypair.publicKey())} <Icon name="external" size={12} />
              </a>
              <div className="row">
                <button className="small" onClick={() => setShowCode(true)}>
                  <Icon name="qr" size={16} />
                  QR
                </button>
                <CopyButton text={vendorCode(keypair.publicKey(), data.name)} />
              </div>
            </div>
          </Card>
        </>
      )}

      {showCode && keypair && (
        <Modal onClose={() => setShowCode(false)}>
          <h2>{data.name || t.myVendorCode}</h2>
          <p className="muted small">{t.vendorCodeHint}</p>
          <QR text={vendorCode(keypair.publicKey(), data.name)} />
          <CopyButton text={vendorCode(keypair.publicKey(), data.name)} />
        </Modal>
      )}
    </>
  );
}

function VendorTabRow({
  id,
  tab,
  online,
  busy,
  onSync,
  onSettle,
  onClose,
}: {
  id: string;
  tab: VendorTab;
  online: boolean;
  busy: boolean;
  onSync: () => void;
  onSettle: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const unsettled = vendorUnsettled(tab);
  const left = tab.snapshot.deposited - tab.highest;
  const closing = tab.snapshot.closeEffectiveAtLedger !== null;
  const pct = tab.snapshot.deposited > 0n ? Number((tab.highest * 1000n) / tab.snapshot.deposited) / 10 : 0;
  const lastNote = tab.receipts.find((r) => r.note)?.note;
  return (
    <li className={tab.closed ? "done" : undefined}>
      <div className="tab-head">
        <div className="tab-title">
          <strong className="mono">{short(tab.snapshot.from)}</strong>
          <span className="sub">
            {tab.receipts.length} {tab.receipts.length === 1 ? t.payment : t.paymentsCount}
            {lastNote ? ` · ${lastNote}` : ""}
          </span>
        </div>
        <div className="tab-amount">
          <Money value={unsettled} />
          {tab.closed ? (
            <span className="tag">{t.closed}</span>
          ) : closing ? (
            <span className="tag warn">{t.closing}</span>
          ) : (
            <span className="sub">{t.unsettled}</span>
          )}
        </div>
      </div>
      <div className="meter" aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="kv faint small">
        <span>
          <Money value={left > 0n ? left : 0n} /> {t.left}
        </span>
        <span className="mono">{short(id)}</span>
      </div>
      {unsettled > 0n && !tab.closed && (
        <p className="banner small">
          <Icon name="clock" size={16} />
          {t.settleBy} {new Date(mustSettleBy(tab.snapshot)).toLocaleString()}
        </p>
      )}
      {!tab.closed && (
        <div className="tab-actions">
          <button className="primary" disabled={!online || busy || unsettled === 0n} onClick={onSettle}>
            <Icon name="coins" size={18} />
            {t.settleNow}
          </button>
          <button className="icon-only" disabled={!online || busy} onClick={onSync} aria-label={t.sync} title={t.sync}>
            <Icon name="refresh" size={18} />
          </button>
        </div>
      )}
      {(tab.settlements.length > 0 || !tab.closed) && (
        <details>
          <summary>
            <Icon name="chevron" size={16} />
            {t.history} {tab.settlements.length > 0 && <span className="faint">({tab.settlements.length})</span>}
          </summary>
          <ul className="ledger">
            {tab.settlements.map((s) => (
              <li key={s.tx}>
                <span className="mark" aria-hidden>
                  <Icon name={s.kind === "close" ? "close" : "coins"} size={16} />
                </span>
                <a className="what" href={explorerTx(s.tx)} target="_blank" rel="noreferrer">
                  <span>{s.kind === "close" ? t.closed : t.collected}</span>
                  <span className="sub">
                    {new Date(s.at).toLocaleString()} · {t.viewOnExplorer}
                  </span>
                </a>
                <Money value={s.amount} />
              </li>
            ))}
          </ul>
          {!tab.closed && (
            <div className="tab-more">
              <button className="quiet small danger" disabled={!online || busy || !tab.highestSig} onClick={onClose}>
                <Icon name="close" size={16} />
                {t.closeTab}
              </button>
            </div>
          )}
        </details>
      )}
    </li>
  );
}
