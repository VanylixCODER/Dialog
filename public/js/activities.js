// ============================================================================
// Activities — things a call does together: Watch Together, and games.
//
// Shape: whoever starts an activity is the HOST. The host's client owns the rules and
// publishes state ("activity-state"); everyone else renders it. Anyone can send input
// ("activity-msg"), which the server stamps with the real login + display name — so a
// player's name in a game is the same identity as in the call, and can't be spoofed.
//
// Loaded after app.js and leans on its globals: $, t, socket, profile, myName, call,
// notify, escapeHtml. Keeping it out of app.js because it's a self-contained subsystem,
// not another branch of the chat.
// ============================================================================
(function () {
  // Master switch for Watch Together and the games. Golf, Uno and Poker live in games-*.js.
  const ENABLED = true;
  if (!ENABLED) { const b = document.getElementById("activityBtn"); if (b) b.remove(); return; }

  const ACT = { kind: null, host: null, hostName: "", state: null, mod: null };
  const isHost = () => !!(ACT.kind && profile && ACT.host === profile.login);

  // ---- Who's in the lobby: exactly the people in the call, by display name ----
  function lobby() {
    const out = [];
    if (profile) out.push({ login: profile.login, name: (typeof myName === "string" && myName) || profile.name, me: true });
    if (call && call.peers) for (const [login, m] of call.peers) out.push({ login, name: m.name || login, me: false });
    return out;
  }

  // ---- Panel plumbing ----
  function panel() { return $("activityPanel"); }
  function body() { return $("actBody"); }
  function setTitle(txt) { const e = $("actTitle"); if (e) e.textContent = txt; }
  function show(on) {
    const p = panel(); if (!p) return;
    p.classList.toggle("hidden", !on);
    document.getElementById("callStage")?.classList.toggle("has-activity", !!on);
  }
  function send(msg) { socket.emit("activity-msg", msg); }
  function pushState(state) {          // host only — guests render what arrives
    if (!isHost()) return;
    ACT.state = state;
    socket.emit("activity-state", state);
    // The host is a player too: its own view has to follow the state it just published,
    // otherwise the person running the game is the only one looking at a stale screen.
    if (ACT.mod && ACT.mod.render) ACT.mod.render(state);
  }

  const GM = () => window.DialogGames || {};
  // What games-*.js get: the session, the wire and the lobby (see games-core.js).
  window.__act = { ACT, send, push: pushState, isHost, lobby, me: () => (profile && profile.login) || "" };
  const KINDS = {
    watch: { label: () => t("act_watch"), icon: "▶" },
    gartic: { label: () => t("act_gartic"), icon: "✎" },
    golf: { label: () => t("act_golf"), icon: "⛳" },
    uno: { label: () => t("act_uno"), icon: "🃏" },
    poker: { label: () => t("act_poker"), icon: "♠" },
    race: { label: () => t("act_race"), icon: "🏁" },
  };

  function start(kind) {
    if (!call || !call.active) { notify(t("act_need_call")); return; }
    socket.emit("activity-start", { kind });
  }
  function stop() { socket.emit("activity-stop"); }

  function mount(kind) {
    unmount();
    const mod = { watch: Watch, gartic: Gartic, golf: GM().Golf, uno: GM().Uno, poker: GM().Poker, race: Race }[kind] || null;
    ACT.mod = mod;
    setTitle(KINDS[kind] ? KINDS[kind].label() : "");
    $("actStop") && $("actStop").classList.toggle("hidden", !isHost());
    show(true);
    applySavedSize();
    // On a phone every game gets the whole screen: reparent to <body> (the call stage has a transform).
    if (window.innerWidth <= 1100 && panel()) { reparent(true); panel().classList.add("max"); panel().classList.remove("min"); }
    if (mod) mod.mount(body());
    if (isHost() && mod && mod.hostInit) pushState(mod.hostInit());
    else if (ACT.state && mod && mod.render) mod.render(ACT.state);
  }
  function unmount() {
    if (ACT.mod && ACT.mod.unmount) { try { ACT.mod.unmount(); } catch {} }
    ACT.mod = null;
    const b = body(); if (b) b.innerHTML = "";
  }

  // ---- Wire the socket ----
  socket.on("activity", (a) => {
    if (!a) {
      const had = ACT.kind;
      ACT.kind = ACT.host = null; ACT.state = null;
      unmount(); show(false);
      panel() && panel().classList.remove("max", "fs");
      reparent(false);
      if (had) notify(t("act_ended"));
      return;
    }
    ACT.kind = a.kind; ACT.host = a.host; ACT.hostName = a.hostName || a.host; ACT.state = a.state || null;
    mount(a.kind);
  });
  socket.on("activity-state", (state) => {
    ACT.state = state;
    if (ACT.mod && ACT.mod.render) ACT.mod.render(state);
  });
  socket.on("activity-msg", (msg) => { if (ACT.mod && ACT.mod.onMsg) ACT.mod.onMsg(msg); });
  socket.on("activity-busy", ({ hostName }) => notify(t("act_busy", { name: hostName || "" })));

  // ---- Launcher ----
  function openLauncher(anchor) {
    let menu = $("actMenu");
    if (!menu) { menu = document.createElement("div"); menu.id = "actMenu"; menu.className = "chat-menu hidden"; document.body.appendChild(menu); }
    menu.innerHTML = "";
    for (const [kind, meta] of Object.entries(KINDS)) {
      const b = document.createElement("button");
      b.innerHTML = `<span class="act-ico">${meta.icon}</span><span>${meta.label()}</span>`;
      b.onclick = () => { menu.classList.add("hidden"); start(kind); };
      menu.appendChild(b);
    }
    menu.classList.remove("hidden");
    menu._openedAt = Date.now();
    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth || 200;
    menu.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
    menu.style.top = Math.max(8, r.top - (menu.offsetHeight || 150) - 8) + "px";
  }
  document.addEventListener("click", (e) => {
    const m = $("actMenu"); if (!m || m.classList.contains("hidden")) return;
    if (Date.now() - (m._openedAt || 0) < 250) return;
    if (!e.target.closest("#actMenu") && !e.target.closest("#activityBtn")) m.classList.add("hidden");
  });
  $("activityBtn") && ($("activityBtn").onclick = (e) => { e.stopPropagation(); openLauncher($("activityBtn")); });
  $("actStop") && ($("actStop").onclick = stop);
  $("actMin") && ($("actMin").onclick = () => panel().classList.toggle("min"));

  // ---- Size: drag the corner, maximize inside the call, or go real fullscreen ----
  const SIZE_KEY = "dialog_act_size";
  function applySavedSize() {
    const p = panel(); if (!p) return;
    try {
      const s = JSON.parse(localStorage.getItem(SIZE_KEY) || "null");
      if (s && s.w) { p.style.width = s.w + "px"; p.style.height = s.h + "px"; }
    } catch {}
  }
  function saveSize() {
    const p = panel(); if (!p) return;
    try { localStorage.setItem(SIZE_KEY, JSON.stringify({ w: p.offsetWidth, h: p.offsetHeight })); } catch {}
  }
  (function initGrip() {
    const grip = $("actGrip"); if (!grip) return;
    let start = null;
    const down = (e) => {
      const p = panel(); if (!p) return;
      e.preventDefault();
      const pt = e.touches ? e.touches[0] : e;
      start = { x: pt.clientX, y: pt.clientY, w: p.offsetWidth, h: p.offsetHeight };
      document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
      document.addEventListener("touchmove", move, { passive: false }); document.addEventListener("touchend", up);
    };
    const move = (e) => {
      if (!start) return;
      e.preventDefault();
      const pt = e.touches ? e.touches[0] : e;
      const p = panel();
      // Grip is on the left edge of a centre-anchored panel, so horizontal drag counts double.
      p.style.width = Math.max(320, Math.min(start.w + (start.x - pt.clientX) * 2, innerWidth - 24)) + "px";
      p.style.height = Math.max(220, Math.min(start.h + (pt.clientY - start.y), innerHeight - 120)) + "px";
    };
    const up = () => {
      start = null; saveSize();
      document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up);
      document.removeEventListener("touchmove", move); document.removeEventListener("touchend", up);
      if (ACT.mod && ACT.mod.resized) ACT.mod.resized();
    };
    grip.addEventListener("mousedown", down);
    grip.addEventListener("touchstart", down, { passive: false });
  })();
  // #callStage keeps a transform (its open animation fills forwards), and a transform makes
  // an ancestor the containing block for position:fixed — so a maximized panel would be
  // trapped inside the stage and clipped by it. Move it to <body> while it's big, exactly
  // like fsReparent does for modals during a fullscreen call.
  function reparent(big) {
    const p = panel(); if (!p) return;
    const stage = document.getElementById("callStage");
    if (big) { if (p.parentElement !== document.body) { p._home = p.parentElement; document.body.appendChild(p); } }
    else if (p._home && p.parentElement !== p._home) { p._home.appendChild(p); }
  }
  $("actMax") && ($("actMax").onclick = () => {
    const p = panel(); if (!p) return;
    const on = !p.classList.contains("max");
    reparent(on);
    p.classList.toggle("max", on);
    p.classList.remove("min");
    if (ACT.mod && ACT.mod.resized) setTimeout(() => ACT.mod.resized(), 60);
  });
  // Real fullscreen — what Watch Together actually wants. iOS Safari has no element API, so
  // it falls back to the maximize class.
  $("actFull") && ($("actFull").onclick = () => {
    const p = panel(); if (!p) return;
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
    reparent(true);
    if (p.requestFullscreen) p.requestFullscreen().catch(() => p.classList.add("max"));
    else p.classList.add("max");
  });
  document.addEventListener("fullscreenchange", () => {
    const p = panel(); if (!p) return;
    const on = document.fullscreenElement === p;
    p.classList.toggle("fs", on);
    if (!on && !p.classList.contains("max")) reparent(false);
    if (ACT.mod && ACT.mod.resized) setTimeout(() => ACT.mod.resized(), 60);
  });

  // ==========================================================================
  // Watch Together — YouTube, host-authoritative.
  // The host's player is the clock: it publishes {videoId, playing, time, at} and guests
  // correct drift against it. Guests' own controls stay off; scrubbing is the host's job.
  // ==========================================================================
  const Watch = (function () {
    let player = null, ready = false, pollT = 0, guard = false;
    function ytId(url) {
      const m = String(url || "").match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([A-Za-z0-9_-]{11})/);
      return m ? m[1] : (/^[A-Za-z0-9_-]{11}$/.test(String(url).trim()) ? String(url).trim() : null);
    }
    function loadApi() {
      return new Promise((res) => {
        if (window.YT && window.YT.Player) return res();
        const prev = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => { if (prev) try { prev(); } catch {} res(); };
        if (!document.getElementById("yt-api")) {
          const s = document.createElement("script");
          s.id = "yt-api"; s.src = "https://www.youtube.com/iframe_api";
          document.head.appendChild(s);
        }
      });
    }
    function mount(root) {
      root.innerHTML =
        `<div class="wt-bar">
           <input id="wtUrl" class="field" placeholder="https://youtube.com/watch?v=…" ${isHost() ? "" : "disabled"} />
           <button id="wtLoad" class="btn-primary btn-sm" ${isHost() ? "" : "disabled"}>${t("act_watch_load")}</button>
         </div>
         <div class="wt-stage"><div id="wtPlayer"></div></div>
         <div class="wt-note">${isHost() ? t("act_watch_host") : t("act_watch_guest", { name: ACT.hostName })}</div>`;
      if (isHost()) {
        $("wtLoad").onclick = () => {
          const id = ytId($("wtUrl").value);
          if (!id) { notify(t("act_watch_badurl")); return; }
          pushState({ videoId: id, playing: true, time: 0, at: Date.now() });
          load(id, 0, true);
        };
      }
      loadApi().then(() => { ready = true; if (ACT.state && ACT.state.videoId) render(ACT.state); });
    }
    function load(videoId, time, playing) {
      if (!ready || !window.YT) return;
      if (player && player.loadVideoById) {
        guard = true;
        player.loadVideoById({ videoId, startSeconds: time || 0 });
        setTimeout(() => { guard = false; }, 600);
        return;
      }
      player = new YT.Player("wtPlayer", {
        videoId, playerVars: { autoplay: 1, controls: isHost() ? 1 : 0, rel: 0, modestbranding: 1, playsinline: 1 },
        events: {
          onReady: () => { if (!playing) player.pauseVideo(); if (isHost()) startPolling(); },
          // The host's own play/pause/seek is what everyone else follows.
          onStateChange: (e) => {
            if (!isHost() || guard) return;
            if (e.data === YT.PlayerState.PLAYING || e.data === YT.PlayerState.PAUSED) publish();
          },
        },
      });
    }
    function publish() {
      if (!player || !player.getCurrentTime) return;
      pushState({
        videoId: (ACT.state && ACT.state.videoId) || null,
        playing: player.getPlayerState() === YT.PlayerState.PLAYING,
        time: player.getCurrentTime(),
        at: Date.now(),
      });
    }
    function startPolling() { clearInterval(pollT); pollT = setInterval(publish, 4000); }  // drift beacon
    function render(state) {
      if (!state || !state.videoId || !ready) return;
      if (!player) { load(state.videoId, expected(state), state.playing); return; }
      if (isHost()) return;                                   // the host IS the clock
      if (player.getVideoData && player.getVideoData().video_id !== state.videoId) { load(state.videoId, expected(state), state.playing); return; }
      const want = expected(state), have = player.getCurrentTime ? player.getCurrentTime() : 0;
      guard = true;
      if (Math.abs(want - have) > 1.5) player.seekTo(want, true);   // only correct real drift
      if (state.playing && player.getPlayerState() !== YT.PlayerState.PLAYING) player.playVideo();
      if (!state.playing && player.getPlayerState() === YT.PlayerState.PLAYING) player.pauseVideo();
      setTimeout(() => { guard = false; }, 400);
    }
    // Where the video should be NOW, given when the host last spoke.
    function expected(state) { return (state.time || 0) + (state.playing ? (Date.now() - (state.at || Date.now())) / 1000 : 0); }
    function unmount() { clearInterval(pollT); pollT = 0; try { player && player.destroy && player.destroy(); } catch {} player = null; ready = false; }
    return { mount, render, unmount, hostInit: () => ({ videoId: null, playing: false, time: 0, at: Date.now() }) };
  })();

  // ==========================================================================
  // Gartic-style telephone: write → draw → describe → …, then the books are revealed.
  // Everyone works on a different book each round, so nobody waits on a chain.
  // ==========================================================================
  const Gartic = (function () {
    const WORDS = [
      "a cat running a bank", "the last slice of pizza", "a robot learning to dance",
      "a duck in a submarine", "grandma hacking the mainframe", "a haunted vending machine",
      "two knights arguing about soup", "a cactus on holiday", "the moon calling in sick",
    ];
    let drawing = null, ctx = null, painting = false, last = null;
    const S = () => ACT.state || {};
    function hostInit() {
      const players = lobby().map((p) => ({ login: p.login, name: p.name }));
      return {
        phase: "play", round: 0, rounds: Math.max(2, Math.min(6, players.length)),
        players, books: players.map((p, i) => ({ owner: p.login, entries: [] })),
        submitted: {}, seeds: players.map(() => WORDS[Math.floor(Math.random() * WORDS.length)]),
      };
    }
    // Which book you work on this round — rotate so nobody ever gets their own back-to-back.
    function bookFor(state, login) {
      const idx = state.players.findIndex((p) => p.login === login);
      if (idx < 0) return -1;
      return (idx + state.round) % state.players.length;
    }
    function mount(root) {
      root.innerHTML = `<div class="ga-wrap"><div class="ga-head" id="gaHead"></div><div class="ga-stage" id="gaStage"></div><div class="ga-foot" id="gaFoot"></div></div>`;
      render(ACT.state);
    }
    function render(state) {
      if (!state) return;
      const head = $("gaHead"), stage = $("gaStage"), foot = $("gaFoot");
      if (!head || !stage || !foot) return;
      if (state.phase === "done") return renderReveal(state, head, stage, foot);
      const me = profile.login;
      const bi = bookFor(state, me);
      const book = state.books[bi];
      const done = !!(state.submitted || {})[me];
      const waiting = Object.keys(state.submitted || {}).length;
      head.innerHTML = `<b>${t("act_ga_round", { n: state.round + 1, of: state.rounds })}</b>` +
        `<span class="ga-count">${waiting}/${state.players.length}</span>`;
      if (done) { stage.innerHTML = `<div class="ga-wait">${t("act_ga_waiting")}</div>`; foot.innerHTML = ""; return; }
      // Even rounds write, odd rounds draw — round 0 writes from the seed prompt.
      const writeTurn = state.round % 2 === 0;
      const prev = book && book.entries.length ? book.entries[book.entries.length - 1] : null;
      if (writeTurn) {
        const promptImg = prev && prev.type === "draw" ? `<img class="ga-prev" src="${prev.value}" alt="">` : "";
        const seed = !prev ? `<div class="ga-seed">${escapeHtml(state.seeds[bi] || "")}</div>` : "";
        stage.innerHTML = promptImg + seed;
        foot.innerHTML = `<input id="gaText" class="field" maxlength="120" placeholder="${prev ? t("act_ga_describe") : t("act_ga_write")}"><button id="gaSend" class="btn-primary btn-sm">${t("act_ga_submit")}</button>`;
        $("gaSend").onclick = () => {
          const v = $("gaText").value.trim(); if (!v) return;
          send({ ga: "submit", type: "text", value: v.slice(0, 120), book: bi });
          stage.innerHTML = `<div class="ga-wait">${t("act_ga_waiting")}</div>`; foot.innerHTML = "";
        };
      } else {
        stage.innerHTML = `<div class="ga-prompt">${escapeHtml(prev ? prev.value : state.seeds[bi] || "")}</div><canvas id="gaCanvas" width="520" height="320"></canvas>`;
        foot.innerHTML = `<div class="ga-tools"><input type="color" id="gaColor" value="#00ff5a"><button id="gaClear" class="btn-ghost btn-sm">${t("act_ga_clear")}</button></div><button id="gaSend" class="btn-primary btn-sm">${t("act_ga_submit")}</button>`;
        setupCanvas();
        $("gaClear").onclick = () => { ctx.fillStyle = "#0b0f0d"; ctx.fillRect(0, 0, drawing.width, drawing.height); };
        $("gaSend").onclick = () => {
          send({ ga: "submit", type: "draw", value: drawing.toDataURL("image/webp", 0.6), book: bi });
          stage.innerHTML = `<div class="ga-wait">${t("act_ga_waiting")}</div>`; foot.innerHTML = "";
        };
      }
    }
    function setupCanvas() {
      drawing = $("gaCanvas"); if (!drawing) return;
      ctx = drawing.getContext("2d");
      ctx.fillStyle = "#0b0f0d"; ctx.fillRect(0, 0, drawing.width, drawing.height);
      ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round";
      const pos = (e) => {
        const r = drawing.getBoundingClientRect();
        const p = e.touches ? e.touches[0] : e;
        return { x: (p.clientX - r.left) * (drawing.width / r.width), y: (p.clientY - r.top) * (drawing.height / r.height) };
      };
      const down = (e) => { e.preventDefault(); painting = true; last = pos(e); };
      const move = (e) => {
        if (!painting) return; e.preventDefault();
        const p = pos(e);
        ctx.strokeStyle = ($("gaColor") && $("gaColor").value) || "#00ff5a";
        ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
        last = p;
      };
      const up = () => { painting = false; };
      drawing.addEventListener("mousedown", down); drawing.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
      drawing.addEventListener("touchstart", down, { passive: false });
      drawing.addEventListener("touchmove", move, { passive: false });
      drawing.addEventListener("touchend", up);
    }
    function renderReveal(state, head, stage, foot) {
      head.innerHTML = `<b>${t("act_ga_reveal")}</b>`;
      const b = state.books[state.showBook || 0] || { entries: [] };
      const owner = (state.players.find((p) => p.login === b.owner) || {}).name || "";
      stage.innerHTML = `<div class="ga-book"><div class="ga-book-owner">${escapeHtml(owner)}</div>` +
        b.entries.map((e2) => {
          const who = escapeHtml((state.players.find((p) => p.login === e2.by) || {}).name || "");
          return e2.type === "draw"
            ? `<figure><img class="ga-prev" src="${e2.value}" alt=""><figcaption>${who}</figcaption></figure>`
            : `<div class="ga-line"><span>${escapeHtml(e2.value)}</span><small>${who}</small></div>`;
        }).join("") + `</div>`;
      foot.innerHTML = isHost() && (state.showBook || 0) < state.books.length - 1
        ? `<button id="gaNext" class="btn-primary btn-sm">${t("act_ga_next_book")}</button>` : "";
      if ($("gaNext")) $("gaNext").onclick = () => pushState({ ...state, showBook: (state.showBook || 0) + 1 });
    }
    // Host-only: collect submissions, advance when everyone has answered.
    function onMsg(msg) {
      if (!isHost() || !msg || msg.ga !== "submit") return;
      const st = { ...(ACT.state || {}) };
      if (!st.books) return;
      const bi = Number(msg.book);
      if (!(bi >= 0 && bi < st.books.length)) return;
      st.submitted = { ...(st.submitted || {}) };
      if (st.submitted[msg.from]) return;
      st.submitted[msg.from] = true;
      st.books = st.books.map((b, i) => (i === bi ? { ...b, entries: [...b.entries, { type: msg.type, value: msg.value, by: msg.from }] } : b));
      if (Object.keys(st.submitted).length >= st.players.length) {
        st.round += 1; st.submitted = {};
        if (st.round >= st.rounds) { st.phase = "done"; st.showBook = 0; }
      }
      pushState(st);
    }
    function unmount() { drawing = null; ctx = null; painting = false; }
    return { mount, render, onMsg, unmount, hostInit };
  })();

  // ==========================================================================
  // Car race. Three tracks, 1–5 laps. Everyone drives their own car and streams its
  // position; the host owns lap counting and the finishing order.
  // ==========================================================================
  const Race = (function () {
    const W = 600, H = 380;
    // A track is a closed centre-line; the road is everything within `w/2` of it.
    const TRACKS = [
      { name: "Oval", w: 74, pts: [[140, 90], [460, 90], [520, 190], [460, 290], [140, 290], [80, 190]] },
      { name: "Figure 8", w: 66, pts: [[120, 90], [300, 190], [480, 90], [540, 190], [480, 290], [300, 190], [120, 290], [60, 190]] },
      { name: "Snake", w: 62, pts: [[80, 90], [230, 90], [280, 160], [230, 230], [80, 230], [80, 320], [520, 320], [520, 230], [370, 230], [320, 160], [370, 90], [520, 90], [520, 40], [80, 40]] },
    ];
    let cv = null, cx = null, raf = 0, me = null, others = new Map(), keys = {};
    const S = () => ACT.state || {};
    const track = () => TRACKS[Math.min(S().track || 0, TRACKS.length - 1)];
    function hostInit() {
      const players = lobby().map((p) => ({ login: p.login, name: p.name, lap: 0, cp: 0, done: false }));
      return { track: 0, laps: 3, running: false, players, order: [] };
    }
    function reset() {
      const tr = track();
      const [x, y] = tr.pts[0];
      const [nx, ny] = tr.pts[1];
      me = { x, y, a: Math.atan2(ny - y, nx - x), v: 0, lap: 0, cp: 0 };
    }
    function mount(root) {
      root.innerHTML = `<div class="rc-wrap">
        <div class="rc-head" id="rcHead"></div>
        <canvas id="rcCanvas" width="${W}" height="${H}"></canvas>
        <div class="rc-foot" id="rcFoot"></div></div>`;
      cv = $("rcCanvas"); cx = cv.getContext("2d");
      reset();
      window.addEventListener("keydown", kd); window.addEventListener("keyup", ku);
      // Touch: left/right halves steer, bottom accelerates.
      cv.addEventListener("touchstart", touch, { passive: false });
      cv.addEventListener("touchmove", touch, { passive: false });
      cv.addEventListener("touchend", () => { keys = {}; });
      loop();
      render(ACT.state);
    }
    const kd = (e) => { if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) { e.preventDefault(); keys[e.key] = 1; } };
    const ku = (e) => { keys[e.key] = 0; };
    function touch(e) {
      e.preventDefault();
      const r = cv.getBoundingClientRect(); keys = {};
      for (const p of e.touches) {
        const x = (p.clientX - r.left) / r.width, y = (p.clientY - r.top) / r.height;
        if (y > 0.55) keys.ArrowUp = 1;
        if (x < 0.4) keys.ArrowLeft = 1; else if (x > 0.6) keys.ArrowRight = 1;
      }
    }
    // Distance to the road's centre line, and which segment we're nearest — that segment
    // index doubles as the checkpoint, which is what makes lap counting cheat-resistant.
    function nearest(x, y) {
      const tr = track(); let bd = 1e9, bi = 0;
      for (let i = 0; i < tr.pts.length; i++) {
        const [x1, y1] = tr.pts[i], [x2, y2] = tr.pts[(i + 1) % tr.pts.length];
        const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / L)) : 0;
        const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
        if (d < bd) { bd = d; bi = i; }
      }
      return { d: bd, i: bi };
    }
    let sendT = 0;
    function step() {
      const st = S();
      if (!me || !st.running) return;
      const tr = track();
      const onRoad = nearest(me.x, me.y).d < tr.w / 2;
      const accel = keys.ArrowUp ? (onRoad ? 0.24 : 0.09) : keys.ArrowDown ? -0.16 : 0;
      me.v = Math.max(-1.6, Math.min(onRoad ? 4.4 : 1.8, me.v + accel));
      me.v *= 0.985;
      if (keys.ArrowLeft) me.a -= 0.055 * Math.min(1, Math.abs(me.v) / 1.6);
      if (keys.ArrowRight) me.a += 0.055 * Math.min(1, Math.abs(me.v) / 1.6);
      me.x = Math.max(8, Math.min(W - 8, me.x + Math.cos(me.a) * me.v));
      me.y = Math.max(8, Math.min(H - 8, me.y + Math.sin(me.a) * me.v));
      // Checkpoints in order; crossing back onto segment 0 completes a lap.
      const { i } = nearest(me.x, me.y);
      const n = tr.pts.length;
      if (i === (me.cp + 1) % n) me.cp = i;
      if (me.cp === n - 1 && i === 0) { me.cp = 0; me.lap++; send({ rc: "lap", lap: me.lap }); }
      if (Date.now() - sendT > 70) { sendT = Date.now(); send({ rc: "pos", x: Math.round(me.x), y: Math.round(me.y), a: Math.round(me.a * 100) / 100 }); }
    }
    function draw() {
      if (!cx) return;
      const tr = track();
      cx.fillStyle = "#07120c"; cx.fillRect(0, 0, W, H);
      // Road: a thick stroke along the centre line, with a dashed racing line on top.
      cx.strokeStyle = "#1f2937"; cx.lineWidth = tr.w; cx.lineJoin = "round"; cx.lineCap = "round";
      cx.beginPath(); tr.pts.forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y))); cx.closePath(); cx.stroke();
      cx.strokeStyle = "rgba(255,255,255,.18)"; cx.lineWidth = 2; cx.setLineDash([10, 12]);
      cx.beginPath(); tr.pts.forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y))); cx.closePath(); cx.stroke();
      cx.setLineDash([]);
      // Start/finish line across the first segment.
      const [sx, sy] = tr.pts[0], [ex, ey] = tr.pts[1];
      const ang = Math.atan2(ey - sy, ex - sx) + Math.PI / 2;
      cx.strokeStyle = "#e5e7eb"; cx.lineWidth = 4;
      cx.beginPath();
      cx.moveTo(sx + Math.cos(ang) * tr.w / 2, sy + Math.sin(ang) * tr.w / 2);
      cx.lineTo(sx - Math.cos(ang) * tr.w / 2, sy - Math.sin(ang) * tr.w / 2);
      cx.stroke();
      for (const [login, o] of others) car(o.x, o.y, o.a, "#94a3b8", o.name);
      if (me) car(me.x, me.y, me.a, "#00ff5a", null);
    }
    function car(x, y, a, color, label) {
      cx.save(); cx.translate(x, y); cx.rotate(a);
      cx.fillStyle = color; cx.fillRect(-8, -5, 16, 10);
      cx.fillStyle = "rgba(0,0,0,.45)"; cx.fillRect(1, -4, 5, 8);
      cx.restore();
      if (label) { cx.fillStyle = "rgba(255,255,255,.65)"; cx.font = "10px system-ui"; cx.fillText(label, x + 11, y + 3); }
    }
    function loop() { step(); draw(); raf = requestAnimationFrame(loop); }
    function render(st) {
      if (!st || !$("rcHead")) return;
      const done = (st.order || []).length;
      $("rcHead").innerHTML = `<b>${escapeHtml(TRACKS[st.track || 0].name)}</b>` +
        `<span class="rc-lap">${escapeHtml(t("rc_lap", { n: Math.min((me ? me.lap : 0) + 1, st.laps), of: st.laps }))}</span>` +
        (done ? `<span class="rc-order">${(st.order || []).map((l, i) => `${i + 1}. ${escapeHtml((st.players.find((p) => p.login === l) || {}).name || l)}`).join(" · ")}</span>` : "");
      const foot = $("rcFoot");
      if (!foot) return;
      if (isHost() && !st.running) {
        foot.innerHTML = `<span class="rc-pick" id="rcTracks">` + TRACKS.map((tr, i) =>
          `<button class="rc-t${i === st.track ? " on" : ""}" data-tr="${i}">${escapeHtml(tr.name)}</button>`).join("") + `</span>` +
          `<span class="rc-pick" id="rcLaps">` + [1, 2, 3, 5].map((n) =>
          `<button class="rc-t${n === st.laps ? " on" : ""}" data-laps="${n}">${n}${escapeHtml(t("rc_laps_short"))}</button>`).join("") + `</span>` +
          `<button class="btn-primary btn-sm" id="rcGo">${escapeHtml(t("rc_start"))}</button>`;
        foot.querySelectorAll("[data-tr]").forEach((b) => (b.onclick = () => pushState({ ...S(), track: Number(b.dataset.tr) })));
        foot.querySelectorAll("[data-laps]").forEach((b) => (b.onclick = () => pushState({ ...S(), laps: Number(b.dataset.laps) })));
        $("rcGo").onclick = () => pushState({ ...S(), running: true, order: [], players: (S().players || []).map((p) => ({ ...p, lap: 0, done: false })) });
      } else foot.innerHTML = st.running ? `<span class="rc-note">${escapeHtml(t("rc_controls"))}</span>` : `<span class="rc-note">${escapeHtml(t("rc_waiting"))}</span>`;
      if (st.running && me && me.lap === 0 && !me._started) { me._started = true; reset(); me._started = true; }
    }
    function onMsg(msg) {
      if (!msg || !msg.rc) return;
      if (msg.from !== profile.login && msg.rc === "pos") {
        const p = (S().players || []).find((x) => x.login === msg.from);
        others.set(msg.from, { x: msg.x, y: msg.y, a: msg.a, name: (p && p.name) || msg.fromName });
      }
      if (!isHost() || msg.rc !== "lap") return;
      const st = { ...(ACT.state || {}) };
      if (!st.players || !st.running) return;
      st.players = st.players.map((p) => (p.login === msg.from ? { ...p, lap: Number(msg.lap) || 0 } : p));
      const fin = st.players.find((p) => p.login === msg.from);
      if (fin && fin.lap >= st.laps && !(st.order || []).includes(msg.from)) {
        st.order = [...(st.order || []), msg.from];
        if (st.order.length >= st.players.length) st.running = false;
      }
      pushState(st);
    }
    function resized() { /* canvas is CSS-scaled; nothing to recompute */ }
    function unmount() {
      cancelAnimationFrame(raf); raf = 0;
      window.removeEventListener("keydown", kd); window.removeEventListener("keyup", ku);
      cv = null; cx = null; others.clear(); me = null; keys = {};
    }
    return { mount, render, onMsg, unmount, hostInit, resized };
  })();

  // Leaving the call takes the panel with it.
  window.addEventListener("dialog-call-ended", () => { ACT.kind = null; unmount(); show(false); });
})();
