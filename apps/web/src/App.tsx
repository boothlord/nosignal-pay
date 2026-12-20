import { useEffect, useState, useSyncExternalStore } from "react";
import { Lock } from "./components/Lock";
import { Icon } from "./components/icons";
import { FxContext } from "./components/ui";
import { I18nContext, LANGUAGES, useT, type Lang } from "./lib/i18n";
import { emptyBuyer, emptyVendor, type BuyerData, type VendorData } from "./lib/model";
import { CURRENCIES, useFx, useOnline, useSettings } from "./lib/settings";
import type { Role, VaultSession } from "./lib/vault";
import { BuyerScreen } from "./screens/Buyer";
import { TryScreen } from "./screens/Try";
import { VendorScreen } from "./screens/Vendor";

function useHashRole(): Role | "try" | null {
  const hash = useSyncExternalStore(
    (cb) => (window.addEventListener("hashchange", cb), () => window.removeEventListener("hashchange", cb)),
    () => location.hash,
  );
  return hash === "#/buyer" ? "buyer" : hash === "#/vendor" ? "vendor" : hash === "#/try" ? "try" : null;
}

export function App() {
  const [settings, setSettings] = useSettings();
  const online = useOnline();
  const fx = useFx(online, settings.currency);
  const role = useHashRole();
  const t = LANGUAGES[settings.lang];
  const rate = settings.currency && fx ? (fx.rates[settings.currency] ?? null) : null;
  useEffect(() => {
    document.documentElement.lang = settings.lang;
  }, [settings.lang]);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = settings.theme === "dark" || (settings.theme === "system" && media.matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#111315" : "#f6f4ee");
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [settings.theme]);

  return (
    <I18nContext.Provider value={t}>
      <FxContext.Provider value={{ currency: settings.currency, rate }}>
        <header className="top">
          <a href="#/" className="brand" aria-label="NoSignal Pay">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={28} height={28} />
            <span className="name">NoSignal Pay</span>
          </a>
          <nav className="seg">
            <a href="#/buyer" className={role === "buyer" ? "active" : ""}>
              {t.buyer}
            </a>
            <a href="#/vendor" className={role === "vendor" ? "active" : ""}>
              {t.vendor}
            </a>
            <a href="#/try" className={role === "try" ? "active" : ""}>
              {t.tryNav}
            </a>
          </nav>
          <span className={online ? "net ok" : "net off"} data-testid="network">
            <span className="dot" aria-hidden />
            {online ? t.online : t.offline}
          </span>
        </header>
        <main className={role === "try" ? "wide" : undefined}>
          {role === null ? <Landing /> : role === "try" ? <TryScreen online={online} /> : <RoleGate key={role} role={role} online={online} />}
          <details className="card">
            <summary>
              <Icon name="settings" size={18} />
              {t.settings}
            </summary>
            <div className="form">
            <label>
              {t.theme}
              <select value={settings.theme} onChange={(e) => setSettings({ theme: e.target.value as "system" | "light" | "dark" })}>
                <option value="system">{t.themeSystem}</option>
                <option value="light">{t.themeLight}</option>
                <option value="dark">{t.themeDark}</option>
              </select>
            </label>
            <label>
              {t.language}
              <select value={settings.lang} onChange={(e) => setSettings({ lang: e.target.value as Lang })}>
                <option value="en">English</option>
                <option value="id">Bahasa Indonesia</option>
              </select>
            </label>
            <label>
              {t.showIn}
              <select value={settings.currency} onChange={(e) => setSettings({ currency: e.target.value })}>
                <option value="">{t.none}</option>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            {fx && settings.currency && (
              <p className="muted small">
                {t.rateAsOf} {new Date(fx.at).toLocaleString()}
              </p>
            )}
            </div>
          </details>
          <footer className="faint small">
            Stellar testnet · test dollars only ·{" "}
            <a href="https://github.com/stellar-experimental/one-way-channel" target="_blank" rel="noreferrer">
              one-way-channel
            </a>
          </footer>
        </main>
      </FxContext.Provider>
    </I18nContext.Provider>
  );
}

function Landing() {
  const t = useT();
  return (
    <section className="landing">
      <h1>{t.heroTitle}</h1>
      <p className="lede">{t.heroBody}</p>
      <div className="roles" aria-label={t.pickRole}>
        <a href="#/buyer" className="role">
          <strong>
            <Icon name="wallet" />
            {t.buyer}
          </strong>
          <span>{t.buyerHint}</span>
        </a>
        <a href="#/vendor" className="role">
          <strong>
            <Icon name="store" />
            {t.vendor}
          </strong>
          <span>{t.vendorHint}</span>
        </a>
      </div>
      <p className="try-callout">
        {t.tryCallout} <a href="#/try">{t.tryCalloutLink}</a>
      </p>
      <section aria-labelledby="how">
        <h2 id="how" style={{ marginBottom: "0.5rem" }}>{t.howItWorks}</h2>
        <ol className="flow">
          <li>
            <span className="state"><Icon name="wifi" size={16} />{t.stateOnline}</span>
            <div><strong>{t.step1Title}</strong><p>{t.step1Body}</p></div>
          </li>
          <li>
            <span className="state off"><Icon name="wifiOff" size={16} />{t.stateNoSignal}</span>
            <div><strong>{t.step2Title}</strong><p>{t.step2Body}</p></div>
          </li>
          <li>
            <span className="state"><Icon name="wifi" size={16} />{t.stateOnline}</span>
            <div><strong>{t.step3Title}</strong><p>{t.step3Body}</p></div>
          </li>
        </ol>
      </section>
    </section>
  );
}

function RoleGate({ role, online }: { role: Role; online: boolean }) {
  const [buyer, setBuyer] = useState<VaultSession<BuyerData> | null>(null);
  const [vendor, setVendor] = useState<VaultSession<VendorData> | null>(null);
  if (role === "buyer") {
    return buyer ? <BuyerScreen session={buyer} online={online} /> : <Lock role="buyer" initial={emptyBuyer} onOpen={setBuyer} />;
  }
  return vendor ? <VendorScreen session={vendor} online={online} /> : <Lock role="vendor" initial={emptyVendor} onOpen={setVendor} />;
}
