import {
  closeStart,
  ensureDemoToken,
  fund,
  explorerAccount,
  explorerTx,
  mintDemo,
  openTab,
  tokenBalance,
  topUp,
} from "@nosignal/chain";
import { encodeVoucher, parseAmount, signVoucher } from "@nosignal/offline-commit";
import { Keypair } from "@stellar/stellar-sdk";
import { useEffect, useMemo, useState } from "react";
import { Scanner } from "../components/Scanner";
import { Icon } from "../components/icons";
import { Card, CopyButton, Modal, Money, QR, Status, dollars, short, useAction } from "../components/ui";
import { cardCode, parseCode, tabCode } from "../lib/codes";
import { useT } from "../lib/i18n";
import { buyerRemaining, type BuyerData, type BuyerTab, type Payment } from "../lib/model";
import { channelWasmHash, chain } from "../lib/net";
import { useVaultData } from "../lib/useVault";
import type { VaultSession } from "../lib/vault";

export function BuyerScreen({ session, online }: { session: VaultSession<BuyerData>; online: boolean }) {
  const t = useT();
  const [data, update] = useVaultData(session);
  const keypair = useMemo(() => (data.secret ? Keypair.fromSecret(data.secret) : null), [data.secret]);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [paying, setPaying] = useState<BuyerTab | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const action = useAction();

  const refresh = async () => {
    if (!keypair || !online) return;
    const sac = await ensureDemoToken(chain);
    setBalance(await tokenBalance(chain, sac, keypair.publicKey(), keypair.publicKey()).catch(() => 0n));
    // A closing tab ends once the vendor closes it or the refund lands: its balance drops to 0.
    for (const tab of session.data.tabs) {
      if (!tab.closingTx || tab.closed) continue;
      const left = await tokenBalance(chain, sac, tab.tab, keypair.publicKey()).catch(() => null);
      if (left === 0n) patchTab(tab.tab, (x) => ({ ...x, closed: true }));
    }
  };
  useEffect(() => {
    void refresh().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keypair, online]);

  const createAccount = () =>
    action.run(t.creating, async () => {
      const kp = Keypair.random();
      update((d) => ({ ...d, secret: kp.secret() })); // save first, so the key is never lost
      await fund(chain, kp.publicKey());
      await mintDemo(chain, kp, "100");
      const sac = await ensureDemoToken(chain);
      setBalance(await tokenBalance(chain, sac, kp.publicKey(), kp.publicKey()));
    });

  const mint = () =>
    action.run(t.getTestDollars + "…", async () => {
      await mintDemo(chain, keypair!, "100");
      await refresh();
    });

  /** Deploy a tab. With `forOther`, the commitment key goes on a spending card instead of this device. */
  const open = (vendor: string, label: string, depositText: string, forOther: boolean) =>
    action.run(t.opening, async () => {
      if (!keypair) throw new Error(t.noAccount);
      const deposit = parseAmount(depositText);
      if (deposit <= 0n) throw new Error(t.deposit);
      const sac = await ensureDemoToken(chain);
      const have = await tokenBalance(chain, sac, keypair.publicKey(), keypair.publicKey());
      if (have < deposit) throw new Error(`${t.balance}: $${dollars(have)}`);
      const wasmHash = await channelWasmHash(keypair);
      const commitment = Keypair.random();
      const { tab, hash } = await openTab(chain, {
        buyer: keypair,
        vendor,
        token: sac,
        commitmentPublicKey: commitment.rawPublicKey(),
        deposit,
        wasmHash,
      });
      if (forOther) {
        update((d) => ({ ...d, issuedCards: [{ tab, vendor, label, deposit, openedTx: hash, openedAt: Date.now() }, ...d.issuedCards] }));
        setCard(cardCode({ tab, secret: commitment.secret(), vendor, deposit, label, fundedBy: keypair.publicKey() }));
      } else {
        const entry: BuyerTab = {
          tab,
          vendor,
          label: label || short(vendor),
          token: sac,
          deposit,
          commitmentSecret: commitment.secret(),
          highest: 0n,
          payments: [],
          openedTx: hash,
          openedAt: Date.now(),
        };
        update((d) => ({ ...d, tabs: [entry, ...d.tabs] }));
      }
      await refresh();
    });

  const importCard = (text: string) =>
    action.run(t.importCard, async () => {
      const code = parseCode(text);
      if (code.kind !== "card") throw new Error(t.r_bad_format);
      if (data.tabs.some((x) => x.tab === code.tab)) return;
      const entry: BuyerTab = {
        tab: code.tab,
        vendor: code.vendor,
        label: code.label || short(code.vendor),
        token: "",
        deposit: code.deposit,
        commitmentSecret: code.secret,
        highest: 0n,
        payments: [],
        openedTx: "",
        openedAt: Date.now(),
        fundedBy: code.fundedBy,
      };
      update((d) => ({ ...d, tabs: [entry, ...d.tabs] }));
    });

  const patchTab = (tab: string, fn: (x: BuyerTab) => BuyerTab) =>
    update((d) => ({ ...d, tabs: d.tabs.map((x) => (x.tab === tab ? fn(x) : x)) }));

  const openTabs = data.tabs.filter((x) => !x.closed);
  const closedTabs = data.tabs.filter((x) => x.closed);
  const inTabs = openTabs.reduce((sum, x) => sum + buyerRemaining(x), 0n);
  const renderTab = (tab: BuyerTab) => (
    <TabRow
      key={tab.tab}
      tab={tab}
      online={online}
      busy={!!action.busy}
      onPay={() => setPaying(tab)}
      onShare={() => setSharing(tab.tab)}
      onTopUp={(amount) =>
        action.run(t.topUp + "…", async () => {
          const value = parseAmount(amount);
          await topUp(chain, keypair!, tab.tab, value);
          patchTab(tab.tab, (x) => ({ ...x, deposit: x.deposit + value }));
          await refresh();
        })
      }
      onClose={() =>
        confirm(t.closeTabHint) &&
        action.run(t.closeTab + "…", async () => {
          const hash = await closeStart(chain, keypair!, tab.tab);
          patchTab(tab.tab, (x) => ({ ...x, closingTx: hash }));
        })
      }
    />
  );

  return (
    <>
      {!online && (
        <p className="banner">
          <Icon name="wifiOff" />
          {t.buyerOffline}
        </p>
      )}

      <section className="card summary">
        {keypair ? (
          <>
            <div className="kv">
              <div className="figure">
                <span className="muted small">{t.balance}</span>
                {balance === null ? <span className="muted">{online ? t.checking : t.needOnline}</span> : <Money value={balance} big />}
              </div>
              {online && (
                <button className="quiet icon-only" aria-label={t.refresh} title={t.refresh} disabled={!!action.busy} onClick={() => action.run(t.refresh, refresh)}>
                  <Icon name="refresh" size={20} />
                </button>
              )}
            </div>
            <div className="sub-figures">
              <div>
                <span className="muted small">{t.openTabs}</span>
                <Money value={inTabs} />
              </div>
              <div>
                <span className="muted small">{t.account}</span>
                <a href={explorerAccount(keypair.publicKey())} target="_blank" rel="noreferrer" className="mono">
                  {short(keypair.publicKey())}
                </a>
              </div>
            </div>
            <button className="small" style={{ alignSelf: "flex-start" }} disabled={!online || !!action.busy} onClick={mint}>
              {t.getTestDollars}
            </button>
          </>
        ) : (
          <>
            <h2>{t.account}</h2>
            <p className="muted">{t.noAccount}</p>
            <button className="primary lg" disabled={!online || !!action.busy} onClick={createAccount}>
              {t.createAccount}
            </button>
            {!online && <p className="muted small">{t.needOnline}</p>}
          </>
        )}
        <Status busy={action.busy} error={action.error} />
      </section>

      <Card title={t.myTabs}>
        {openTabs.length === 0 && <p className="muted">{t.noTabs}</p>}
        <ul className="rows">{openTabs.map(renderTab)}</ul>
        {closedTabs.length > 0 && (
          <details>
            <summary>
              <Icon name="chevron" size={16} />
              {t.closedTabs} ({closedTabs.length})
            </summary>
            <ul className="rows">{closedTabs.map(renderTab)}</ul>
          </details>
        )}
      </Card>

      {keypair && <OpenTabForm online={online} busy={!!action.busy} submitLabel={t.openTab} primary={openTabs.length === 0} onSubmit={(v, l, d) => open(v, l, d, false)} />}

      <Card title={t.aid}>
        <p className="muted small">{t.aidHint}</p>
        {keypair && (
          <details>
            <summary>
              <Icon name="chevron" size={16} />
              {t.issueCard}
            </summary>
            <OpenTabForm online={online} busy={!!action.busy} submitLabel={t.issueCard} labelText={t.cardFor} onSubmit={(v, l, d) => open(v, l, d, true)} bare />
          </details>
        )}
        <details>
          <summary>
            <Icon name="chevron" size={16} />
            {t.importCard}
          </summary>
          <div className="form">
            <p className="muted small">{t.importCardHint}</p>
            <Scanner onCode={importCard} />
          </div>
        </details>
        {data.issuedCards.length > 0 && (
          <>
            <h3>{t.issuedCards}</h3>
            <ul className="ledger">
              {data.issuedCards.map((c) => (
                <li key={c.tab}>
                  <span className="mark neutral" aria-hidden>
                    <Icon name="gift" size={16} />
                  </span>
                  <a className="what" href={explorerTx(c.openedTx)} target="_blank" rel="noreferrer">
                    <span>{c.label || short(c.vendor)}</span>
                    <span className="sub">{new Date(c.openedAt).toLocaleDateString()} · {t.viewOnExplorer}</span>
                  </a>
                  <Money value={c.deposit} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {paying && (
        <PayModal
          tab={data.tabs.find((x) => x.tab === paying.tab)!}
          onSigned={(p) => patchTab(paying.tab, (x) => ({ ...x, highest: p.total, payments: [p, ...x.payments] }))}
          onCancelLast={() =>
            patchTab(paying.tab, (x) => {
              const [last, ...rest] = x.payments;
              if (!last || last.cancelled) return x;
              return { ...x, highest: x.highest - last.amount, payments: [{ ...last, cancelled: true }, ...rest] };
            })
          }
          onClose={() => setPaying(null)}
        />
      )}
      {sharing && (
        <Modal onClose={() => setSharing(null)}>
          <h2>{t.shareTab}</h2>
          <p className="muted small">{t.shareTabHint}</p>
          <QR text={tabCode(sharing)} />
          <CopyButton text={tabCode(sharing)} />
        </Modal>
      )}
      {card && (
        <Modal onClose={() => setCard(null)}>
          <h2>{t.cardReady}</h2>
          <p className="muted small">{t.cardReadyHint}</p>
          <QR text={card} size={320} />
          <CopyButton text={card} />
          <button className="primary lg" onClick={() => setCard(null)}>
            {t.done}
          </button>
        </Modal>
      )}
    </>
  );
}

function TabRow({
  tab,
  online,
  busy,
  onPay,
  onShare,
  onTopUp,
  onClose,
}: {
  tab: BuyerTab;
  online: boolean;
  busy: boolean;
  onPay: () => void;
  onShare: () => void;
  onTopUp: (amount: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const left = tab.closed ? 0n : buyerRemaining(tab);
  const pct = tab.deposit > 0n ? Number((tab.highest * 1000n) / tab.deposit) / 10 : 0;
  const owned = !tab.fundedBy;
  return (
    <li className={tab.closed ? "done" : undefined}>
      <div className="tab-head">
        <div className="tab-title">
          <strong>{tab.label}</strong>
          <span className="sub">
            {tab.fundedBy ? `${t.fundedBy} ${short(tab.fundedBy)}` : `${t.spent} $${dollars(tab.highest)} / $${dollars(tab.deposit)}`}
          </span>
        </div>
        <div className="tab-amount">
          <Money value={left} />
          {tab.closed ? (
            <span className="tag">{t.closed}</span>
          ) : tab.closingTx ? (
            <span className="tag warn">{t.closing}</span>
          ) : (
            <span className="sub">{t.left}</span>
          )}
        </div>
      </div>
      <div className="meter" aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </div>
      {!tab.closed && (
        <div className="tab-actions">
          <button className="primary" onClick={onPay} disabled={left === 0n || !!tab.closingTx}>
            <Icon name="qr" size={18} />
            {t.pay}
          </button>
          <button className="icon-only" onClick={onShare} aria-label={t.shareTab} title={t.shareTab}>
            <Icon name="share" size={18} />
          </button>
        </div>
      )}
      <details>
        <summary>
          <Icon name="chevron" size={16} />
          {t.history} {tab.payments.length > 0 && <span className="faint">({tab.payments.length})</span>}
        </summary>
        {tab.payments.length === 0 && <p className="muted small">{t.noHistory}</p>}
        <ul className="ledger">
          {tab.payments.map((p) => (
            <li key={p.at} className={p.cancelled ? "cancelled" : undefined}>
              <span className="mark neutral" aria-hidden>
                <Icon name="qr" size={16} />
              </span>
              <span className="what">
                <span>{p.note || t.pay}</span>
                <span className="sub">{new Date(p.at).toLocaleString()}</span>
              </span>
              <Money value={p.amount} sign="-" />
            </li>
          ))}
        </ul>
        {owned && !tab.closingTx && !tab.closed && (
          <div className="tab-more">
            <button
              className="quiet small"
              disabled={!online || busy}
              onClick={() => {
                const amount = prompt(t.topUp, "10");
                if (amount) onTopUp(amount);
              }}
            >
              <Icon name="plus" size={16} />
              {t.topUp}
            </button>
            <button className="quiet small danger" disabled={!online || busy} onClick={onClose}>
              <Icon name="close" size={16} />
              {t.closeTab}
            </button>
          </div>
        )}
        {tab.openedTx && (
          <a href={explorerTx(tab.openedTx)} target="_blank" rel="noreferrer" className="small">
            {t.viewOnExplorer} <Icon name="external" size={12} />
          </a>
        )}
      </details>
    </li>
  );
}

function OpenTabForm({
  online,
  busy,
  submitLabel,
  labelText,
  onSubmit,
  bare,
  primary = true,
}: {
  online: boolean;
  busy: boolean;
  submitLabel: string;
  labelText?: string;
  onSubmit: (vendor: string, label: string, deposit: string) => void;
  bare?: boolean;
  /** Only the first tab is the screen's main action; once tabs exist, Pay is. */
  primary?: boolean;
}) {
  const t = useT();
  const [vendor, setVendor] = useState("");
  const [label, setLabel] = useState("");
  const [deposit, setDeposit] = useState("20");
  const [scan, setScan] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyCode = (text: string) => {
    try {
      const code = parseCode(text);
      if (code.kind !== "vendor") throw new Error();
      setVendor(code.address);
      if (code.name && !label) setLabel(code.name);
      setScan(false);
      setError(null);
    } catch {
      setError(t.r_bad_format);
    }
  };

  const form = (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(vendor, label, deposit);
      }}
    >
      <label>
        {t.vendorCode}
        <div className="row nowrap">
          <input value={vendor} onChange={(e) => (setVendor(e.target.value.trim()), setError(null))} placeholder="G… / nsp1-vendor:…" onBlur={() => vendor.includes(":") && applyCode(vendor)} />
          <button type="button" className="icon-only" onClick={() => setScan(!scan)} aria-label={t.scan} title={t.scan}>
            <Icon name="scan" />
          </button>
        </div>
      </label>
      {scan && <Scanner onCode={applyCode} />}
      <p className="faint small">{t.vendorCodeHint}</p>
      <label>
        {labelText ?? t.label}
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t.labelPlaceholder} maxLength={40} />
      </label>
      <label>
        {t.deposit}
        <div className="amount-input">
          <span>$</span>
          <input value={deposit} onChange={(e) => setDeposit(e.target.value)} inputMode="decimal" />
        </div>
      </label>
      <div className="chips">
        {["5", "10", "20", "50"].map((v) => (
          <button type="button" key={v} onClick={() => setDeposit(v)}>
            ${v}
          </button>
        ))}
      </div>
      {error && <p className="status err">{error}</p>}
      <button type="submit" className={primary ? "primary lg" : "lg"} disabled={!online || busy || !/^G[A-Z2-7]{55}$/.test(vendor)}>
        {submitLabel}
      </button>
      {!online && <p className="faint small">{t.needOnline}</p>}
    </form>
  );
  return bare ? form : <Card title={t.openTab}>{form}</Card>;
}

function PayModal({
  tab,
  onSigned,
  onCancelLast,
  onClose,
}: {
  tab: BuyerTab;
  onSigned: (p: Payment) => void;
  onCancelLast: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [shown, setShown] = useState<Payment | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sign = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let price: bigint;
    try {
      price = parseAmount(amount);
    } catch {
      return setError(t.amount);
    }
    if (price <= 0n) return setError(t.amount);
    const total = tab.highest + price;
    if (total > tab.deposit) return setError(t.payNotEnough);
    // Signing needs no network: this is the whole point.
    const voucher = signVoucher({
      channel: tab.tab,
      amount: total,
      signer: Keypair.fromSecret(tab.commitmentSecret),
      networkPassphrase: chain.networkPassphrase,
      note: note.trim() || undefined,
    });
    const p: Payment = { at: Date.now(), amount: price, total, note: note.trim() || undefined, code: encodeVoucher(voucher) };
    onSigned(p);
    setShown(p);
  };

  return (
    <Modal onClose={onClose}>
      {shown ? (
        <>
          <h2>{t.showToVendor}</h2>
          <div className="slip pay-slip">
            <div className="slip-head">
              <span>{tab.label}</span>
              <span>{new Date(shown.at).toLocaleTimeString()}</span>
            </div>
            <Money value={shown.amount} big />
            {shown.note && <p className="muted">{shown.note}</p>}
            <QR text={shown.code} size={280} />
            <span className="signed">{t.signedOffline}</span>
            <span className="muted small">
              {t.paymentTotal}: ${dollars(shown.total)}
            </span>
          </div>
          <div className="row" style={{ justifyContent: "center" }}>
            <CopyButton text={shown.code} />
          </div>
          <button className="primary lg" onClick={onClose}>
            {t.done}
          </button>
          <button
            className="link danger"
            title={t.cancelHint}
            onClick={() => {
              if (confirm(t.cancelHint)) {
                onCancelLast();
                onClose();
              }
            }}
          >
            {t.cancelPayment}
          </button>
        </>
      ) : (
        <form className="form" onSubmit={sign}>
          <h2>
            {t.pay} · {tab.label}
          </h2>
          <p className="muted small">
            <Money value={buyerRemaining(tab)} /> {t.left}
          </p>
          <label>
            {t.amount}
            <div className="amount-input">
              <span>$</span>
              <input autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" aria-label={t.amount} />
            </div>
          </label>
          <div className="chips">
            {["1", "2.50", "5", "10"].map((v) => (
              <button type="button" key={v} onClick={() => setAmount(v)}>
                ${v}
              </button>
            ))}
          </div>
          <label>
            {t.note}
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={64} placeholder={t.notePlaceholder} />
          </label>
          {error && <p className="status err">{error}</p>}
          <button type="submit" className="primary lg">
            <Icon name="qr" />
            {t.showQr}
          </button>
          <span className="signed" style={{ alignSelf: "center" }}>{t.signedOffline}</span>
        </form>
      )}
    </Modal>
  );
}
