// After Bencho's one-time-code: six cells over ONE real input, so paste, autofill and screen
// readers work as with any text field.
import { useEffect, useRef, useState } from "react";

export function Code({ label, onDone, busy, wrong }: { label: string; onDone: (code: string) => void; busy?: boolean; wrong?: number }) {
  const [v, setV] = useState(""), [focus, setFocus] = useState(false), input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (wrong) { setV(""); input.current?.focus(); } }, [wrong]);
  return (
    <div className="code" data-busy={busy || undefined} data-wrong={wrong && !v ? true : undefined} key={wrong}>
      <input ref={input} value={v} aria-label={label} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus disabled={busy} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        onChange={(e) => { const x = e.target.value.replace(/\D/g, "").slice(0, 6); setV(x); if (x.length === 6) onDone(x); }} />
      {Array.from({ length: 6 }, (_, i) => <span key={i} aria-hidden="true" data-at={focus && i === Math.min(v.length, 5) ? true : undefined}>{v[i] && <b key={v[i] + i}>{v[i]}</b>}</span>)}
    </div>
  );
}
