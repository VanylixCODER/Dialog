// After Bencho's huddle: four bars over whoever is talking. Here they follow the real voice, drawn
// straight to the DOM on animation frames so a call never re-renders React for it.
import { useEffect, useRef } from "react";
import { level } from "../call/engine";

export function Wave({ login, muted }: { login: string; muted?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let id = 0, v = 0, n = 0;
    const tick = () => { id = requestAnimationFrame(tick); if (n++ % 2 || !ref.current) return; const l = muted ? 0 : level(login); v += (l - v) * (l > v ? 0.6 : 0.2); ref.current.style.setProperty("--v", v.toFixed(3)); ref.current.toggleAttribute("data-talk", v > 0.12); };
    tick(); return () => cancelAnimationFrame(id);
  }, [login, muted]);
  return <span ref={ref} className="wave" aria-hidden="true"><i /><i /><i /><i /></span>;
}
