// Texas Hold'em — blinds, check/call/raise/all-in, flop/turn/river, side pots, showdown.
//
// The host is the dealer: it owns the deck and every hole card, and whispers each player their own two
// cards. The public state carries only what's on the table (board, chips, bets, who folded) plus the
// hole cards of whoever has to show them at showdown — a hand won because everyone else folded is
// never revealed. Cards are ints 0–51: rank = c % 13 + 2 (2..14), suit = floor(c / 13).
(function () {
  const G = window.DialogGames, L = G.L, esc = G.esc, A = G.A;
  const START = 1000, SB = 10, BB = 20, NEXT_MS = 6500;
  const SUITS = "♠♥♦♣", RANKS = "23456789TJQKA";
  const HAND = [["High card", "Старшая карта"], ["Pair", "Пара"], ["Two pair", "Две пары"], ["Three of a kind", "Тройка"], ["Straight", "Стрит"], ["Flush", "Флеш"], ["Full house", "Фулл-хаус"], ["Four of a kind", "Каре"], ["Straight flush", "Стрит-флеш"]];

  // ---- pure logic (also exported for tests) ----
  function score5(cs) {
    const r = cs.map((c) => c % 13 + 2).sort((a, b) => b - a), s0 = (cs[0] / 13) | 0, fl = cs.every((c) => ((c / 13) | 0) === s0);
    let st = 0;
    if (new Set(r).size === 5) { if (r[0] - r[4] === 4) st = r[0]; else if (r.join() === "14,5,4,3,2") st = 5; }
    const cnt = {}; r.forEach((x) => { cnt[x] = (cnt[x] || 0) + 1; });
    const g = Object.keys(cnt).map(Number).sort((a, b) => cnt[b] - cnt[a] || b - a), pat = g.map((x) => cnt[x]).join("");
    let cat, tb;
    if (st && fl) { cat = 8; tb = [st]; } else if (pat === "41") { cat = 7; tb = g; } else if (pat === "32") { cat = 6; tb = g; }
    else if (fl) { cat = 5; tb = r; } else if (st) { cat = 4; tb = [st]; } else if (pat === "311") { cat = 3; tb = g; }
    else if (pat === "221") { cat = 2; tb = g; } else if (pat === "2111") { cat = 1; tb = g; } else { cat = 0; tb = r; }
    let sc = cat; for (let i = 0; i < 5; i++) sc = sc * 15 + (tb[i] || 0);
    return sc;
  }
  function best(cards) { // best 5 of 5..7 cards
    if (cards.length < 5) return -1;
    let b = -1; const n = cards.length;
    for (let a = 0; a < n - 4; a++) for (let c = a + 1; c < n - 3; c++) for (let d = c + 1; d < n - 2; d++) for (let e = d + 1; e < n - 1; e++) for (let f = e + 1; f < n; f++) {
      const s = score5([cards[a], cards[c], cards[d], cards[e], cards[f]]); if (s > b) b = s;
    }
    return b;
  }
  const catOf = (sc) => Math.floor(sc / Math.pow(15, 5));
  // Layered pots: every distinct all-in level makes one pot only the players who covered it can win.
  function makePots(tb, folded) {
    const logins = Object.keys(tb), levels = [...new Set(logins.filter((l) => tb[l] > 0).map((l) => tb[l]))].sort((a, b) => a - b), pots = []; let prev = 0;
    for (const lv of levels) {
      let amt = 0; logins.forEach((l) => { amt += Math.max(0, Math.min(tb[l], lv) - Math.min(tb[l], prev)); });
      const elig = logins.filter((l) => !folded[l] && tb[l] >= lv);
      if (amt > 0) { if (elig.length) pots.push({ amt, elig }); else if (pots.length) pots[pots.length - 1].amt += amt; }
      prev = lv;
    }
    return pots;
  }
  // Pay the pots out; `order` decides who gets the odd chip (first seat left of the dealer wins ties).
  function payout(pots, scores, order) {
    const win = {};
    for (const p of pots) {
      const top = Math.max(...p.elig.map((l) => scores[l])), ws = order.filter((l) => p.elig.includes(l) && scores[l] === top);
      const share = Math.floor(p.amt / ws.length); let odd = p.amt - share * ws.length;
      ws.forEach((l) => { win[l] = (win[l] || 0) + share + (odd-- > 0 ? 1 : 0); });
    }
    return win;
  }
  G.pokerBest = best; G.pokerCat = catOf; G.pokerPots = makePots; G.pokerPayout = payout;

  const Poker = (function () {
    let root, hole = [], priv = null, timer = 0, raiseTo = 0;
    const S = () => A().ACT.state || {};
    const me = () => A().me();
    const nm = (s, l) => esc((s.names || {})[l] || l);
    const cardStr = (c) => RANKS[c % 13] + SUITS[(c / 13) | 0];
    const red = (c) => { const s = (c / 13) | 0; return s === 1 || s === 2; };
    const cardEl = (c, cls) => c == null ? `<div class="pc back ${cls || ""}"></div>` : `<div class="pc ${red(c) ? "red" : ""} ${cls || ""}"><b>${RANKS[c % 13] === "T" ? "10" : RANKS[c % 13]}</b><span>${SUITS[(c / 13) | 0]}</span></div>`;

    // ---------- host ----------
    function hostInit() {
      const ps = A().lobby(), order = ps.map((p) => p.login), names = {}, chips = {};
      ps.forEach((p) => { names[p.login] = p.name; chips[p.login] = START; });
      const st = { order, names, chips, hand: 0, dealer: null, phase: "play", sid: 0 };
      priv = { deck: [], hole: {} };
      return startHand(st);
    }
    function startHand(st) {
      clearTimeout(timer);
      const alive = st.order.filter((l) => st.chips[l] > 0);
      if (alive.length < 2) { st.phase = "done"; st.turn = null; st.winnerLogin = alive[0] || null; st.sid++; return st; }
      st.phase = "play"; st.hand++; st.bet = {}; st.tb = {}; st.folded = {}; st.allin = {}; st.acted = {}; st.shown = {}; st.result = null;
      st.board = []; st.street = 0; st.cur = BB; st.minR = BB;
      st.order.forEach((l) => { st.bet[l] = 0; st.tb[l] = 0; st.folded[l] = st.chips[l] <= 0; st.allin[l] = false; });
      const di = st.dealer ? alive.indexOf(st.dealer) : -1;
      st.dealer = alive[(di + 1) % alive.length];
      const dI = alive.indexOf(st.dealer), heads = alive.length === 2;
      const sbL = heads ? st.dealer : alive[(dI + 1) % alive.length], bbL = alive[(dI + (heads ? 1 : 2)) % alive.length];
      st.sb = sbL; st.bb = bbL;
      const post = (l, amt) => { const a = Math.min(st.chips[l], amt); st.chips[l] -= a; st.bet[l] += a; st.tb[l] += a; if (!st.chips[l]) st.allin[l] = true; };
      post(sbL, SB); post(bbL, BB);
      priv.deck = G.shuffle(Array.from({ length: 52 }, (_, i) => i)); priv.hole = {};
      alive.forEach((l) => { priv.hole[l] = [priv.deck.pop(), priv.deck.pop()]; });
      st.turn = nextToAct(st, bbL);
      st.sid++;
      setTimeout(sendHoles, 60);
      if (st.turn == null) return runOut(st);
      return st;
    }
    function sendHole(l) {
      const h = (priv && priv.hole[l]) || [];
      if (l === me()) { hole = h.slice(); paint(); } else A().send({ to: l, pk: "hole", cards: h });
    }
    function sendHoles() { if (priv) Object.keys(priv.hole).forEach(sendHole); }
    function canAct(st, l) { return !st.folded[l] && !st.allin[l]; }
    function nextToAct(st, from) {
      const n = st.order.length, i0 = st.order.indexOf(from);
      for (let k = 1; k <= n; k++) { const l = st.order[(i0 + k) % n]; if (canAct(st, l)) return l; }
      return null;
    }
    function roundDone(st) {
      const act = st.order.filter((l) => canAct(st, l));
      return act.every((l) => st.acted[l] && st.bet[l] === st.cur);
    }
    function onMsg(msg) {
      if (!msg || !msg.pk) return;
      if (msg.pk === "hole" && !A().isHost()) { hole = (msg.cards || []).slice(); paint(); return; }
      if (!A().isHost() || !priv) return;
      const st = JSON.parse(JSON.stringify(A().ACT.state)), who = msg.from;
      if (msg.pk === "sync") { sendHole(who); return; }
      if (st.phase !== "play") return;
      let l = st.turn;
      if (msg.pk === "kick") { if (who !== A().ACT.host || l == null || l === who) return; msg = { pk: "fold" }; }
      else if (who !== l) return;
      if (l == null) return;
      const need = st.cur - st.bet[l];
      if (msg.pk === "fold") st.folded[l] = true;
      else if (msg.pk === "check") { if (need > 0) return; }
      else if (msg.pk === "call") { const a = Math.min(st.chips[l], need); st.chips[l] -= a; st.bet[l] += a; st.tb[l] += a; if (!st.chips[l]) st.allin[l] = true; }
      else if (msg.pk === "raise") {
        let to = Math.floor(+msg.to); if (!isFinite(to)) return;
        const max = st.chips[l] + st.bet[l];
        if (to >= max) to = max;
        else if (to < st.cur + st.minR) to = Math.min(max, st.cur + st.minR);
        if (to <= st.cur) { const a = Math.min(st.chips[l], need); st.chips[l] -= a; st.bet[l] += a; st.tb[l] += a; if (!st.chips[l]) st.allin[l] = true; }
        else {
          const paid = to - st.bet[l]; st.chips[l] -= paid; st.tb[l] += paid; st.bet[l] = to; if (!st.chips[l]) st.allin[l] = true;
          if (to - st.cur >= st.minR) st.minR = to - st.cur;
          st.cur = to; st.acted = {};
        }
      } else return;
      st.acted[l] = true; st.last = { l, a: msg.pk === "raise" && st.allin[l] ? "allin" : msg.pk };
      const live = st.order.filter((x) => !st.folded[x]);
      if (live.length === 1) { endHand(st, live[0]); return; }
      if (roundDone(st)) { nextStreet(st); return; }
      st.turn = nextToAct(st, l); st.sid++; A().push(st);
    }
    function nextStreet(st) {
      st.order.forEach((l) => { st.bet[l] = 0; });
      st.acted = {}; st.cur = 0; st.minR = BB; st.street++;
      if (st.street === 1) for (let i = 0; i < 3; i++) st.board.push(priv.deck.pop());
      else if (st.street === 2 || st.street === 3) st.board.push(priv.deck.pop());
      if (st.street >= 4) { showdown(st); return; }
      const act = st.order.filter((l) => canAct(st, l));
      if (act.length <= 1) { st.turn = null; A().push(st); setTimeout(() => { const s2 = JSON.parse(JSON.stringify(A().ACT.state)); if (s2.phase === "play" && s2.turn == null) nextStreet(s2); }, 1100); st.sid++; return; }
      st.turn = nextToAct(st, st.dealer); st.sid++; A().push(st);
    }
    function runOut(st) { st.turn = null; st.sid++; A().push(st); setTimeout(() => { const s2 = JSON.parse(JSON.stringify(A().ACT.state)); if (s2.phase === "play" && s2.turn == null) nextStreet(s2); }, 900); return st; }
    function endHand(st, winner) { // everyone else folded: no showdown, cards stay hidden
      const total = st.order.reduce((a, l) => a + st.tb[l], 0);
      st.chips[winner] += total;
      st.result = { lines: [{ l: winner, amt: total, hand: null }], folded: true };
      finish(st);
    }
    function showdown(st) {
      const contenders = st.order.filter((l) => !st.folded[l]), scores = {};
      contenders.forEach((l) => { st.shown[l] = priv.hole[l]; scores[l] = best(priv.hole[l].concat(st.board)); });
      const pots = makePots(st.tb, st.folded), di = st.order.indexOf(st.dealer);
      const seatOrder = st.order.map((_, i) => st.order[(di + 1 + i) % st.order.length]);
      const win = payout(pots, scores, seatOrder);
      st.result = { lines: Object.keys(win).map((l) => ({ l, amt: win[l], hand: catOf(scores[l]) })), folded: false };
      Object.keys(win).forEach((l) => { st.chips[l] += win[l]; });
      finish(st);
    }
    function finish(st) {
      st.phase = "showdown"; st.turn = null; st.bet = {}; st.order.forEach((l) => { st.bet[l] = 0; st.tb[l] = st.tb[l]; }); st.sid++;
      A().push(st);
      timer = setTimeout(() => { const s2 = JSON.parse(JSON.stringify(A().ACT.state)); if (s2.phase !== "showdown") return; A().push(startHand(s2)); }, NEXT_MS);
    }

    // ---------- everyone ----------
    function mount(el) {
      root = el; hole = []; raiseTo = 0;
      root.innerHTML = `<div class="gm pk"><div class="gm-head" id="pkHead"></div><div class="pk-seats" id="pkSeats"></div><div class="pk-board" id="pkBoard"></div><div class="pk-me" id="pkMe"></div><div class="pk-act" id="pkAct"></div></div>`;
      if (!A().isHost()) A().send({ pk: "sync" });
      render(A().ACT.state);
    }
    const pot = (s) => (s.order || []).reduce((a, l) => a + ((s.tb || {})[l] || 0), 0);
    function render(s) { if (!root || !s || !s.order) return; paint(); }
    function paint() {
      const s = S(); if (!root || !s.order) return;
      const mine = s.turn === me() && s.phase === "play";
      const streets = [["Pre-flop", "Префлоп"], ["Flop", "Флоп"], ["Turn", "Тёрн"], ["River", "Ривер"]];
      let msg;
      if (s.phase === "done") msg = L(`${nm(s, s.winnerLogin)} takes it all!`, `${nm(s, s.winnerLogin)} забирает всё!`);
      else if (s.phase === "showdown") msg = s.result && s.result.lines.map((r) => `${nm(s, r.l)} +${r.amt}${r.hand != null ? " · " + L(...HAND[r.hand]) : ""}`).join(" | ");
      else if (mine) msg = L("Your move", "Ваш ход");
      else if (s.turn) msg = L(`${nm(s, s.turn)} is thinking…`, `${nm(s, s.turn)} думает…`);
      else msg = L("Dealing…", "Раздача…");
      root.querySelector("#pkHead").innerHTML = `<div class="gm-title"><b>${L("Hold'em", "Холдем")}</b> · ${L("hand", "раздача")} ${s.hand || 0} · ${L(...streets[Math.min(3, s.street || 0)])} · ${L("blinds", "блайнды")} ${SB}/${BB}</div><div class="gm-msg${mine ? " you" : ""}">${msg || ""}</div>`;
      root.querySelector("#pkSeats").innerHTML = s.order.map((l) => {
        const out = (s.chips[l] || 0) <= 0 && !(s.tb && s.tb[l]), fold = s.folded && s.folded[l] && !out, sh = s.shown && s.shown[l];
        const badge = (l === s.dealer ? "<i>D</i>" : "") + (l === s.sb ? "<i>SB</i>" : "") + (l === s.bb ? "<i>BB</i>" : "");
        const won = s.phase === "showdown" && s.result && s.result.lines.some((r) => r.l === l);
        return `<div class="ps${l === s.turn ? " on" : ""}${fold ? " fold" : ""}${out ? " out" : ""}${won ? " won" : ""}"><div class="ps-n">${nm(s, l)}${l === me() ? " ★" : ""}${badge}</div><div class="ps-c">${s.chips[l]}${s.allin && s.allin[l] ? ` <em>${L("all-in", "олл-ин")}</em>` : ""}</div>` +
          `<div class="ps-b">${s.bet && s.bet[l] ? "▸ " + s.bet[l] : fold ? L("folded", "пас") : out ? L("out", "вылет") : ""}</div>` +
          (sh ? `<div class="ps-h">${sh.map((c) => cardEl(c, "sm")).join("")}</div>` : (!fold && !out && s.phase !== "done" && l !== me() ? `<div class="ps-h">${cardEl(null, "sm")}${cardEl(null, "sm")}</div>` : "")) + `</div>`;
      }).join("");
      const b = (s.board || []).slice(); const slots = [];
      for (let i = 0; i < 5; i++) slots.push(i < b.length ? cardEl(b[i], "deal") : `<div class="pc empty"></div>`);
      root.querySelector("#pkBoard").innerHTML = `<div class="pk-pot">${L("Pot", "Банк")}: <b>${pot(s)}</b></div><div class="pk-cards">${slots.join("")}</div>`;
      const meBox = root.querySelector("#pkMe");
      const inHand = s.folded && !s.folded[me()] && s.phase !== "done";
      let strength = "";
      if (hole.length === 2 && inHand && (s.board || []).length >= 3) strength = `<span class="pk-str">${L(...HAND[catOf(best(hole.concat(s.board)))])}</span>`;
      meBox.innerHTML = hole.length && s.phase !== "done" ? `<div class="pk-hole${s.folded && s.folded[me()] ? " fold" : ""}">${hole.map((c) => cardEl(c)).join("")}</div>${strength}` : "";
      actions(s, mine);
    }
    function actions(s, mine) {
      const bar = root.querySelector("#pkAct"); bar.innerHTML = "";
      if (s.phase === "done") { if (A().isHost()) { bar.innerHTML = `<button class="gm-btn primary" id="pkAgain">${L("New game", "Новая игра")}</button>`; bar.querySelector("#pkAgain").onclick = () => A().push(hostInit()); } return; }
      if (s.phase === "showdown") { bar.innerHTML = `<span class="gm-note">${L("Next hand starts shortly…", "Следующая раздача скоро…")}</span>`; return; }
      const l = me(), need = s.cur - (s.bet[l] || 0), chips = s.chips[l] || 0;
      if (!mine) {
        if (A().isHost() && s.turn && s.turn !== l) { bar.innerHTML = `<button class="gm-btn" id="pkKick">${L("Fold for " + nm(s, s.turn), "Сбросить за " + nm(s, s.turn))}</button>`; bar.querySelector("#pkKick").onclick = () => A().send({ pk: "kick" }); }
        return;
      }
      const min = Math.min(chips + (s.bet[l] || 0), s.cur + s.minR), max = chips + (s.bet[l] || 0);
      if (!raiseTo || raiseTo < min || raiseTo > max) raiseTo = min;
      const canRaise = max > s.cur;
      bar.innerHTML = `<div class="pk-btns"><button class="gm-btn danger" id="pkFold">${L("Fold", "Пас")}</button>` +
        (need > 0 ? `<button class="gm-btn" id="pkCall">${need >= chips ? L("Call all-in", "Колл олл-ин") + " " + chips : L("Call", "Колл") + " " + need}</button>` : `<button class="gm-btn" id="pkCheck">${L("Check", "Чек")}</button>`) +
        (canRaise ? `<button class="gm-btn primary" id="pkRaise">${raiseTo >= max ? L("All-in", "Олл-ин") : (s.cur ? L("Raise to", "Рейз до") : L("Bet", "Ставка")) + " " + raiseTo}</button>` : "") + `</div>` +
        (canRaise && max > min ? `<div class="pk-rs"><input type="range" id="pkSl" min="${min}" max="${max}" step="${SB}" value="${raiseTo}"><div class="pk-pre"><button data-v="${min}">Min</button><button data-v="${Math.round((s.cur + pot(s)) / 2)}">½</button><button data-v="${s.cur + pot(s)}">Pot</button><button data-v="${max}">${L("All-in", "Олл-ин")}</button></div></div>` : "");
      const go = (m) => { raiseTo = 0; A().send(m); };
      bar.querySelector("#pkFold").onclick = () => go({ pk: "fold" });
      const c = bar.querySelector("#pkCall"); if (c) c.onclick = () => go({ pk: "call" });
      const k = bar.querySelector("#pkCheck"); if (k) k.onclick = () => go({ pk: "check" });
      const r = bar.querySelector("#pkRaise"); if (r) r.onclick = () => go({ pk: "raise", to: raiseTo });
      const sl = bar.querySelector("#pkSl");
      const setR = (v) => { raiseTo = Math.max(min, Math.min(max, Math.round(v))); if (sl) sl.value = raiseTo; if (r) r.textContent = raiseTo >= max ? L("All-in", "Олл-ин") : (s.cur ? L("Raise to", "Рейз до") : L("Bet", "Ставка")) + " " + raiseTo; };
      if (sl) sl.oninput = () => setR(+sl.value);
      bar.querySelectorAll(".pk-pre button").forEach((x) => { x.onclick = () => setR(+x.dataset.v); });
    }
    function unmount() { clearTimeout(timer); root = null; hole = []; priv = null; }
    return { mount, render, onMsg, unmount, hostInit };
  })();
  G.Poker = Poker;
})();
