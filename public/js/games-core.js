// Shared bits for the call games (golf, uno, poker). Each game lives in its own file and registers
// itself on window.DialogGames; activities.js owns the shell, the socket and the host/guest wiring and
// hands every game a small context through window.__act:
//   ACT   – { kind, host, hostName, state }        (the current session)
//   send  – send({...})                            (anyone → everyone; the server stamps msg.from)
//   push  – host only: publish a new shared state
//   isHost(), lobby(), me()
// Text is bilingual right here (en/ru) so a game is one self-contained file.
(function () {
  const G = (window.DialogGames = window.DialogGames || {});
  const lang = () => ((window.getLang && window.getLang()) === "ru" ? "ru" : "en");
  G.L = (en, ru) => (lang() === "ru" ? ru : en);
  G.esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  G.A = () => window.__act;
  G.shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  G.PLAYER_COLORS = ["#00ff5a", "#4cc9f0", "#ff5d8f", "#ffd23f", "#b388ff", "#ff9a3c", "#7bffd9", "#f4f4f4"];
  // A small "who is who" chip row, used by every game's header.
  G.chip = (name, color, on, extra) =>
    `<span class="gm-chip${on ? " on" : ""}"><i style="background:${color}"></i>${G.esc(name)}${extra ? ` <b>${extra}</b>` : ""}</span>`;
  // Resize a canvas to its box at device resolution; returns {w,h,dpr} in CSS pixels.
  G.fitCanvas = (cv, ratio) => {
    const box = cv.parentElement, dpr = Math.min(2, window.devicePixelRatio || 1);
    let w = box.clientWidth, h = box.clientHeight;
    if (ratio) { if (w / h > ratio) w = h * ratio; else h = w / ratio; }
    w = Math.max(200, Math.floor(w)); h = Math.max(120, Math.floor(h));
    cv.style.width = w + "px"; cv.style.height = h + "px";
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    return { w, h, dpr };
  };
})();
