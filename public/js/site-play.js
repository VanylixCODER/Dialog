// The moving parts of the public site. Several are rewritten in plain JS from Bencho blocks
// (MIT, see beta/src/bencho/NOTICE.md): slingshot, image-compare, dock, tilt, rolling-counter, eye-tracker.
// Everything works without a mouse, and stands still for people who asked for less motion.
window.Play = (function () {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

  // ── Themes: the page wears the app's own. Somebody new also gets the picked one in the app.
  const THEMES = ["matrix", "mono", "flashbang", "aero"], subs = [];
  const theme = () => document.documentElement.dataset.theme || "matrix";
  function setTheme(k) {
    if (!THEMES.includes(k)) return;
    const go = () => { document.documentElement.dataset.theme = k; subs.forEach((f) => f(k)); };
    store.set("dialog_site_theme", k);
    if (!store.get("dialog_theme") || store.get("dialog_theme_site")) { store.set("dialog_theme", k); store.set("dialog_theme_site", "1"); }
    if (document.startViewTransition && !still) document.startViewTransition(go); else go();
  }
  const onTheme = (f) => { subs.push(f); f(theme()); };

  // ── Sound: the app's own short sounds, only ever after a touch
  let ctx = null; const bufs = {};
  const audio = () => { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === "suspended") ctx.resume(); return ctx; };
  let mute = store.get("dialog_site_mute") === "1";
  async function sfx(name, vol = 0.35, rate = 1) {
    if (mute || !navigator.userActivation?.hasBeenActive) return;
    try {
      const c = audio(); bufs[name] = bufs[name] || fetch(`/src/sounds/${name}.mp3`).then((r) => r.arrayBuffer()).then((b) => c.decodeAudioData(b));
      const s = c.createBufferSource(), g = c.createGain(); s.buffer = await bufs[name]; s.playbackRate.value = rate; g.gain.value = vol; s.connect(g).connect(c.destination); s.start();
    } catch { /* no sound is fine */ }
  }
  function tick(f = 900, vol = 0.05, len = 0.035) { if (mute || !navigator.userActivation?.hasBeenActive) return; const c = audio(), o = c.createOscillator(), g = c.createGain(); o.type = "triangle"; o.frequency.setValueAtTime(f, c.currentTime); o.frequency.exponentialRampToValueAtTime(f * 0.5, c.currentTime + len); g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(1e-4, c.currentTime + len); o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + len); }

  // ── Slingshot: pull the logo out of its socket and let go. `words` swing when it passes, `targets` are hit.
  function sling(arena, { home, src, size = 148, words = [], targets = [], hit, label }) {
    const root = document.createElement("div"); root.className = "sling";
    root.innerHTML = '<svg aria-hidden="true"><path class="band"/><g class="dust"></g></svg><button class="sling-ball" type="button"><img alt="" draggable="false"></button>';
    const ball = $("button", root), band = $(".band", root), dust = $(".dust", root); $("img", root).src = src; ball.setAttribute("aria-label", label || ""); arena.append(root);
    for (let i = 0; i < 40; i++) dust.append(document.createElementNS("http://www.w3.org/2000/svg", "line"));
    let W = 0, H = 0, R = size / 2, SOCK = R * 1.22, X = 0, Y = 0, raf = 0, last = 0, geo = [], tgt = [];
    const s = { x: 0, y: 0, vx: 0, vy: 0, a: 0, bx: 0, by: 0, bvx: 0, bvy: 0, mode: "rest", appear: 1, quiet: 0, notch: 0, grab: null, specks: [] };
    const swing = words.map(() => ({ y: 0, v: 0, r: 0, w: 0, hot: 0 }));
    const box = (el) => { const a = arena.getBoundingClientRect(), b = el.getBoundingClientRect(); return { l: b.left - a.left, t: b.top - a.top, r: b.right - a.left, b: b.bottom - a.top }; };
    const measure = () => {
      const a = arena.getBoundingClientRect(), h = box(home); W = a.width; H = a.height; R = Math.min(size, (h.r - h.l) * 0.62) / 2; SOCK = R * 1.22; X = (h.l + h.r) / 2; Y = (h.t + h.b) / 2;
      ball.style.width = ball.style.height = R * 2 + "px"; if (s.mode === "rest") { s.x = s.bx = X; s.y = s.by = Y; } paint();
    };
    const hull = (bx, by) => { // the socket stretched round the ball: two circles and their outer tangents
      const rb = R + 7, d = Math.hypot(bx - X, by - Y); if (d <= Math.abs(SOCK - rb) + 0.5) return `M${X - SOCK},${Y}a${SOCK},${SOCK} 0 1,0 ${SOCK * 2},0a${SOCK},${SOCK} 0 1,0 ${-SOCK * 2},0Z`;
      const th = Math.atan2(by - Y, bx - X), ph = Math.acos(clamp((SOCK - rb) / d, -1, 1)), P = (cx, cy, r, t) => `${(cx + r * Math.cos(t)).toFixed(1)},${(cy + r * Math.sin(t)).toFixed(1)}`;
      return `M${P(X, Y, SOCK, th + ph)}L${P(bx, by, rb, th + ph)}A${rb},${rb} 0 0,0 ${P(bx, by, rb, th - ph)}L${P(X, Y, SOCK, th - ph)}A${SOCK},${SOCK} 0 1,0 ${P(X, Y, SOCK, th + ph)}Z`;
    };
    function paint() {
      const sp = Math.hypot(s.vx, s.vy), st = s.mode === "fly" ? clamp(sp / 5200, 0, 0.18) : 0, an = Math.atan2(s.vy, s.vx);
      ball.style.transform = `translate(${s.x - R}px, ${s.y - R}px) rotate(${an}rad) scale(${(1 + st) * s.appear}, ${(1 - st * 0.7) * s.appear}) rotate(${s.a - an}rad)`;
      band.setAttribute("d", hull(s.bx, s.by));
      [...dust.children].forEach((c, i) => { const p = s.specks[i]; if (!p) return c.setAttribute("opacity", 0); const v = Math.hypot(p.vx, p.vy) || 1, l = clamp(v * 0.03, 2, 18), k = p.t / p.life; c.setAttribute("x1", p.x); c.setAttribute("y1", p.y); c.setAttribute("x2", p.x - p.vx / v * l); c.setAttribute("y2", p.y - p.vy / v * l); c.setAttribute("stroke-width", 2.2); c.setAttribute("opacity", 0.8 * (1 - k)); });
      words.forEach((w, i) => { const q = swing[i]; w.style.transform = q.y || q.r ? `translateY(${q.y.toFixed(2)}px) rotate(${q.r.toFixed(3)}deg)` : ""; });
    }
    const puff = (dx, dy, n, v) => { if (still) return; const aim = Math.atan2(dy, dx); for (let i = 0; i < n; i++) { const a = aim + (Math.random() - 0.5) * 1.8, q = v * (0.4 + Math.random()); s.specks.push({ x: s.x, y: s.y, vx: Math.cos(a) * q, vy: Math.sin(a) * q, t: 0, life: 0.3 + Math.random() * 0.4 }); } s.specks.splice(0, Math.max(0, s.specks.length - 40)); };
    const wall = (v) => { if (v > 130) tick(150 + Math.min(v, 1500) * 0.18, clamp(v / 9000, 0.02, 0.12), 0.07); };
    function step(dt) {
      let busy = s.mode !== "rest";
      if (s.appear < 1) { s.appear = Math.min(1, s.appear + dt * 4); busy = true; }
      if (s.mode === "held") { s.bx = s.x; s.by = s.y; s.bvx = s.bvy = 0; }
      else { const k = 800, c = 18; s.bvx += (-k * (s.bx - X) - c * s.bvx) * dt; s.bvy += (-k * (s.by - Y) - c * s.bvy) * dt; s.bx += s.bvx * dt; s.by += s.bvy * dt; if (Math.abs(s.bx - X) + Math.abs(s.by - Y) + Math.abs(s.bvx) / 50 > 0.3) busy = true; else { s.bx = X; s.by = Y; } }
      if (s.mode === "fly") {
        s.vy += 1500 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.a += (s.vx / R) * dt * 0.55;
        if (s.x < R && s.vx < 0) { wall(-s.vx); s.x = R; s.vx *= -0.72; } if (s.x > W - R && s.vx > 0) { wall(s.vx); s.x = W - R; s.vx *= -0.72; } if (s.y < R && s.vy < 0) { wall(-s.vy); s.y = R; s.vy *= -0.6; }
        if (s.y > H - R && s.vy > 0) { wall(s.vy); s.y = H - R; s.vy *= -0.56; s.vx *= 0.86; if (Math.abs(s.vy) < 90) s.vy = 0; }
        for (const g of geo) { const nx = clamp(s.x, g.l, g.r), ny = clamp(s.y, g.t, g.b), d = Math.hypot(s.x - nx, s.y - ny); const q = swing[g.i]; if (d < R * 0.8 && !q.hot) { q.hot = 0.35; q.v += clamp(s.vy * 0.6, -700, 700); q.w += clamp(s.vx * 0.12, -170, 170); s.vx *= 0.93; tick(420 + g.i * 90, 0.05, 0.09); } }
        for (const g of tgt) { const nx = clamp(s.x, g.l, g.r), ny = clamp(s.y, g.t, g.b), dx = s.x - nx, dy = s.y - ny, d = Math.hypot(dx, dy); if (d < R * 0.82) { const l = d || 1, ux = d ? dx / l : 0, uy = d ? dy / l : -1, vn = s.vx * ux + s.vy * uy; s.x = nx + ux * R * 0.83; s.y = ny + uy * R * 0.83; if (vn < 0) { s.vx -= 1.6 * vn * ux; s.vy -= 1.6 * vn * uy; if (vn < -160 && !g.done) { g.done = true; hit && hit(g.el, Math.abs(vn)); puff(ux, uy, 16, 420); } } } }
        const slow = Math.hypot(s.vx, s.vy) < 45 && s.y > H - R - 2; s.quiet = slow ? s.quiet + dt : 0; s.life += dt;
        if (s.quiet > 0.5 || s.life > 9) { s.mode = "rest"; s.x = X; s.y = Y; s.vx = s.vy = s.a = 0; s.appear = 0; tick(700, 0.05, 0.06); }
      }
      swing.forEach((q) => { q.hot = Math.max(0, q.hot - dt); if (!q.y && !q.v && !q.r && !q.w) return; q.v += (-260 * q.y - 13 * q.v) * dt; q.y += q.v * dt; q.w += (-240 * q.r - 9 * q.w) * dt; q.r += q.w * dt; if (Math.abs(q.y) + Math.abs(q.v) / 20 + Math.abs(q.r) + Math.abs(q.w) / 20 < 0.06) q.y = q.v = q.r = q.w = 0; else busy = true; });
      const drag = Math.exp(-4 * dt); s.specks = s.specks.filter((p) => { p.t += dt; p.vx *= drag; p.vy = p.vy * drag + 160 * dt; p.x += p.vx * dt; p.y += p.vy * dt; return p.t < p.life; }); if (s.specks.length) busy = true;
      return busy;
    }
    const loop = (t) => { const d = Math.min(0.05, (t - last) / 1000 || 0.016); last = t; let busy = false; const n = Math.max(1, Math.ceil(d / 0.008)); for (let i = 0; i < n; i++) busy = step(d / n); paint(); raf = busy ? requestAnimationFrame(loop) : 0; };
    const wake = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } };
    const PULL = () => Math.max(150, R * 2.6);
    function fire(px, py) {
      const u = clamp(Math.hypot(px, py) / PULL(), 0, 1), k = 9 * (0.6 + 1.1 * u * u); s.vx = px * k; s.vy = py * k; s.mode = "fly"; s.quiet = s.life = 0;
      geo = words.map((w, i) => ({ ...box(w), i })); tgt = targets.map((el) => ({ ...box(el), el })); tick(240 + u * 260, 0.12, 0.16); puff(px, py, 8 + u * 22, 300 + u * 500); root.classList.add("thrown"); wake();
    }
    ball.addEventListener("pointerdown", (e) => { if (e.button || s.mode === "held") return; e.preventDefault(); ball.setPointerCapture(e.pointerId); s.mode = "held"; s.grab = { x: e.clientX, y: e.clientY, far: false }; s.x = X; s.y = Y; s.a = 0; s.appear = 1; wake(); });
    ball.addEventListener("pointermove", (e) => {
      if (s.mode !== "held") return; const dx = e.clientX - s.grab.x, dy = e.clientY - s.grab.y, d = Math.hypot(dx, dy) || 1, P = PULL(), u = d / P, g = u <= 0.6 ? u : 0.6 + 0.4 * Math.tanh((u - 0.6) / 0.4 * 0.7);
      if (d > 6) s.grab.far = true; s.x = X + dx / d * g * P; s.y = Y + dy / d * g * P; const n = Math.round(g * 8); if (n !== s.notch) { s.notch = n; tick(500 + n * 90, 0.03, 0.025); }
    });
    const up = () => { if (s.mode !== "held") return; const px = X - s.x, py = Y - s.y; if (!s.grab.far || Math.hypot(px, py) < 14) { s.mode = "rest"; s.x = X; s.y = Y; if (!s.grab.far) toss(); return; } fire(px, py); };
    const toss = () => { if (still) { if (targets.length && hit) hit(targets[Math.floor(Math.random() * targets.length)], 300); return; } fire((-0.35 - Math.random() * 0.35) * PULL() * (Math.random() < 0.75 ? 1 : -1), -PULL() * 0.62); };
    ball.addEventListener("pointerup", up); ball.addEventListener("pointercancel", up); ball.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && s.mode === "rest") { e.preventDefault(); toss(); } });
    new ResizeObserver(measure).observe(arena); document.fonts?.ready.then(measure); measure();
    return { toss, el: ball };
  }

  // ── Eyes: the three dots of the mark look at the pointer
  const eyes = [];
  function buddy(el) {
    el.classList.add("buddy"); el.innerHTML = '<img src="/src/site/buddy.webp" alt="" width="420" height="480" loading="lazy"><i></i><i></i><i></i>'; eyes.push(el);
    el.addEventListener("click", () => { el.classList.remove("hop"); void el.offsetWidth; el.classList.add("hop"); sfx("message", 0.25, 0.9 + Math.random() * 0.35); });
    return el;
  }
  if (!still) { let at = null, r = 0; addEventListener("pointermove", (e) => { at = e; if (!r) r = requestAnimationFrame(() => { r = 0; for (const el of eyes) { const b = el.getBoundingClientRect(); if (b.bottom < -200 || b.top > innerHeight + 200) continue; const dx = at.clientX - (b.left + b.width / 2), dy = at.clientY - (b.top + b.height * 0.24), d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 120) * b.width * 0.019; for (const i of $$("i", el)) i.style.transform = `translate(${dx / d * k}px, ${dy / d * k}px)`; } }); }, { passive: true }); }

  // ── Compare: drag the line between two layers; the line bends behind the hand and settles
  function compare(el, start = 0.5) {
    const top = $(".cmp-top", el), line = $(".cmp-line", el), knob = $(".cmp-knob", el); let x = start, e = start, v = 0, raf = 0, goal = null, prev = 0;
    const draw = () => { const w = el.clientWidth, h = el.clientHeight, b = clamp((x - e) * w * 0.5, -16, 16), a = (x * w - b).toFixed(1), c = (x * w + b).toFixed(1); top.style.clipPath = `path("M0 0L${a} 0Q${c} ${h / 2} ${a} ${h}L0 ${h}Z")`; line.setAttribute("d", `M${a} 0Q${c} ${h / 2} ${a} ${h}`); knob.style.transform = `translate(${x * w}px, ${h / 2}px)`; knob.setAttribute("aria-valuenow", Math.round(x * 100)); };
    const loop = (t) => { const dt = Math.min(0.033, (t - prev) / 1000); prev = t; if (goal !== null) { x += (goal - x) * (1 - Math.pow(0.0004, dt)); if (Math.abs(goal - x) < 5e-4) { x = goal; goal = null; } } v += ((x - e) * 620 - v * 34) * dt; e += v * dt; draw(); raf = goal !== null || Math.abs(x - e) > 6e-4 || Math.abs(v) > 0.002 ? requestAnimationFrame(loop) : 0; };
    const wake = () => { if (still) { if (goal !== null) x = goal; goal = null; e = x; draw(); return; } if (!raf) { prev = performance.now(); raf = requestAnimationFrame(loop); } };
    const at = (ev) => { const r = el.getBoundingClientRect(); return clamp((ev.clientX - r.left) / r.width, 0, 1); }; let held = false;
    el.addEventListener("pointerdown", (ev) => { held = true; el.setPointerCapture(ev.pointerId); goal = at(ev); wake(); }); el.addEventListener("pointermove", (ev) => { if (held) { goal = null; x = at(ev); wake(); } }); for (const n of ["pointerup", "pointercancel"]) el.addEventListener(n, () => (held = false));
    knob.setAttribute("role", "slider"); knob.tabIndex = 0; knob.setAttribute("aria-valuemin", 0); knob.setAttribute("aria-valuemax", 100); knob.addEventListener("keydown", (ev) => { const d = { ArrowLeft: -0.08, ArrowRight: 0.08 }[ev.key]; if (d) { ev.preventDefault(); goal = clamp((goal ?? x) + d, 0, 1); wake(); } });
    new ResizeObserver(draw).observe(el); draw();
  }

  // ── Dock: neighbours grow with the distance to the pointer
  function dock(el, { max = 1.45, reach = 150 } = {}) {
    if (still || !matchMedia("(hover: hover)").matches) return; const items = $$("[data-dock]", el);
    el.addEventListener("pointermove", (e) => items.forEach((i) => { const c = i.offsetLeft + i.offsetWidth / 2 + el.getBoundingClientRect().left, d = Math.abs(e.clientX - c), k = d < reach ? Math.cos(d / reach * Math.PI / 2) : 0; i.style.setProperty("--k", (1 + (max - 1) * k).toFixed(3)); }));
    el.addEventListener("pointerleave", () => items.forEach((i) => i.style.setProperty("--k", 1)));
  }

  // ── Tilt: leans toward the pointer
  function tilt(el, deg = 4) {
    if (still || !matchMedia("(hover: hover)").matches) return; el.style.transition = "transform .5s var(--out)";
    el.parentElement.addEventListener("pointermove", (e) => { const r = el.parentElement.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5; el.style.transform = `perspective(1600px) rotateX(${(-y * deg).toFixed(2)}deg) rotateY(${(x * deg).toFixed(2)}deg)`; });
    el.parentElement.addEventListener("pointerleave", () => (el.style.transform = ""));
  }

  // ── Rolling digits
  function roll(el, text) {
    el.classList.add("roll"); el.setAttribute("aria-label", text); const old = $$("span", el);
    if (old.length !== text.length) el.innerHTML = [...text].map((c) => /\d/.test(c) ? `<span aria-hidden="true">${"0123456789".split("").map((d) => `<b>${d}</b>`).join("")}</span>` : `<b aria-hidden="true">${c}</b>`).join("");
    void el.offsetWidth; let i = 0; for (const c of text) if (/\d/.test(c)) { const s = $$("span", el)[i]; s.style.transitionDelay = i++ * 70 + "ms"; s.style.transform = `translateY(-${c * 10}%)`; }
  }
  const icon = (n) => (window.ICON && window.ICON[n]) || "";
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); tick(1200, 0.05, 0.05); return true; } catch { return false; } };

  // ── Every page: menu, year, the way into Dial OS
  document.addEventListener("DOMContentLoaded", () => {
    const b = $("#burger"), l = $("#navLinks"); if (b && l) { b.setAttribute("aria-expanded", "false"); b.onclick = () => b.setAttribute("aria-expanded", String(l.classList.toggle("open"))); l.addEventListener("click", () => { l.classList.remove("open"); b.setAttribute("aria-expanded", "false"); }); }
    $$("#yr").forEach((e) => (e.textContent = new Date().getFullYear())); $$("[data-ic]").forEach((e) => { e.classList.add("ic"); e.innerHTML = icon(e.dataset.ic); });
    const code = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"]; let i = 0; addEventListener("keydown", (e) => { i = e.key === code[i] ? i + 1 : e.key === code[0] ? 1 : 0; if (i === code.length) location.href = "/dialos"; });
  });
  return { $, $$, still, clamp, store, theme, setTheme, onTheme, THEMES, sfx, tick, audio, sling, buddy, compare, dock, tilt, roll, icon, copy, get mute() { return mute; }, setMute(v) { mute = v; store.set("dialog_site_mute", v ? "1" : "0"); } };
})();
