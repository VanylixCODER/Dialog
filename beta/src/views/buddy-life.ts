// What Buddy does by himself: stands on messages, call tiles and buttons, rides along when they move, knocks them
// when he hits them, hops about, watches whoever is talking, dances to music. He only ever touches the looks:
// nothing he lands on is pressed.
import { look, type Thrown } from "../../../public/js/buddy.js";
import { currentCallActive } from "../call/state";
import { level } from "../call/engine";
import { ears } from "../lib/beat";
import { squeak } from "../lib/sound";
import { motionOff, zoom } from "../lib/theme";

const SOLID = ".msgs .bub, .day span, .sys, .chat-row, .tile, .call-b, .call-bar, .comp-box, .dock, .sheet", TOP = 60;
type Spot = { el: Element | null; y: number };
const solids = () => document.querySelectorAll<HTMLElement>(SOLID);
// In sight at that point: not scrolled away, not under something else. Himself he looks through.
function seen(el: Element, x: number, y: number) {
  for (const e of document.elementsFromPoint(x, y)) { if (e.closest(".buddy, .buddy-say")) continue; return el.contains(e) || (e.contains(el) && e !== document.body && e !== document.documentElement); }
  return false;
}
// The first thing under his feet; below everything, the edge of the screen. In his own px.
export function ground(x: number, feet: number): Spot {
  const z = zoom(), X = x * z, end = innerHeight / z - 6, c: { el: Element; y: number; top: number }[] = [];
  for (const el of solids()) { const r = el.getBoundingClientRect(), y = r.top / z + 3; if (r.width > 24 && X > r.left && X < r.right && y >= feet - 4 && y > TOP && y < end) c.push({ el, y, top: r.top }); }
  c.sort((a, b) => a.y - b.y); return c.find((s) => seen(s.el, X, s.top + 5)) || { el: null, y: end };
}

const nudged = new WeakMap<Element, number>();
function nudge(el: Element, x: number, y: number, turn = 0) {
  if (motionOff() || el.matches(".sheet")) return; const r = el.getBoundingClientRect(), k = Math.min(1, 260 / Math.max(r.width, r.height)); nudged.set(el, performance.now());
  el.animate({ transform: ["translate(0, 0)", `translate(${x * k}px, ${y * k}px) rotate(${turn * k}deg)`, `translate(${-x * k * 0.35}px, ${-y * k * 0.35}px) rotate(${-turn * k * 0.4}deg)`, "translate(0, 0)"] }, { duration: 460, easing: "ease-out", composite: "add" });
}
const recent = (el: Element, ms: number) => performance.now() - (nudged.get(el) || -1e9) < ms;

export function lively(el: HTMLElement, th: Thrown, busy: () => boolean) {
  const s = th.at, size = () => el.offsetWidth, ear = ears(); let stand: { el: Element; top: number; left: number } | null = null, alone = false, aim = false, next = performance.now() + 7000, typed = -1e9, moved = -1e9, raf = 0, amp = 0, step = 0, lastBeat = 0;
  const rest = () => !s.held && !s.vy && Math.abs(s.vx) < 6, mid = () => s.x + size() / 2;

  // ---------- what he stands on may move, scroll away or go ----------
  const ride = (scrolled: boolean) => {
    if (!rest()) { stand = null; return; } const z = zoom();
    if (stand?.el.isConnected && (scrolled || !recent(stand.el, 500))) {
      const r = stand.el.getBoundingClientRect(), dy = r.top / z - stand.top, dx = r.left / z - stand.left;
      if (Math.abs(dy) > 0.5 || Math.abs(dx) > 0.5) {
        const here = r.top / z + 3 > TOP && seen(stand.el, (mid() + dx) * z, r.top + 5); if (!here) { stand = null; return th.wake(); }
        s.x += dx; s.y += dy; stand.top += dy; stand.left += dx;
        if (!scrolled && dy < -20 && !motionOff()) { s.vy = -430; alone = aim = true; stand = null; }   // a new message tosses him up
        return th.wake();
      }
      return;
    }
    if (stand?.el.isConnected) return;
    const g = ground(mid(), s.y + size()); if (Math.abs(g.y - size() - s.y) > 1 || s.x + size() > innerWidth / z + 1) { stand = null; return th.wake(); }
    if (g.el) { const r = g.el.getBoundingClientRect(); stand = { el: g.el, top: r.top / z, left: r.left / z }; } else stand = null;
  };
  const scroll = () => ride(true);

  // ---------- flying or being carried through things ----------
  let swept = 0;
  const sweep = () => {
    const now = performance.now(), v = Math.hypot(s.vx, s.vy); if (v < 450 || alone || now - swept < 40) return; swept = now;
    const z = zoom(), X = mid() * z, Y = (s.y + size() * 0.5) * z, lim = (n: number, m: number) => Math.max(-m, Math.min(m, n));
    for (const b of solids()) { const r = b.getBoundingClientRect(); if (X < r.left || X > r.right || Y < r.top || Y > r.bottom || recent(b, 420) || !seen(b, X, Y)) continue; nudge(b, lim(s.vx * 0.016, 26), lim(s.vy * 0.012, 14), lim(s.vx / 380, 5)); squeak("hit", 0.12); }
  };
  const landed = (v: number) => { const g = ground(mid(), s.y + size() - 6); if (g.el && Math.abs(g.y - s.y - size()) < 12) nudge(g.el, 0, Math.min(9, v / 150), Math.max(-2, Math.min(2, s.vx / 400))); };

  // ---------- left alone, he hops to something nearby ----------
  const wander = () => {
    const z = zoom(), W = innerWidth / z, feet = s.y + size(), to: { x: number; y: number }[] = [];
    for (const b of solids()) {
      if (b === stand?.el) continue; const r = b.getBoundingClientRect(), y = r.top / z + 3, x = Math.max(r.left / z + 24, Math.min(r.right / z - 24, mid() + (Math.random() - 0.5) * 420));
      if (r.width < 50 || y < TOP + size() || y < feet - 210 || y > feet + 420 || Math.abs(x - mid()) > 380 || x < size() / 2 || x > W - size() / 2 || !seen(b, x * z, r.top + 5)) continue; to.push({ x, y });
    }
    alone = true; const g = to[Math.floor(Math.random() * to.length)]; if (!g || Math.random() < 0.25) return th.hop();
    const up = Math.max(0, feet - g.y) + 45, down = up - (feet - g.y), t = Math.sqrt((2 * up) / 2100) + Math.sqrt((2 * down) / 2100); aim = true; stand = null; s.vy = -Math.sqrt(2 * 2100 * up); s.vx = (g.x - mid()) / t; th.wake();
  };

  // ---------- dancing: a new figure every eight beats ----------
  const dance = () => {
    raf = 0; const { on, beat, loud } = ear.now, go = on && rest() && !motionOff(); amp += ((go ? 0.65 + loud * 0.5 : 0) - amp) * 0.12;
    el.toggleAttribute("data-dance", go); if (!go && amp < 0.02) { amp = 0; th.pose(0, 0, 0, 0); return; }
    const n = Math.floor(beat), f = beat - n, w = Math.sin(Math.PI * beat), hop = Math.sin(Math.PI * f), fall = Math.exp(-7 * f), figure = Math.floor(n / 8) % 4; let x = 0, y = -13 * hop, a = 9 * w;
    if (figure === 1) { x = 17 * w; y = -5 * hop; a = 15 * w; }
    else if (figure === 2) { if (n % 4 === 3) { const e = f * f * (3 - 2 * f); y = -34 * hop; a = 360 * e; } else a = 7 * w; }
    else if (figure === 3) { x = 22 * Math.sin((Math.PI * beat) / 2); y = -9 * Math.abs(Math.sin(2 * Math.PI * beat)); a = -10 * Math.cos((Math.PI * beat) / 2); }
    th.pose(x * amp, y * amp, a >= 90 || figure === 2 && n % 4 === 3 ? a : a * amp, 0.11 * fall * amp);
    if (go && n !== lastBeat) { lastBeat = n; if (stand?.el.matches(".bub, .tile")) nudge(stand.el, 0, 2.5); }
    raf = requestAnimationFrame(dance);
  };

  const tick = () => {
    if (document.hidden) return; const now = performance.now(); ride(false);
    const music = ear.now.on && !motionOff(); if (music && !raf) raf = requestAnimationFrame(dance);
    if (++step % 4 === 0 && now - moved > 1500 && currentCallActive() && !motionOff()) {
      let best: HTMLElement | null = null, top = 0.18; for (const x of document.querySelectorAll<HTMLElement>(".tile[data-login]")) { const l = level(x.dataset.login!); if (l > top) { top = l; best = x; } }
      if (best) { const r = best.getBoundingClientRect(); look(el, r.left + r.width / 2, r.top + r.height / 2); }
    }
    if (music || busy() || !rest() || motionOff() || now - typed < 4000) { next = Math.max(next, now + 3000); return; }
    if (now > next) { next = now + 5000 + Math.random() * 8000; wander(); }
  };
  const keys = () => { typed = performance.now(); }, point = () => { moved = performance.now(); };
  const i = setInterval(tick, 100); addEventListener("scroll", scroll, { capture: true, passive: true }); addEventListener("keydown", keys, true); addEventListener("pointermove", point, { passive: true });
  return {
    sweep,
    touched() { alone = aim = false; stand = null; next = performance.now() + 9000; },
    // Returns whether this landing should be heard: his own little hops are silent.
    hit(v: number) { landed(v); if (aim) { s.vx = 0; aim = false; } return !alone; },
    stop() { clearInterval(i); cancelAnimationFrame(raf); ear.stop(); removeEventListener("scroll", scroll, true); removeEventListener("keydown", keys, true); removeEventListener("pointermove", point); },
  };
}
