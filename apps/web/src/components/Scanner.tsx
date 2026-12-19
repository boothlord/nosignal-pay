import QrScanner from "qr-scanner";
import { useEffect, useRef, useState } from "react";
import { useT } from "../lib/i18n";
import { Icon } from "./icons";

/**
 * Camera QR scanner with a paste fallback (cameras need HTTPS or localhost,
 * and a single laptop cannot scan its own screen).
 */
export function Scanner({ onCode, placeholder }: { onCode: (text: string) => void; placeholder?: string }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const scanner = useRef<QrScanner | null>(null);
  const [on, setOn] = useState(false);
  const [text, setText] = useState("");
  const [camError, setCamError] = useState<string | null>(null);
  const last = useRef<{ code: string; at: number } | null>(null);

  useEffect(() => {
    if (!on || !video.current) return;
    const s = new QrScanner(
      video.current,
      (result) => {
        // The camera reports the same QR many times a second.
        const now = Date.now();
        if (last.current && last.current.code === result.data && now - last.current.at < 3000) return;
        last.current = { code: result.data, at: now };
        onCode(result.data);
      },
      { highlightScanRegion: true, maxScansPerSecond: 5, returnDetailedScanResult: true },
    );
    scanner.current = s;
    s.start().catch((e: unknown) => {
      setCamError(String(e));
      setOn(false);
    });
    return () => {
      s.destroy();
      scanner.current = null;
    };
  }, [on, onCode]);

  return (
    <div className="scanner">
      {on && <video ref={video} className="video" muted playsInline />}
      <button type="button" className={on ? "block" : "primary lg block"} onClick={() => (setCamError(null), setOn(!on))}>
        <Icon name={on ? "x" : "scan"} />
        {on ? t.stopCamera : t.scanQr}
      </button>
      {camError && <p className="status err">{camError}</p>}
      <form
        className="paste"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onCode(text.trim());
          setText("");
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder ?? t.pasteCode} aria-label={t.pasteCode} />
        <button type="submit">
          <Icon name="paste" size={18} />
          {t.check}
        </button>
      </form>
    </div>
  );
}
