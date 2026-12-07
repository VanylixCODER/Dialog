// Uno — full rules: colour/number match, skip, reverse, +2 and wild +4 that STACK, wild colour pick,
// draw-then-maybe-play, and the UNO call (say it, or get caught and draw 2).
//
// Hands are private: only the host holds every hand. Public state carries just the card counts, the top
// card and whose turn it is; each player's own hand is whispered to them by the host.
// Cards are two-char strings: colour (r y g b | w) + value (0-9, s skip, r reverse, d +2, w wild, f +4).
(function () {
  const G = window.DialogGames, L = G.L, esc = G.esc, A = G.A;
  const COL = { r: "#e5383b", y: "#f2b705", g: "#2a9d4b", b: "#2f6fde", w: "#222" };
  const COLNAME = { r: ["Red", "Красный"], y: ["Yellow", "Жёлтый"], g: ["Green", "Зелёный"], b: ["Blue", "Синий"] };

  function newDeck() {
    const d = [];
    for (const c of "rygb") {
      d.push(c + "0");
      for (let v = 1; v <= 9; v++) d.push(c + v, c + v);
      for (const v of "srd") d.push(c + v, c + v);
    }
    for (let i = 0; i < 4; i++) d.push("w" + "w", "w" + "f");
    return G.shuffle(d);
  }
  const isWild = (c) => c[0] === "w";
  // Is `card` legal on the current top / colour / pending-draw?
  function playable(card, top, color, pend) {
    if (pend > 0) return card === "wf" || (card[1] === "d" && top[1] === "d");
    if (isWild(card)) return true;
    return card[0] === color || card[1] === top[1];
  }
  G.unoPlayable = playable; G.unoDeck = newDeck;

  const Uno = (function () {
    let root, hand = [], hostPriv = null, picking = null, lastTop = "";
    const S = () => A().ACT.state || {};
    const me = () => A().me();
    const myTurn = () => { const s = S(); return s.phase === "play" && s.order && s.order[s.turn] === me(); };

    // ---------- host ----------
    function hostInit() {
      const ps = A().lobby();
      const deck = newDeck(), hands = {}, names = {}, order = ps.map((p) => p.login);
      ps.forEach((p) => { names[p.login] = p.name; hands[p.login] = deck.splice(0, 7); });
      let top; do { top = deck.shift(); if (top === "wf") deck.push(top); } while (top === "wf");
      hostPriv = { deck, hands, discard: [top] };
      const st = { order, names, counts: counts(), top, color: isWild(top) ? "r" : top[0], dir: 1, turn: 0, pend: 0, drawn: null, uno: null, phase: "play", winner: null, log: "", sid: 1 };
      // The first card can act like it was just played (skip/reverse/+2 on the first player).
      if (top[1] === "s") st.turn = step(st, 1);
      else if (top[1] === "r") { st.dir = -1; if (order.length === 2) st.turn = step(st, 1); else st.turn = order.length - 1; }
      else if (top[1] === "d") st.pend = 2;
      setTimeout(sendHands, 50);
      return st;
    }
    function counts() { const c = {}; for (const l in hostPriv.hands) c[l] = hostPriv.hands[l].length; return c; }
    function step(st, n) { const L2 = st.order.length; return ((st.turn + st.dir * n) % L2 + L2) % L2; }
    function sendHand(l) {
      const h = hostPriv.hands[l];
      if (l === me()) { hand = h.slice(); paintHand(); } else A().send({ to: l, un: "hand", cards: h });
    }
    function sendHands() { if (hostPriv) for (const l in hostPriv.hands) sendHand(l); }
    function drawCards(l, n) {
      const P = hostPriv;
      for (let i = 0; i < n; i++) {
        if (!P.deck.length) { const top = P.discard.pop(); P.deck = G.shuffle(P.discard.map((c) => c)); P.discard = [top]; if (!P.deck.length) break; }
        P.hands[l].push(P.deck.shift());
      }
    }
    function nextAlive(st) { st.turn = step(st, 1); }

    function onMsg(msg) {
      if (!msg || !msg.un) return;
      if (msg.un === "hand" && !A().isHost()) { hand = (msg.cards || []).slice(); paintHand(); return; }
      if (!A().isHost() || !hostPriv) return;
      const st = JSON.parse(JSON.stringify(A().ACT.state)), P = hostPriv, who = msg.from;
      if (msg.un === "sync") { sendHand(who); return; }
      if (st.phase !== "play") return;
      const cur = st.order[st.turn];
      if (msg.un === "catch") {
        if (st.uno && st.uno !== who && st.uno in P.hands && P.hands[st.uno].length === 1) {
          const t = st.uno; drawCards(t, 2); st.uno = null; st.counts = counts(); st.log = "catch:" + who + ":" + t; st.sid++; sendHand(t); A().push(st);
        }
        return;
      }
      if (msg.un === "uno") { if (st.uno === who) { st.uno = null; st.log = "uno:" + who; st.sid++; A().push(st); } return; }
      if (who !== cur) return;
      const h = P.hands[who];
      if (msg.un === "draw") {
        if (st.drawn) return;
        if (st.pend > 0) { drawCards(who, st.pend); st.log = "took:" + who + ":" + st.pend; st.pend = 0; st.uno = null; nextAlive(st); }
        else {
          drawCards(who, 1); const c = h[h.length - 1];
          if (c && playable(c, st.top, st.color, 0)) { st.drawn = c; st.log = "drew:" + who; }
          else { st.log = "drew:" + who; st.uno = null; nextAlive(st); }
        }
        st.counts = counts(); st.sid++; sendHand(who); A().push(st); return;
      }
      if (msg.un === "keep") { if (!st.drawn) return; st.drawn = null; st.uno = null; nextAlive(st); st.log = "keep:" + who; st.sid++; A().push(st); return; }
      if (msg.un === "play") {
        const card = String(msg.card), i = h.indexOf(card);
        if (i < 0) return;
        if (st.drawn && st.drawn !== card) return;
        if (!playable(card, st.top, st.color, st.pend)) return;
        let color = card[0]; if (isWild(card)) { color = "rygb".includes(msg.color) && msg.color ? msg.color : "r"; }
        h.splice(i, 1); P.discard.push(card); st.top = card; st.color = color; st.drawn = null; st.uno = null;
        st.log = "play:" + who + ":" + card;
        if (h.length === 0) { st.phase = "done"; st.winner = who; st.counts = counts(); st.sid++; sendHand(who); A().push(st); return; }
        if (h.length === 1) st.uno = who;
        const v = card[1], two = st.order.length === 2;
        if (v === "r") { st.dir *= -1; if (two) st.turn = st.order.indexOf(who); else nextAlive(st); }
        else if (v === "s") { nextAlive(st); nextAlive(st); }
        else if (v === "d") { st.pend += 2; nextAlive(st); }
        else if (v === "f") { st.pend += 4; nextAlive(st); }
        else nextAlive(st);
        st.counts = counts(); st.sid++; sendHand(who); A().push(st);
      }
    }

    // ---------- everyone ----------
    function mount(el) {
      root = el; hand = []; picking = null;
      root.innerHTML = `<div class="gm uno"><div class="gm-head" id="unHead"></div><div class="un-opps" id="unOpps"></div><div class="un-table" id="unTable"></div><div class="un-bar" id="unBar"></div><div class="un-hand" id="unHand"></div></div>`;
      if (!A().isHost()) A().send({ un: "sync" });
      render(A().ACT.state);
    }
    const nm = (s, l) => esc((s.names || {})[l] || l);
    function logText(s) {
      const p = (s.log || "").split(":"), k = p[0];
      if (k === "play") return L(`${nm(s, p[1])} played`, `${nm(s, p[1])} сыграл(а)`);
      if (k === "drew") return L(`${nm(s, p[1])} drew a card`, `${nm(s, p[1])} берёт карту`);
      if (k === "took") return L(`${nm(s, p[1])} drew ${p[2]} cards`, `${nm(s, p[1])} берёт ${p[2]} карт`);
      if (k === "keep") return L(`${nm(s, p[1])} kept the card`, `${nm(s, p[1])} оставил(а) карту`);
      if (k === "uno") return L(`${nm(s, p[1])}: UNO!`, `${nm(s, p[1])}: УНО!`);
      if (k === "catch") return L(`${nm(s, p[1])} caught ${nm(s, p[2])} — draws 2`, `${nm(s, p[1])} поймал(а) ${nm(s, p[2])} — берёт 2`);
      return "";
    }
    function cardHTML(c, extra) {
      const v = c[1], face = { s: "⊘", r: "⇄", d: "+2", w: "★", f: "+4" }[v] || v;
      return `<div class="uc ${c[0] === "w" ? "uw" : "u" + c[0]}${extra || ""}" data-c="${c}"><span class="tl">${face}</span><span class="mid">${face}</span><span class="br">${face}</span></div>`;
    }
    function render(s) {
      if (!root || !s || !s.order) return;
      const who = s.order[s.turn], mine = who === me() && s.phase === "play";
      const head = root.querySelector("#unHead");
      let msg = s.phase === "done" ? L(`${nm(s, s.winner)} wins!`, `Победил(а) ${nm(s, s.winner)}!`) : mine ? (s.drawn ? L("Play the card you drew or keep it", "Сыграйте взятую карту или оставьте её") : s.pend ? L(`Stack a +${s.pend >= 4 && s.top === "wf" ? "4" : "2"} or draw ${s.pend}`, `Побейте или берите ${s.pend}`) : L("Your turn", "Ваш ход")) : L(`${nm(s, who)}'s turn`, `Ходит ${nm(s, who)}`);
      head.innerHTML = `<div class="gm-title"><b>UNO</b> ${s.dir === 1 ? "↻" : "↺"}</div><div class="gm-msg${mine ? " you" : ""}">${msg}</div><div class="gm-sub">${logText(s)}</div>`;
      root.querySelector("#unOpps").innerHTML = s.order.filter((l) => l !== me()).map((l) => `<div class="uo${l === who && s.phase === "play" ? " on" : ""}${s.uno === l ? " alert" : ""}"><span class="uo-n">${nm(s, l)}</span><span class="uo-c">${(s.counts || {})[l] || 0}</span><span class="uo-f">${"▮".repeat(Math.min(7, (s.counts || {})[l] || 0))}</span></div>`).join("");
      const tbl = root.querySelector("#unTable");
      tbl.innerHTML = `<div class="up deck${mine && !s.drawn ? " go" : ""}" id="unDeck"><div class="uc uback"><span class="mid">UNO</span></div>${s.pend ? `<em>+${s.pend}</em>` : ""}</div><div class="up">${cardHTML(s.top, s.top !== lastTop ? " land" : "")}<i class="ucol" style="background:${COL[s.color]}" title="${esc(L(...COLNAME[s.color]))}"></i></div>`;
      lastTop = s.top;
      tbl.querySelector("#unDeck").onclick = () => { if (mine && !s.drawn) A().send({ un: "draw" }); };
      const bar = root.querySelector("#unBar"); bar.innerHTML = "";
      if (s.phase === "done") {
        bar.innerHTML = A().isHost() ? `<button class="gm-btn primary" id="unAgain">${L("Play again", "Сыграть ещё")}</button>` : `<span class="gm-note">${L("Waiting for the host…", "Ждём ведущего…")}</span>`;
        const ag = bar.querySelector("#unAgain"); if (ag) ag.onclick = () => A().push(hostInit());
      } else {
        if (mine && s.drawn) bar.insertAdjacentHTML("beforeend", `<button class="gm-btn" id="unKeep">${L("Keep", "Оставить")}</button>`);
        if (s.uno === me()) bar.insertAdjacentHTML("beforeend", `<button class="gm-btn primary pulse" id="unUno">UNO!</button>`);
        else if (s.uno) bar.insertAdjacentHTML("beforeend", `<button class="gm-btn danger" id="unCatch">${L("Catch " + nm(s, s.uno) + "!", "Поймать " + nm(s, s.uno) + "!")}</button>`);
        const k = bar.querySelector("#unKeep"); if (k) k.onclick = () => A().send({ un: "keep" });
        const u = bar.querySelector("#unUno"); if (u) u.onclick = () => A().send({ un: "uno" });
        const c = bar.querySelector("#unCatch"); if (c) c.onclick = () => A().send({ un: "catch" });
      }
      paintHand();
    }
    function paintHand() {
      if (!root) return;
      const s = S(), box = root.querySelector("#unHand"); if (!box || !s.order) return;
      const mine = myTurn(), sorted = hand.slice().sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
      box.innerHTML = sorted.map((c) => { const ok = mine && (!s.drawn || s.drawn === c) && playable(c, s.top, s.color, s.pend); return cardHTML(c, ok ? " ok" : mine ? " no" : ""); }).join("") || `<span class="gm-note">${s.phase === "done" ? "" : L("No cards", "Нет карт")}</span>`;
      box.querySelectorAll(".uc.ok").forEach((el) => { el.onclick = () => { const c = el.dataset.c; if (isWild(c)) pickColor(c); else A().send({ un: "play", card: c }); }; });
    }
    function pickColor(card) {
      const bar = root.querySelector("#unBar");
      const old = bar.querySelector(".pick"); if (old) old.remove();
      const p = document.createElement("div"); p.className = "pick";
      p.innerHTML = [...("rygb")].map((c) => `<button style="background:${COL[c]}" aria-label="${esc(L(...COLNAME[c]))}" data-k="${c}"></button>`).join("");
      p.onclick = (e) => { const k = e.target.dataset && e.target.dataset.k; if (!k) return; p.remove(); A().send({ un: "play", card, color: k }); };
      bar.appendChild(p);
    }
    function unmount() { root = null; hand = []; hostPriv = null; }
    return { mount, render, onMsg, unmount, hostInit };
  })();
  G.Uno = Uno;
})();
