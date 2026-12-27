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

  // Buddy's own sound (js/buddy.js)
  async function squeak(kind, force) { if (mute || !navigator.userActivation?.hasBeenActive) return; try { const c = audio(), { plush } = await import("/js/buddy.js"); plush(c, kind, force, 0.8); } catch { /* no sound is fine */ } }

  // ── Slingshot: pull the logo back and let go. It flies over all of `world`, bounces off its edges, lands on the
  // `solid` elements and stays where it stops, ready for the next throw. While it's held, a thin outline is drawn from
  // where it was picked up. `words` swing when it passes, `targets` are hit. Scroll back to its place and it's there again.
  function sling(world, { home, src, size = 148, words = [], targets = [], solid = null, hit, label }) {
    const root = document.createElement("div"); root.className = "sling";
    root.innerHTML = '<svg aria-hidden="true"><path class="band"/><path class="aim"/><g class="dust"></g></svg><button class="sling-ball" type="button"><img alt="" draggable="false"></button>';
    const ball = $("button", root), band = $(".band", root), aim = $(".aim", root), dust = $(".dust", root); $("img", root).src = src; ball.setAttribute("aria-label", label || ""); world.append(root);
    for (let i = 0; i < 40; i++) dust.append(document.createElementNS("http://www.w3.org/2000/svg", "line"));
    let W = 0, H = 0, R = size / 2, HX = 0, HY = 0, X = 0, Y = 0, raf = 0, last = 0, geo = [], tgt = [], tops = [], bandOn = false;
    // rest: in its place. held: in the hand. fly. lie: stopped somewhere on the page.
    const s = { x: 0, y: 0, vx: 0, vy: 0, a: 0, bx: 0, by: 0, bvx: 0, bvy: 0, mode: "rest", appear: 1, quiet: 0, lay: 0, away: false, notch: 0, grab: null, specks: [] };
    const swing = words.map(() => ({ y: 0, v: 0, r: 0, w: 0, hot: 0 }));
    const box = (el, a = world.getBoundingClientRect()) => { const b = el.getBoundingClientRect(); return { l: b.left - a.left, t: b.top - a.top, r: b.right - a.left, b: b.bottom - a.top }; };
    const measure = () => {
      const a = world.getBoundingClientRect(), h = box(home, a), w0 = W; W = a.width; H = a.height; R = Math.min(size, (h.r - h.l) * 0.86, (h.b - h.t) * 1.08) / 2; HX = (h.l + h.r) / 2; HY = (h.t + h.b) / 2;
      geo = words.map((w, i) => ({ ...box(w, a), i })).filter((g) => getComputedStyle(words[g.i]).visibility !== "hidden"); tgt = targets.map((el, i) => ({ ...box(el, a), el, done: tgt[i]?.done })); tops = solid ? solid().map((el) => box(el, a)) : [];
      ball.style.width = ball.style.height = R * 2 + "px"; if (s.mode === "rest" || (s.mode === "lie" && Math.abs(w0 - W) > 1)) place(); paint();
    };
    const place = () => { s.mode = "rest"; s.x = s.bx = X = HX; s.y = s.by = Y = HY; s.vx = s.vy = s.a = 0; };
    const hull = (bx, by) => { // two circles and their outer tangents: the ball where it was, stretched to where it is
      const ra = R * 0.62, rb = R * 1.02, d = Math.hypot(bx - X, by - Y); if (d <= rb - ra + 0.5) return `M${bx - rb},${by}a${rb},${rb} 0 1,0 ${rb * 2},0a${rb},${rb} 0 1,0 ${-rb * 2},0Z`;
      const th = Math.atan2(by - Y, bx - X), ph = Math.acos(clamp((ra - rb) / d, -1, 1)), P = (cx, cy, r, t) => `${(cx + r * Math.cos(t)).toFixed(1)},${(cy + r * Math.sin(t)).toFixed(1)}`;
      return `M${P(X, Y, ra, th + ph)}L${P(bx, by, rb, th + ph)}A${rb},${rb} 0 1,0 ${P(bx, by, rb, th - ph)}L${P(X, Y, ra, th - ph)}A${ra},${ra} 0 0,0 ${P(X, Y, ra, th + ph)}Z`;
    };
    const PULL = () => Math.max(170, R * 1.9), launch = (px, py) => { const d = Math.hypot(px, py) || 1, u = clamp(d / PULL(), 0, 1.7), v = 500 + 1650 * u; return { u, vx: px / d * v, vy: py / d * v }; }, G = 1500;
    function paint() {
      const sp = Math.hypot(s.vx, s.vy), st = s.mode === "fly" ? clamp(sp / 5200, 0, 0.18) : 0, an = Math.atan2(s.vy, s.vx);
      ball.style.transform = `translate(${s.x - R}px, ${s.y - R}px) rotate(${an}rad) scale(${(1 + st) * s.appear}, ${(1 - st * 0.7) * s.appear}) rotate(${s.a - an}rad)`;
      if (bandOn) band.setAttribute("d", hull(s.bx, s.by));
      [...dust.children].forEach((c, i) => { const p = s.specks[i]; if (!p) return c.setAttribute("opacity", 0); const v = Math.hypot(p.vx, p.vy) || 1, l = clamp(v * 0.03, 2, 18), k = p.t / p.life; c.setAttribute("x1", p.x); c.setAttribute("y1", p.y); c.setAttribute("x2", p.x - p.vx / v * l); c.setAttribute("y2", p.y - p.vy / v * l); c.setAttribute("stroke-width", 2.2); c.setAttribute("opacity", 0.8 * (1 - k)); });
      words.forEach((w, i) => { const q = swing[i]; w.style.transform = q.y || q.r ? `translateY(${q.y.toFixed(2)}px) rotate(${q.r.toFixed(3)}deg)` : ""; });
    }
    // The start of the flight it would take, only while held
    const preview = () => { const px = X - s.x, py = Y - s.y; if (Math.hypot(px, py) < 14) return aim.setAttribute("d", ""); const l = launch(px, py); let d = ""; for (let i = 1; i <= 16; i++) { const t = i * 0.03; d += `${i > 1 ? "L" : "M"}${(s.x + l.vx * t).toFixed(1)},${(s.y + l.vy * t + G * t * t / 2).toFixed(1)}`; } aim.setAttribute("d", d); };
    const puff = (dx, dy, n, v) => { if (still) return; const at = Math.atan2(dy, dx); for (let i = 0; i < n; i++) { const a = at + (Math.random() - 0.5) * 1.8, q = v * (0.4 + Math.random()); s.specks.push({ x: s.x, y: s.y, vx: Math.cos(a) * q, vy: Math.sin(a) * q, t: 0, life: 0.3 + Math.random() * 0.4 }); } s.specks.splice(0, Math.max(0, s.specks.length - 40)); };
    const wall = (v) => { if (v > 130) tick(150 + Math.min(v, 1500) * 0.18, clamp(v / 9000, 0.02, 0.12), 0.07); };
    const F = (r) => r * 0.86;   // where the picture ends inside its box
    function step(dt) {
      let busy = s.mode === "held" || s.mode === "fly";
      if (s.appear < 1) { s.appear = Math.min(1, s.appear + dt * 4); busy = true; }
      if (s.mode === "held") { s.bx = s.x; s.by = s.y; s.bvx = s.bvy = 0; }
      else if (bandOn) { const k = 800, c = 18; s.bvx += (-k * (s.bx - X) - c * s.bvx) * dt; s.bvy += (-k * (s.by - Y) - c * s.bvy) * dt; s.bx += s.bvx * dt; s.by += s.bvy * dt; if (Math.abs(s.bx - X) + Math.abs(s.by - Y) + Math.abs(s.bvx) / 50 > 0.6) busy = true; else bandOn = false; }
      if (s.mode === "fly") {
        const y0 = s.y, e = F(R); let ground = false;
        s.vy += G * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.a += (s.vx / R) * dt * 0.55;
        if (s.x < e && s.vx < 0) { wall(-s.vx); s.x = e; s.vx *= -0.72; } if (s.x > W - e && s.vx > 0) { wall(s.vx); s.x = W - e; s.vx *= -0.72; } if (s.y < e && s.vy < 0) { wall(-s.vy); s.y = e; s.vy *= -0.6; }
        const land = (y) => { wall(s.vy); s.y = y; s.vy *= -0.56; s.vx *= 0.86; if (Math.abs(s.vy) < 90) s.vy = 0; ground = true; };
        if (s.y > H - e && s.vy > 0) land(H - e);
        // A thrown-down logo is too fast to stop: it goes through the page and lands on something further down.
        else if (s.vy > 0 && s.vy < 1500) for (const p of tops) if (s.x > p.l && s.x < p.r && y0 + e <= p.t + 6 && s.y + e >= p.t) { land(p.t - e); break; }
        for (const g of geo) { const nx = clamp(s.x, g.l, g.r), ny = clamp(s.y, g.t, g.b), d = Math.hypot(s.x - nx, s.y - ny); const q = swing[g.i]; if (d < R * 0.7 && !q.hot) { q.hot = 0.35; q.v += clamp(s.vy * 0.6, -700, 700); q.w += clamp(s.vx * 0.12, -170, 170); s.vx *= 0.93; tick(420 + g.i * 90, 0.05, 0.09); } }
        for (const g of tgt) { const nx = clamp(s.x, g.l, g.r), ny = clamp(s.y, g.t, g.b), dx = s.x - nx, dy = s.y - ny, d = Math.hypot(dx, dy); if (d < e) { const l = d || 1, ux = d ? dx / l : 0, uy = d ? dy / l : -1, vn = s.vx * ux + s.vy * uy; s.x = nx + ux * (e + 0.5); s.y = ny + uy * (e + 0.5); if (uy < -0.7) ground = true; if (vn < 0) { s.vx -= 1.6 * vn * ux; s.vy -= 1.6 * vn * uy; if (vn < -160 && !g.done) { g.done = true; hit && hit(g.el, Math.abs(vn)); puff(ux, uy, 16, 420); } } } }
        s.quiet = ground && Math.hypot(s.vx, s.vy) < 45 ? s.quiet + dt : ground ? s.quiet : Math.max(0, s.quiet - dt); s.life += dt;
        if (s.quiet > 0.25 || s.life > 14) { s.mode = "lie"; s.vx = s.vy = 0; }
      }
      swing.forEach((q) => { q.hot = Math.max(0, q.hot - dt); if (!q.y && !q.v && !q.r && !q.w) return; q.v += (-260 * q.y - 13 * q.v) * dt; q.y += q.v * dt; q.w += (-240 * q.r - 9 * q.w) * dt; q.r += q.w * dt; if (Math.abs(q.y) + Math.abs(q.v) / 20 + Math.abs(q.r) + Math.abs(q.w) / 20 < 0.06) q.y = q.v = q.r = q.w = 0; else busy = true; });
      const drag = Math.exp(-4 * dt); s.specks = s.specks.filter((p) => { p.t += dt; p.vx *= drag; p.vy = p.vy * drag + 160 * dt; p.x += p.vx * dt; p.y += p.vy * dt; return p.t < p.life; }); if (s.specks.length) busy = true;
      return busy;
    }
    // In the hand it follows the pointer, also while the page scrolls under it.
    const carry = () => { const a = world.getBoundingClientRect(), g = s.grab; s.x = clamp(g.cx - a.left - g.ox, 0, W); s.y = clamp(g.cy - a.top - g.oy, 0, H); const n = Math.round(Math.min(1.7, Math.hypot(s.x - X, s.y - Y) / PULL()) * 8); if (n !== s.notch) { s.notch = n; tick(500 + n * 90, 0.03, 0.025); } preview(); };
    const loop = (t) => { const d = Math.min(0.05, (t - last) / 1000 || 0.016); last = t; if (s.mode === "held") carry(); let busy = false; const n = Math.max(1, Math.ceil(d / 0.008)); for (let i = 0; i < n; i++) busy = step(d / n); paint(); raf = busy ? requestAnimationFrame(loop) : 0; };
    const wake = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } };
    function fire(px, py) {
      const l = launch(px, py); s.vx = l.vx; s.vy = l.vy; s.mode = "fly"; s.quiet = s.life = 0; tgt.forEach((g) => (g.done = false));
      tick(240 + l.u * 200, 0.12, 0.16); puff(px, py, 8 + l.u * 16, 300 + l.u * 400); wake();
    }
    ball.addEventListener("pointerdown", (e) => {
      if (e.button || s.mode === "held") return; e.preventDefault(); ball.setPointerCapture(e.pointerId); measure(); const a = world.getBoundingClientRect();
      X = s.x; Y = s.y; s.mode = "held"; s.vx = s.vy = 0; s.appear = 1; s.notch = 0; s.grab = { cx: e.clientX, cy: e.clientY, ox: e.clientX - a.left - s.x, oy: e.clientY - a.top - s.y, x0: e.clientX, y0: e.clientY, far: false }; bandOn = true; root.classList.add("held"); wake();
    });
    ball.addEventListener("pointermove", (e) => { if (s.mode !== "held") return; s.grab.cx = e.clientX; s.grab.cy = e.clientY; if (Math.hypot(e.clientX - s.grab.x0, e.clientY - s.grab.y0) > 6) s.grab.far = true; });
    const up = (e) => {
      if (s.mode !== "held") return; if (e.type === "pointerup") { s.grab.cx = e.clientX; s.grab.cy = e.clientY; } carry(); root.classList.remove("held"); aim.setAttribute("d", "");
      const px = X - s.x, py = Y - s.y; if (e.type === "pointercancel" || !s.grab.far || Math.hypot(px, py) < 14) { s.x = X; s.y = Y; bandOn = false; s.mode = Math.hypot(X - HX, Y - HY) < 2 ? "rest" : "lie"; if (!s.grab.far && e.type === "pointerup") toss(); return; } fire(px, py);
    };
    const toss = () => { if (still) { if (targets.length && hit) hit(targets[Math.floor(Math.random() * targets.length)], 300); return; } fire((-0.35 - Math.random() * 0.35) * PULL() * (s.x < W / 2 ? -1 : 1), -PULL() * 0.62); };
    ball.addEventListener("pointerup", up); ball.addEventListener("pointercancel", up); ball.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && (s.mode === "rest" || s.mode === "lie")) { e.preventDefault(); X = s.x; Y = s.y; toss(); } });
    // The visitor came back to its place (or stayed there for a while) and the logo isn't in sight: put it back. In a small arena it simply comes back after a moment.
    const seen = (r) => r.bottom > 80 && r.top < innerHeight - 40, back = setInterval(() => { if (!root.isConnected) return clearInterval(back); if (s.mode !== "lie") { s.lay = 0; s.away = false; return; } s.lay++; const here = seen(home.getBoundingClientRect()); if (!here) s.away = true; if (here && (solid ? !seen(ball.getBoundingClientRect()) && (s.away || s.lay > 12) : s.lay > 2)) { place(); s.appear = still ? 1 : 0; tick(700, 0.05, 0.06); wake(); paint(); } }, 500);
    const ro = new ResizeObserver(() => (root.isConnected ? measure() : ro.disconnect())); ro.observe(world); document.fonts?.ready.then(measure); measure();
    // What it lay on has moved: it falls.
    const drop = () => { if (s.mode === "held") return; measure(); if (s.mode === "lie" && !still) { s.mode = "fly"; s.quiet = s.life = 0; wake(); } };
    return { toss, drop, el: ball, state: s };
  }

  // ── Eyes: the three dots of the mark look at the pointer
  const eyes = [];
  function buddy(el, voice = true) {
    el.classList.add("buddy"); el.innerHTML = '<img src="/src/site/buddy.webp" alt="" width="420" height="480" loading="lazy"><i></i><i></i><i></i>'; eyes.push(el);
    el.addEventListener("click", () => { el.classList.remove("hop"); void el.offsetWidth; el.classList.add("hop"); if (voice) squeak("tap"); });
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
    el.classList.add("roll"); el.setAttribute("aria-label", text); const fresh = $$("span", el).length !== text.replace(/\D/g, "").length;   // built once; after that only changed digits move
    if (fresh) el.innerHTML = [...text].map((c) => /\d/.test(c) ? `<span aria-hidden="true">${"0123456789".split("").map((d) => `<b>${d}</b>`).join("")}</span>` : `<b aria-hidden="true">${c}</b>`).join("");
    void el.offsetWidth; let i = 0; for (const c of text) if (/\d/.test(c)) { const s = $$("span", el)[i]; s.style.transitionDelay = (fresh ? i * 70 : 0) + "ms"; i++; s.style.transform = `translateY(-${c * 10}%)`; }
  }
  const icon = (n) => (window.ICON && window.ICON[n]) || "";
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); tick(1200, 0.05, 0.05); return true; } catch { return false; } };

  // ── Every page: menu, year, the way into Dial OS
  document.addEventListener("DOMContentLoaded", () => {
    const b = $("#burger"), l = $("#navLinks"); if (b && l) { b.setAttribute("aria-expanded", "false"); b.onclick = () => b.setAttribute("aria-expanded", String(l.classList.toggle("open"))); l.addEventListener("click", () => { l.classList.remove("open"); b.setAttribute("aria-expanded", "false"); }); }
    $$("#yr").forEach((e) => (e.textContent = new Date().getFullYear())); $$("[data-ic]").forEach((e) => { e.classList.add("ic"); e.innerHTML = icon(e.dataset.ic); });
    const code = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"]; let i = 0; addEventListener("keydown", (e) => { i = e.key === code[i] ? i + 1 : e.key === code[0] ? 1 : 0; if (i === code.length) location.href = "/dialos"; });
  });
  return { $, $$, still, clamp, store, theme, setTheme, onTheme, THEMES, sfx, tick, squeak, audio, sling, buddy, compare, dock, tilt, roll, icon, copy, get mute() { return mute; }, setMute(v) { mute = v; store.set("dialog_site_mute", v ? "1" : "0"); } };
})();
