// Mini golf — 9 holes, top-down 2D with a little depth (shadows, lit walls), turn-based.
//
// The host is the referee. A player aims by dragging (slingshot: pull back, let go); that only sends
// {gf:"shot", vx, vy} to the host. The host simulates the shot instantly with the SAME deterministic
// physics every client has, publishes it in the shared state, and everybody animates it locally from
// that state — so a late joiner or a lagging phone still ends up with the same final ball. When the
// animation time has passed, the host applies the result (strokes, water penalty, holed out) and passes
// the club on.
(function () {
  const G = window.DialogGames, L = G.L, esc = G.esc, A = G.A;
  const W = 800, H = 500, R = 7, CUPR = 11, MAXS = 8, SUB = 4, MAXV = 16, REST = 0.8;

  const box = (x1, y1, x2, y2) => [[x1, y1, x2, y1], [x2, y1, x2, y2], [x2, y2, x1, y2], [x1, y2, x1, y1]];
  const BOX = box(30, 30, 770, 470);
  // Each hole: walls are segments, sand slows, water costs a stroke, bumpers kick, boost pads push along `ang`.
  const COURSES = [
    { name: ["Warm-up", "Разминка"], par: 2, tee: [90, 250], cup: [700, 250], walls: [...BOX] },
    { name: ["Dog leg", "Загиб"], par: 3, tee: [90, 400], cup: [700, 100], walls: [...BOX, [300, 30, 300, 330], [500, 170, 500, 470]] },
    { name: ["Sand trap", "Песчаная ловушка"], par: 2, tee: [90, 250], cup: [700, 250], walls: [...BOX], sand: [[320, 130, 160, 240]] },
    { name: ["Water hazard", "Водная преграда"], par: 3, tee: [90, 250], cup: [700, 250], walls: [...BOX], water: [[340, 30, 120, 300]] },
    { name: ["Pinball", "Пинбол"], par: 3, tee: [90, 410], cup: [700, 90], walls: [...BOX], bumpers: [[260, 330, 22], [400, 220, 26], [540, 140, 22], [330, 110, 18], [560, 340, 18]] },
    { name: ["Zig-zag", "Зигзаг"], par: 4, tee: [90, 420], cup: [700, 420], walls: [...BOX, [200, 30, 200, 360], [400, 140, 400, 470], [600, 30, 600, 360]] },
    { name: ["Boost lane", "Ускорители"], par: 3, tee: [90, 140], cup: [90, 380], walls: [...BOX, [30, 250, 690, 250]], boost: [[240, 110, 130, 60, 0], [430, 110, 130, 60, 0], [480, 330, 130, 60, Math.PI], [260, 330, 130, 60, Math.PI]] },
    { name: ["Island", "Остров"], par: 3, tee: [90, 250], cup: [590, 250], walls: [...BOX], water: [[450, 110, 260, 115], [450, 275, 260, 115], [630, 225, 80, 50]] },
    { name: ["The finale", "Финал"], par: 5, tee: [90, 420], cup: [700, 80], walls: [...BOX, [220, 200, 220, 470], [400, 30, 400, 300], [580, 140, 580, 470]], sand: [[440, 370, 110, 80]], bumpers: [[310, 250, 18]], water: [[470, 40, 70, 70]] },
  ];

  const inRect = (x, y, r) => x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3];
  function bounceWall(b, w) {
    const x1 = w[0], y1 = w[1], dx = w[2] - x1, dy = w[3] - y1, l2 = dx * dx + dy * dy; if (!l2) return;
    const t = Math.max(0, Math.min(1, ((b.x - x1) * dx + (b.y - y1) * dy) / l2)), px = x1 + t * dx, py = y1 + t * dy;
    let nx = b.x - px, ny = b.y - py, d = Math.hypot(nx, ny); const lim = R + 3;
    if (d >= lim) return;
    if (!d) { nx = -dy; ny = dx; d = Math.hypot(nx, ny) || 1; }
    const ux = nx / d, uy = ny / d, dot = b.vx * ux + b.vy * uy;
    if (dot < 0) { b.vx -= (1 + REST) * dot * ux; b.vy -= (1 + REST) * dot * uy; }
    b.x = px + ux * lim; b.y = py + uy * lim;
  }
  function bumper(b, bp) {
    const dx = b.x - bp[0], dy = b.y - bp[1], d = Math.hypot(dx, dy), lim = bp[2] + R;
    if (d >= lim || !d) return;
    const ux = dx / d, uy = dy / d, dot = b.vx * ux + b.vy * uy;
    if (dot < 0) { b.vx -= 2 * dot * ux; b.vy -= 2 * dot * uy; }
    const sp = Math.min(MAXV, Math.max(6, Math.hypot(b.vx, b.vy) * 1.12)), a = Math.atan2(b.vy, b.vx);
    b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp;
    b.x = bp[0] + ux * lim; b.y = bp[1] + uy * lim;
  }
  // One physics tick. 0 = still rolling, 1 = came to rest, 2 = holed, 3 = in the water.
  function tick(c, b) {
    for (let s = 0; s < SUB; s++) {
      b.x += b.vx / SUB; b.y += b.vy / SUB;
      for (const w of c.walls) bounceWall(b, w);
      if (c.bumpers) for (const bp of c.bumpers) bumper(b, bp);
    }
    if (c.water) for (const r of c.water) if (inRect(b.x, b.y, r)) return 3;
    let fr = 0.982;
    if (c.sand) for (const r of c.sand) if (inRect(b.x, b.y, r)) fr = 0.93;
    if (c.boost) for (const r of c.boost) if (inRect(b.x, b.y, r)) { b.vx += Math.cos(r[4]) * 0.45; b.vy += Math.sin(r[4]) * 0.45; }
    b.vx *= fr; b.vy *= fr;
    let sp = Math.hypot(b.vx, b.vy); if (sp > MAXV) { b.vx *= MAXV / sp; b.vy *= MAXV / sp; sp = MAXV; }
    const dx = c.cup[0] - b.x, dy = c.cup[1] - b.y, d = Math.hypot(dx, dy);
    if (d < CUPR - 1 && sp < 8.5) { b.x = c.cup[0]; b.y = c.cup[1]; b.vx = b.vy = 0; return 2; }
    if (d < CUPR * 2.2 && sp < 9 && d > 0) { b.vx += (dx / d) * 0.1; b.vy += (dy / d) * 0.1; }
    if (sp < 0.06) { b.vx = b.vy = 0; return 1; }
    return 0;
  }
  function simulate(c, ball, cb) {
    const b = { x: ball.x, y: ball.y, vx: ball.vx, vy: ball.vy }; let ticks = 0, st = 0;
    while (ticks < 1800) { st = tick(c, b); ticks++; if (cb) cb(b); if (st) break; }
    return { x: b.x, y: b.y, sunk: st === 2, water: st === 3, ticks };
  }
  G.golfSim = simulate; G.golfCourses = COURSES;

  const Golf = (function () {
    let root, cv, cx, raf = 0, ro = null, view = { w: 800, h: 500, s: 1, ox: 0, oy: 0, dpr: 1 };
    let aim = null, anim = null, seenShot = 0, hostTimers = [], showScore = false, lastRendered = null, paintedTurn = "";
    const S = () => A().ACT.state || {};
    const me = () => A().me();
    const course = () => COURSES[Math.min(S().hole || 0, COURSES.length - 1)];
    const col = (login) => G.PLAYER_COLORS[Math.max(0, (S().order || []).indexOf(login)) % G.PLAYER_COLORS.length];
    const curLogin = () => { const st = S(); return st.order ? st.order[st.turn % st.order.length] : null; };
    const myTurn = () => curLogin() === me() && !S().moving && !S().holeDone && S().phase === "play";

    function hostInit() {
      const ps = A().lobby();
      const order = ps.map((p) => p.login), names = {}, card = {}, strokes = {}, balls = {};
      ps.forEach((p) => { names[p.login] = p.name; card[p.login] = []; strokes[p.login] = 0; balls[p.login] = { x: COURSES[0].tee[0], y: COURSES[0].tee[1], sunk: false }; });
      return { hole: 0, order, names, card, strokes, balls, turn: 0, moving: false, shot: null, phase: "play", sid: 0, ts: Date.now() };
    }

    function mount(el) {
      root = el;
      root.innerHTML = `<div class="gm gf"><div class="gm-head" id="gfHead"></div><div class="gf-stage"><canvas id="gfCv"></canvas><div class="gf-ov" id="gfOv"></div></div><div class="gf-score" id="gfScore"></div></div>`;
      cv = root.querySelector("#gfCv"); cx = cv.getContext("2d");
      cv.addEventListener("pointerdown", down); cv.addEventListener("pointermove", move); cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", () => { aim = null; });
      ro = new ResizeObserver(() => resized()); ro.observe(cv.parentElement);
      resized(); seenShot = 0; anim = null; loop(); render(A().ACT.state);
    }
    function resized() {
      if (!cv) return;
      const f = G.fitCanvas(cv, W / H); view.w = f.w; view.h = f.h; view.dpr = f.dpr; view.s = f.w / W;
    }
    const toWorld = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / view.s, y: (e.clientY - r.top) / view.s }; };
    function ballPos(login) {
      if (anim && anim.login === login) return anim.b;
      const b = (S().balls || {})[login]; return b || null;
    }
    // --- aiming: drag anywhere, the ball goes the OTHER way (slingshot) ---
    function down(e) {
      if (!myTurn() || anim) return;
      e.preventDefault(); cv.setPointerCapture(e.pointerId);
      const p = toWorld(e); aim = { x0: p.x, y0: p.y, x: p.x, y: p.y };
    }
    function move(e) { if (aim) { const p = toWorld(e); aim.x = p.x; aim.y = p.y; } }
    function up() {
      if (!aim) return; const a = aim; aim = null;
      if (!myTurn()) return;
      const dx = a.x0 - a.x, dy = a.y0 - a.y, len = Math.hypot(dx, dy), pw = Math.min(1, len / 170);
      if (pw < 0.05) return;
      const ang = Math.atan2(dy, dx), sp = MAXV * Math.pow(pw, 0.9);
      A().send({ gf: "shot", vx: +(Math.cos(ang) * sp).toFixed(3), vy: +(Math.sin(ang) * sp).toFixed(3) });
    }

    // --- host: the referee ---
    function clearTimers() { hostTimers.forEach(clearTimeout); hostTimers = []; }
    function later(fn, ms) { hostTimers.push(setTimeout(fn, ms)); }
    function onMsg(msg) {
      if (!msg || !msg.gf || !A().isHost()) return;
      const st = JSON.parse(JSON.stringify(A().ACT.state || {}));
      if (!st.order || st.phase !== "play") return;
      if (msg.gf === "skip" && msg.from === A().ACT.host && !st.moving && !st.holeDone) { advance(st, false); return; }
      if (msg.gf !== "shot" || st.moving || st.holeDone) return;
      const login = st.order[st.turn % st.order.length];
      if (msg.from !== login || st.balls[login].sunk) return;
      let vx = +msg.vx, vy = +msg.vy; if (!isFinite(vx) || !isFinite(vy)) return;
      const sp = Math.hypot(vx, vy); if (sp < 0.2) return; if (sp > MAXV) { vx *= MAXV / sp; vy *= MAXV / sp; }
      const c = COURSES[st.hole], b = st.balls[login], res = simulate(c, { x: b.x, y: b.y, vx, vy });
      st.moving = true; st.sid = (st.sid || 0) + 1; st.shot = { id: st.sid, login, x: b.x, y: b.y, vx, vy };
      A().push(st);
      later(() => finish(login, res), res.ticks * (1000 / 60) + 350);
    }
    function finish(login, res) {
      const st = JSON.parse(JSON.stringify(A().ACT.state || {})); if (!st.order || !st.moving) return;
      const b = st.balls[login], c = COURSES[st.hole];
      st.strokes[login] = (st.strokes[login] || 0) + 1 + (res.water ? 1 : 0);
      if (!res.water) { b.x = res.x; b.y = res.y; }
      if (res.sunk) { b.sunk = true; b.x = c.cup[0]; b.y = c.cup[1]; }
      else if (st.strokes[login] >= MAXS) { b.sunk = true; b.x = c.cup[0]; b.y = c.cup[1]; st.strokes[login] = MAXS; }
      st.moving = false; st.shot = null;
      advance(st, true);
    }
    function advance(st, fromShot) {
      const everyone = st.order.every((l) => st.balls[l].sunk);
      if (everyone) {
        st.order.forEach((l) => { st.card[l][st.hole] = st.strokes[l]; });
        st.holeDone = true; A().push(st);
        later(nextHole, 2600);
        return;
      }
      let n = st.turn;
      for (let i = 0; i < st.order.length; i++) { n = (n + 1) % st.order.length; if (!st.balls[st.order[n]].sunk) break; }
      // Staying on the same player is fine when everyone else is already holed out.
      st.turn = n; A().push(st);
    }
    function nextHole() {
      const st = JSON.parse(JSON.stringify(A().ACT.state || {})); if (!st.order) return;
      st.hole++;
      if (st.hole >= COURSES.length) { st.phase = "done"; A().push(st); return; }
      const c = COURSES[st.hole];
      // Whoever scored best on the last hole tees off first.
      st.order = st.order.slice().sort((a, b) => (st.card[a][st.hole - 1] || 9) - (st.card[b][st.hole - 1] || 9));
      st.order.forEach((l) => { st.strokes[l] = 0; st.balls[l] = { x: c.tee[0], y: c.tee[1], sunk: false }; });
      st.turn = 0; st.moving = false; st.shot = null; st.holeDone = false; A().push(st);
    }

    // --- everyone: render the shared state ---
    function render(st) {
      if (!root || !st || !st.order) return;
      lastRendered = st;
      if (st.shot && st.shot.id !== seenShot) {
        seenShot = st.shot.id;
        anim = { login: st.shot.login, b: { x: st.shot.x, y: st.shot.y, vx: st.shot.vx, vy: st.shot.vy }, acc: 0, last: performance.now(), done: false, pos: st.shot.login };
      }
      if (!st.moving && anim && anim.done) anim = null;
      header(st); scoreboard(st); overlay(st);
    }
    function header(st) {
      const h = root.querySelector("#gfHead"); if (!h) return;
      const c = COURSES[Math.min(st.hole, COURSES.length - 1)], who = st.order[st.turn % st.order.length];
      let msg;
      if (st.phase === "done") msg = L("Round finished", "Раунд окончен");
      else if (st.moving) msg = L("Ball is rolling…", "Мяч катится…");
      else if (st.holeDone) msg = L("Hole complete!", "Лунка пройдена!");
      else if (who === me()) msg = L("Your shot — drag back and let go", "Ваш удар — оттяните и отпустите");
      else msg = L(`${esc(st.names[who] || who)} is lining up a shot`, `${esc(st.names[who] || who)} готовится к удару`);
      const skip = A().isHost() && who !== me() && !st.moving && !st.holeDone && st.phase === "play" ? `<button class="gm-btn" id="gfSkip">${L("Skip", "Пропустить")}</button>` : "";
      h.innerHTML = `<div class="gm-title"><b>${L("Hole", "Лунка")} ${Math.min(st.hole + 1, COURSES.length)}/${COURSES.length}</b> · ${esc(L(c.name[0], c.name[1]))} · ${L("Par", "Пар")} ${c.par}</div>` +
        `<div class="gm-chips">${st.order.map((l) => G.chip(st.names[l] || l, col(l), l === who && st.phase === "play", st.strokes[l])).join("")}</div>` +
        `<div class="gm-msg${who === me() && !st.moving ? " you" : ""}">${msg}${skip}</div>`;
      const sb = h.querySelector("#gfSkip"); if (sb) sb.onclick = () => A().send({ gf: "skip" });
    }
    function scoreboard(st) {
      const box = root.querySelector("#gfScore"); if (!box) return;
      const total = (l) => st.card[l].reduce((a, v) => a + (v || 0), 0) + (st.phase === "play" ? 0 : 0);
      const holes = COURSES.length;
      let head = `<tr><th></th>${COURSES.map((_, i) => `<th class="${i === st.hole ? "on" : ""}">${i + 1}</th>`).join("")}<th>Σ</th></tr>`;
      const rows = st.order.map((l) => `<tr><td class="nm"><i style="background:${col(l)}"></i>${esc(st.names[l] || l)}</td>${COURSES.map((_, i) => `<td class="${i === st.hole ? "on" : ""}">${st.card[l][i] != null ? st.card[l][i] : (i === st.hole && st.phase === "play" ? `<em>${st.strokes[l] || ""}</em>` : "")}</td>`).join("")}<td><b>${total(l)}</b></td></tr>`).join("");
      box.innerHTML = `<table>${head}${rows}</table><div class="gf-par">${L("Par", "Пар")}: ${COURSES.map((c) => c.par).join(" ")}</div>`;
    }
    function overlay(st) {
      const ov = root.querySelector("#gfOv"); if (!ov) return;
      if (st.phase !== "done") { ov.className = "gf-ov"; ov.innerHTML = ""; return; }
      const total = (l) => st.card[l].reduce((a, v) => a + (v || 0), 0);
      const rank = st.order.slice().sort((a, b) => total(a) - total(b));
      ov.className = "gf-ov on";
      ov.innerHTML = `<div class="gm-card"><h3>${L("Final scores", "Итоги")}</h3>${rank.map((l, i) => `<div class="gm-row${i === 0 ? " win" : ""}"><span>${i + 1}. <i style="background:${col(l)}"></i>${esc(st.names[l] || l)}</span><b>${total(l)}</b></div>`).join("")}` +
        (A().isHost() ? `<button class="gm-btn primary" id="gfAgain">${L("Play again", "Сыграть ещё")}</button>` : `<p class="gm-note">${L("Waiting for the host…", "Ждём ведущего…")}</p>`) + `</div>`;
      const ag = ov.querySelector("#gfAgain"); if (ag) ag.onclick = () => { clearTimers(); seenShot = 0; anim = null; A().push(hostInit()); };
    }

    // --- drawing ---
    function loop() {
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      if (anim && !anim.done) {
        anim.acc += Math.min(100, now - anim.last); anim.last = now;
        const c = course(); let st = 0;
        while (anim.acc >= 1000 / 60 && !st) { anim.acc -= 1000 / 60; st = tick(c, anim.b); }
        if (st) { anim.done = true; if (st === 3) anim.splash = now; }
      }
      draw(now);
    }
    function draw(now) {
      if (!cx || !lastRendered) return;
      const st = lastRendered, c = course(), s = view.s * view.dpr;
      cx.setTransform(1, 0, 0, 1, 0, 0); cx.fillStyle = "#050a07"; cx.fillRect(0, 0, cv.width, cv.height);
      cx.setTransform(s, 0, 0, s, 0, 0);
      // frame + grass
      cx.fillStyle = "#0b1a10"; cx.fillRect(0, 0, W, H);
      const g = cx.createLinearGradient(0, 30, 0, 470); g.addColorStop(0, "#1c5a30"); g.addColorStop(1, "#14472a");
      cx.fillStyle = g; cx.fillRect(30, 30, 740, 440);
      cx.fillStyle = "rgba(255,255,255,.035)"; for (let x = 30; x < 770; x += 80) cx.fillRect(x, 30, 40, 440);
      // water
      for (const r of c.water || []) {
        cx.fillStyle = "#12507a"; cx.fillRect(r[0], r[1], r[2], r[3]);
        cx.strokeStyle = "rgba(160,220,255,.35)"; cx.lineWidth = 2;
        for (let y = r[1] + 10; y < r[1] + r[3]; y += 16) { cx.beginPath(); for (let x = r[0]; x <= r[0] + r[2]; x += 6) { const yy = y + Math.sin(x * 0.12 + now / 400 + y) * 2.5; x === r[0] ? cx.moveTo(x, yy) : cx.lineTo(x, yy); } cx.stroke(); }
        cx.strokeStyle = "#0a3350"; cx.lineWidth = 3; cx.strokeRect(r[0], r[1], r[2], r[3]);
      }
      // sand
      for (const r of c.sand || []) {
        cx.fillStyle = "#c9b27a"; cx.fillRect(r[0], r[1], r[2], r[3]);
        cx.fillStyle = "rgba(120,95,40,.35)"; for (let i = 0; i < r[2] * r[3] / 260; i++) { const px = r[0] + ((i * 73) % r[2]), py = r[1] + ((i * 151) % r[3]); cx.fillRect(px, py, 2, 2); }
        cx.strokeStyle = "#8b7440"; cx.lineWidth = 2; cx.strokeRect(r[0], r[1], r[2], r[3]);
      }
      // boost pads
      for (const r of c.boost || []) {
        cx.fillStyle = "rgba(0,255,90,.18)"; cx.fillRect(r[0], r[1], r[2], r[3]);
        cx.save(); cx.beginPath(); cx.rect(r[0], r[1], r[2], r[3]); cx.clip(); cx.translate(r[0] + r[2] / 2, r[1] + r[3] / 2); cx.rotate(r[4]);
        cx.strokeStyle = "#00ff5a"; cx.lineWidth = 4; const off = (now / 12) % 30;
        for (let x = -r[2]; x < r[2]; x += 30) { cx.beginPath(); cx.moveTo(x + off - 8, -14); cx.lineTo(x + off + 6, 0); cx.lineTo(x + off - 8, 14); cx.stroke(); }
        cx.restore();
      }
      // tee + cup + flag
      cx.fillStyle = "rgba(255,255,255,.14)"; cx.beginPath(); cx.arc(c.tee[0], c.tee[1], 15, 0, 7); cx.fill();
      cx.fillStyle = "#020403"; cx.beginPath(); cx.arc(c.cup[0], c.cup[1], CUPR, 0, 7); cx.fill();
      cx.strokeStyle = "rgba(255,255,255,.5)"; cx.lineWidth = 2; cx.stroke();
      cx.strokeStyle = "#f2f2f2"; cx.lineWidth = 2; cx.beginPath(); cx.moveTo(c.cup[0], c.cup[1]); cx.lineTo(c.cup[0], c.cup[1] - 40); cx.stroke();
      const wave = Math.sin(now / 250) * 3; cx.fillStyle = "#ff3b6b"; cx.beginPath(); cx.moveTo(c.cup[0], c.cup[1] - 40); cx.lineTo(c.cup[0] + 22 + wave, c.cup[1] - 34); cx.lineTo(c.cup[0], c.cup[1] - 26); cx.fill();
      // bumpers
      for (const bp of c.bumpers || []) {
        const rg = cx.createRadialGradient(bp[0] - bp[2] * .3, bp[1] - bp[2] * .3, 2, bp[0], bp[1], bp[2]); rg.addColorStop(0, "#ffe27a"); rg.addColorStop(1, "#d98a00");
        cx.fillStyle = "rgba(0,0,0,.35)"; cx.beginPath(); cx.arc(bp[0] + 4, bp[1] + 5, bp[2], 0, 7); cx.fill();
        cx.fillStyle = rg; cx.beginPath(); cx.arc(bp[0], bp[1], bp[2], 0, 7); cx.fill();
        cx.strokeStyle = "#8a5400"; cx.lineWidth = 2; cx.stroke();
      }
      // walls (soft shadow underneath, lit top edge)
      cx.lineCap = "round";
      cx.strokeStyle = "rgba(0,0,0,.4)"; cx.lineWidth = 9; for (const w of c.walls) { cx.beginPath(); cx.moveTo(w[0] + 3, w[1] + 5); cx.lineTo(w[2] + 3, w[3] + 5); cx.stroke(); }
      cx.strokeStyle = "#8fb99d"; cx.lineWidth = 8; for (const w of c.walls) { cx.beginPath(); cx.moveTo(w[0], w[1]); cx.lineTo(w[2], w[3]); cx.stroke(); }
      cx.strokeStyle = "#e6f7ec"; cx.lineWidth = 3; for (const w of c.walls) { cx.beginPath(); cx.moveTo(w[0], w[1] - 1.5); cx.lineTo(w[2], w[3] - 1.5); cx.stroke(); }
      // balls
      const who = curLogin();
      for (const l of st.order) {
        const b = ballPos(l); if (!b || (b.sunk && !(anim && anim.login === l))) continue;
        ball(b.x, b.y, col(l), l === who);
      }
      // aiming
      if (aim && myTurn()) {
        const b = ballPos(me()); if (b) {
          const dx = aim.x0 - aim.x, dy = aim.y0 - aim.y, len = Math.hypot(dx, dy), pw = Math.min(1, len / 170);
          if (pw >= 0.05) {
            const ang = Math.atan2(dy, dx), sp = MAXV * Math.pow(pw, 0.9), pts = [];
            let n = 0; simulate(c, { x: b.x, y: b.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp }, (bb) => { if (++n % 6 === 0 && pts.length < 18) pts.push([bb.x, bb.y]); });
            cx.fillStyle = "rgba(255,255,255,.8)"; pts.forEach((p, i) => { cx.globalAlpha = 1 - i / 22; cx.beginPath(); cx.arc(p[0], p[1], 2.6, 0, 7); cx.fill(); }); cx.globalAlpha = 1;
            cx.strokeStyle = `hsl(${120 - pw * 120},90%,55%)`; cx.lineWidth = 5; cx.beginPath(); cx.moveTo(b.x, b.y); cx.lineTo(b.x - Math.cos(ang) * (20 + pw * 60), b.y - Math.sin(ang) * (20 + pw * 60)); cx.stroke();
          }
        }
      }
      if (anim && anim.splash && now - anim.splash < 700) { const t = (now - anim.splash) / 700; cx.strokeStyle = `rgba(160,220,255,${1 - t})`; cx.lineWidth = 3; cx.beginPath(); cx.arc(anim.b.x, anim.b.y, 8 + t * 26, 0, 7); cx.stroke(); }
    }
    function ball(x, y, color, active) {
      cx.fillStyle = "rgba(0,0,0,.4)"; cx.beginPath(); cx.ellipse(x + 2.5, y + 4, R, R * .7, 0, 0, 7); cx.fill();
      if (active) { cx.strokeStyle = color; cx.globalAlpha = .6 + Math.sin(performance.now() / 200) * .3; cx.lineWidth = 2; cx.beginPath(); cx.arc(x, y, R + 5, 0, 7); cx.stroke(); cx.globalAlpha = 1; }
      const rg = cx.createRadialGradient(x - 2.5, y - 2.5, 1, x, y, R); rg.addColorStop(0, "#fff"); rg.addColorStop(.35, color); rg.addColorStop(1, "rgba(0,0,0,.55)");
      cx.fillStyle = rg; cx.beginPath(); cx.arc(x, y, R, 0, 7); cx.fill();
    }
    function unmount() { cancelAnimationFrame(raf); raf = 0; clearTimers(); if (ro) ro.disconnect(); ro = null; cv = cx = root = null; aim = null; anim = null; seenShot = 0; lastRendered = null; }
    return { mount, render, onMsg, unmount, hostInit, resized };
  })();
  G.Golf = Golf;
})();
