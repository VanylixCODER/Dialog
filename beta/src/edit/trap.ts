import type { KeyboardEvent } from "react";
// Tab stays inside.
export function trap(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== "Tab") return; const box = e.currentTarget, l = [...box.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),textarea,select,[tabindex="0"]')].filter((x) => x.offsetParent), a = l[0], z = l.at(-1);
  if (e.shiftKey && (document.activeElement === a || document.activeElement === box)) { e.preventDefault(); z?.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); }
}
