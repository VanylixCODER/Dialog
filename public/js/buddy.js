// Buddy, in the app (beta/src/views/Buddy.tsx) and on the help page (public/help.html): one module
// so that they fall the same way and find the same answers. Types: buddy.d.ts.

// ---------- answers: public/help.json (order, links) + public/locales/help/<lang>.json (text) ----------
const words = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
// "writing" finds "write", "каналы" finds "канал": the same beginning, bar a few letters at the end.
function same(a, b) {
  if (a === b) return 1;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  if (i === a.length && i > 2) return 0.8;                       // still being typed
  return i >= 4 && i >= Math.max(a.length, b.length) - 3 ? 0.6 : 0;
}
// text = { id: { q, a, k } }. → ids, best first; nothing if the words appear nowhere.
export function search(text, ask) {
  const want = [...new Set(words(ask))]; if (!want.length) return [];
  const docs = Object.entries(text).map(([id, x]) => ({ id, parts: [[words(x.q), 3], [words(x.k || ""), 3], [words(x.a), 1]], n: 0 }));
  let rare = 0;
  for (const w of want) {
    const got = docs.map((d) => Math.max(...d.parts.map(([ws, k]) => k * Math.max(0, ...ws.map((x) => same(w, x)))))), hits = got.filter(Boolean).length;
    if (!hits) continue;
    const weight = Math.log(1 + docs.length / hits); if (hits <= docs.length / 2) rare = 1;   // "how", "do", "the" say little
    docs.forEach((d, i) => { d.n += got[i] * weight; });
  }
  const top = Math.max(...docs.map((d) => d.n)); if (!top || !rare) return [];
  return docs.filter((d) => d.n >= top * 0.45).sort((a, b) => b.n - a.n).map((d) => d.id);
}

// ---------- eyes ----------
export function look(el, x, y) {
  const b = el.getBoundingClientRect(), dx = x - (b.left + b.width / 2), dy = y - (b.top + b.height * 0.24), d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 120) * el.offsetWidth * 0.019;
  for (const i of el.querySelectorAll("i")) i.style.transform = `translate(${(dx / d) * k}px, ${(dy / d) * k}px)`;
}

// ---------- his voice: a plush toy with a squeaker inside ----------
// kind: "squeeze", "release", "tap" (both) or "hit"; force 0..1. Made on the spot, a little different every time.
let fluff = null;
export function plush(c, kind, force = 0.5, vol = 1) {
  if (!fluff || fluff.sampleRate !== c.sampleRate) { fluff = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = fluff.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const out = c.createGain(), now = c.currentTime + 0.004, bend = 0.93 + Math.random() * 0.14; out.gain.value = vol; out.connect(c.destination);
  const env = (at, peak, up, len, hold = 0) => { const g = c.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(peak, at + up); if (hold) g.gain.linearRampToValueAtTime(peak * 0.7, at + hold); g.gain.exponentialRampToValueAtTime(0.0001, at + len); g.connect(out); return g; };
  const filter = (type, f, q, to) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; };
  const air = (at, type, f, q, peak, up, len) => { const n = c.createBufferSource(); n.buffer = fluff; n.connect(filter(type, f, q, env(at, peak, up, len))); n.start(at, Math.random() * 0.5, len); };
  // The squeaker: a small reed that slides from pitch to pitch and trembles, with the air that drives it.
  const reed = (at, [a, b, d], peak, len) => {
    const o = c.createOscillator(), shake = c.createOscillator(), depth = c.createGain(), f = o.frequency;
    o.type = "sawtooth"; f.setValueAtTime(a * bend, at); f.exponentialRampToValueAtTime(b * bend, at + len * 0.4); f.exponentialRampToValueAtTime(d * bend, at + len);
    shake.frequency.value = 34; depth.gain.value = b * 0.035; shake.connect(depth).connect(f);
    o.connect(filter("lowpass", 3400, 0.7, filter("bandpass", b * 1.5, 1.1, env(at, peak, 0.018, len, len * 0.62)))); air(at, "bandpass", b * 2.4, 1.4, peak * 0.4, 0.02, len);
    o.start(at); shake.start(at); o.stop(at + len); shake.stop(at + len);
  };
  if (kind === "squeeze" || kind === "tap") { air(now, "lowpass", 900, 0.5, 0.16, 0.025, 0.16); reed(now + 0.015, [760, 1240, 1120], 0.12 + force * 0.1, 0.19); }
  if (kind === "release" || kind === "tap") { const at = now + (kind === "tap" ? 0.17 : 0); air(at, "lowpass", 700, 0.5, 0.09, 0.03, 0.14); reed(at, [1080, 900, 610], 0.07 + force * 0.05, 0.15); }
  if (kind === "hit") {
    const o = c.createOscillator(); o.frequency.setValueAtTime(165 * bend, now); o.frequency.exponentialRampToValueAtTime(62, now + 0.12); o.connect(env(now, 0.12 + force * 0.38, 0.006, 0.17)); o.start(now); o.stop(now + 0.18);
    air(now, "lowpass", 480, 0.5, 0.1 + force * 0.3, 0.005, 0.12);
    if (force > 0.4) reed(now + 0.02, [900, 1420, 780], force * 0.2, 0.17);
  }
}

// ---------- throwing ----------
// el: position fixed/absolute at 0,0. room(): { w, h, floor(x, feet), top? } in the element's own px. zoom(): screen px
// per own px. The loop sleeps while Buddy stands still; wake() after anything under him changed.
export function throwable(el, { room, zoom = () => 1, still = false, onTap, onHit, onMove, onHold, onSqueeze }) {
  const s = { x: 0, y: 0, vx: 0, vy: 0, a: 0, w: 0, sq: 0, held: false }, pose = { x: 0, y: 0, a: 0, sq: 0 }, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  let held = null, raf = 0, last = 0;
  const paint = () => { el.style.transform = `translate(${s.x + pose.x}px, ${s.y + pose.y + pose.sq * el.offsetWidth / 2}px) rotate(${s.a + pose.a}deg) scale(${1 + s.sq + pose.sq}, ${1 - s.sq - pose.sq})`; onMove?.(s); };
  const land = () => { const r = room(), z = el.offsetWidth; s.x = clamp(s.x, 0, r.w - z); s.y = r.floor(s.x + z / 2, s.y + z) - z; s.vx = s.vy = s.w = s.a = s.sq = 0; };
  function step(now) {
    raf = 0; const dt = Math.min(0.03, (now - last) / 1000 || 0.016), z = el.offsetWidth, r = room(), W = r.w - z, T = r.top || 0, F = r.floor(s.x + z / 2, s.y + z) - z; last = now;
    const bump = (v) => { if (Math.abs(v) > 240) { s.sq = Math.min(0.3, Math.abs(v) / 4400); onHit?.(Math.abs(v)); } };
    if (!held) {
      s.vy += 2100 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.a += s.w * dt;
      if (s.x < 0) { bump(s.vx); s.x = 0; s.vx = Math.abs(s.vx) * 0.7; } else if (s.x > W) { bump(s.vx); s.x = W; s.vx = -Math.abs(s.vx) * 0.7; }
      if (s.y < T && s.vy < 0) { bump(s.vy); s.y = T; s.vy *= -0.5; }
      if (s.y >= F && s.vy >= 0) { bump(s.vy); s.y = F; s.vy *= Math.abs(s.vy) < 150 ? 0 : -0.5; s.vx *= 0.86; s.w = s.vx * 0.3; s.a += (Math.round(s.a / 360) * 360 - s.a) * Math.min(1, dt * 11); }
    }
    s.sq *= Math.exp(-9 * dt);
    const down = !held && s.y >= F - 0.5 && !s.vy && Math.abs(s.vx) < 6 && Math.abs(s.a - Math.round(s.a / 360) * 360) < 0.6 && s.sq < 0.004;
    if (down) { s.vx = s.w = s.a = s.sq = 0; } else raf = requestAnimationFrame(step);
    paint();
  }
  const wake = () => { if (still && !held) { land(); return paint(); } if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); } };
  const down = (e) => { if (e.button) return; el.setPointerCapture(e.pointerId); const k = zoom(); held = { dx: e.clientX / k - s.x, dy: e.clientY / k - s.y, x: e.clientX, y: e.clientY, t: performance.now(), far: 0 }; s.held = true; s.vx = s.vy = 0; if (!still) s.sq = 0.14; onSqueeze?.(true); wake(); };
  const move = (e) => {
    if (!held) return; const now = performance.now(), k = zoom(), d = Math.max(8, now - held.t) / 1000, z = el.offsetWidth, r = room();
    s.vx = s.vx * 0.6 + ((e.clientX - held.x) / k / d) * 0.4; s.vy = s.vy * 0.6 + ((e.clientY - held.y) / k / d) * 0.4;
    const was = held.far; held.far += Math.abs(e.clientX - held.x) + Math.abs(e.clientY - held.y); if (was < 8 && held.far >= 8) onHold?.(true);
    held.x = e.clientX; held.y = e.clientY; held.t = now;
    if (held.far >= 8) { s.x = clamp(e.clientX / k - held.dx, 0, r.w - z); s.y = clamp(e.clientY / k - held.dy, r.top || 0, r.h - z); s.a = clamp(s.vx / 45, -28, 28); }
  };
  const up = (e) => {
    if (!held) return; const h = held; held = null; s.held = false; onSqueeze?.(false);
    if (h.far < 8) { s.vx = s.vy = 0; if (e.type === "pointerup") onTap?.(); }
    else { if (performance.now() - h.t > 90) s.vx = s.vy = 0; s.vx = clamp(s.vx, -2400, 2400); s.vy = clamp(s.vy, -2400, 2400); s.w = s.vx * 0.35; onHold?.(false); }
    wake();
  };
  el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  return {
    // a dance step on top of where he stands
    pose(x, y, a, sq) { pose.x = x; pose.y = y; pose.a = a; pose.sq = sq; paint(); },
    wake, place(x, y) { s.x = x; s.y = y; wake(); }, hop() { if (!still) { s.vy = -720; wake(); } }, get at() { return s; },
    stop() { cancelAnimationFrame(raf); el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); },
  };
}
