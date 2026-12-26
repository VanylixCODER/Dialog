"use strict";
// Shows what the shell says (sendLoader in main.js): { text, sub, pct, warn, buttons, look }.
const $ = (id) => document.getElementById(id), r = document.documentElement.style;
let had = "";
loader.on((s) => {
  if (s.look) {
    const [a, b, c] = s.look.accent.match(/\d+/g).map(Number);
    r.setProperty("--bg", s.look.bg); r.setProperty("--fg", s.look.fg); r.setProperty("--accent", s.look.accent); r.setProperty("--on", 0.3 * a + 0.59 * b + 0.11 * c > 140 ? "#000" : "#fff"); document.body.classList.toggle("xp", s.look.xp);
  }
  const text = $("text"); if (text.textContent !== (s.text || "")) text.textContent = s.text || "";
  text.className = s.warn ? "warn" : s.pct === undefined && !s.buttons ? "dots" : ""; $("sub").textContent = s.sub || "";
  const bar = $("bar"); bar.hidden = s.pct === undefined; if (!bar.hidden) { bar.firstElementChild.style.width = s.pct + "%"; bar.setAttribute("aria-valuenow", Math.round(s.pct)); }
  const key = JSON.stringify(s.buttons || []); if (key === had) return; had = key;          // progress must not rebuild a button under the pointer
  $("btns").replaceChildren(...(s.buttons || []).map((b) => { const e = document.createElement("button"); e.textContent = b.label; if (b.main) e.className = "main"; e.onclick = () => loader.act(b.id); return e; }));
});
