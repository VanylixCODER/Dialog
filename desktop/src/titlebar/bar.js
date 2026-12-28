"use strict";
const $ = (id) => document.getElementById(id);
for (const id of ["min", "max", "close", "update", "down"]) $(id).onclick = () => { $(id).blur(); bar.act(id); };
bar.on((s) => {
  const b = document.body, r = document.documentElement.style;
  if (s.look) { r.setProperty("--bg", s.look.bg); r.setProperty("--fg", s.look.fg); r.setProperty("--accent", s.look.accent); }
  b.classList.toggle("xp", !!(s.look && s.look.xp)); b.classList.toggle("max", s.max); b.classList.toggle("blur", !s.focus);
  $("where").textContent = s.title === "Dialog" ? "" : s.title;
  // In 2003 the caption was the page's title, on the left.
  $("name").textContent = (s.look && s.look.xp && s.title) || "Dialog";
  const names = { min: s.text.minimize, max: s.max ? s.text.restore : s.text.maximize, close: s.text.close, update: s.text.restart };
  for (const id in names) { $(id).title = names[id]; $(id).setAttribute("aria-label", names[id]); }
  $("update").hidden = !s.update;
  const d = s.downloads; $("down").hidden = !d; if (d) { $("down").title = d.label; $("down").setAttribute("aria-label", d.label); $("count").textContent = d.n ? (d.n > 9 ? "9+" : d.n) : ""; }
});
bar.act("ready");
