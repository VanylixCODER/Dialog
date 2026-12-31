const socket = io();
// Signed-in browsers prove who they are with their own key (js/device-key.js).
socket.on("prove", (n, cb) => window.DialogKey?.answer(n).then(cb, () => {}));
socket.on("connect_error", (e) => { if (e.message === "prove") Promise.resolve(window.DialogKey?.prove()).then((ok) => (ok ? socket.connect() : location.reload()), () => setTimeout(() => socket.connect(), 3000)); });
const $ = (id) => document.getElementById(id);

// Capture ?invite=<code> from URL на самом раннем этапе (до login-flow). Function declaration hoisting
// позволяет вызвать readInviteFromUrl() здесь, пока она объявлена ниже в файле. Если уже залогинены,
// redeem подхватит enterApp(). Если нет — код сохранится в sessionStorage и будет подхвачен после
// логина/регистрации. Без этого IIFE весь URL-invite-флоу немой.
(function () { try { readInviteFromUrl(); readThemeFromUrl(); } catch {} })();


function debounce(fn, ms) {
  let t;
  return function () {
    const args = arguments, ctx = this;
    clearTimeout(t);
    t = setTimeout(() => fn.apply(ctx, args), ms);
  };
}

// ---- Live preview wiring for the custom-theme editor ----
// Bound once: typing in #ctCss re-wraps the CSS via wrapCssInScope under .ct-preview-scope
// and injects into a dedicated <style id="ct-live-preview">. Debounced so we don't thrash
// on every keystroke while still feeling live.
// ---------- Состояние ----------
// The session secret lives in an HttpOnly cookie the page cannot read; `token` is
// only a client-side "signed in" flag (see the cookie migration).
let token = null;
// Native shells (Electron / Android WebView) load a single trusted origin under
// the strict CSP, so a Bearer fallback there is safe — and it means the apps
// can't be locked out if their webview ever drops the session cookie. On the WEB
// this stays null forever: cookie only, nothing secret in storage.
const IS_NATIVE = !!(window.Android || window.dialogDesktop) || /DialogApp|Electron/i.test(navigator.userAgent || "");
let authToken = null;
if (IS_NATIVE) { try { authToken = localStorage.getItem("dialog_token") || null; } catch {} }
else { try { localStorage.removeItem("dialog_token"); } catch {} }  // web: never persist a token
let profile = null, myName = "";
let myRoom = "", curKind = "dm", curTitle = "", activeKey = "";
let avaVer = Date.now();
let myStatus = "online", myDesc = "", myActivity = "";
const chats = new Map();             // key -> {key,type,name,login,id,last,ts,unread,pinned}
let chatTypeFilter = "all";          // "all" | "dm" | "group"
let chatOrder = [];                  // manual drag order (keys), from localStorage
try { const o = JSON.parse(localStorage.getItem("dialog_chat_order") || "[]"); if (Array.isArray(o)) chatOrder = o; } catch {}
let clCollapsed = localStorage.getItem("dialog_cl_collapsed") === "1";
let clW = Math.max(296, Math.min(520, parseInt(localStorage.getItem("dialog_cl_w") || "340", 10) || 340));
const peers = new Map();             // socketId -> {name, login}
const presence = new Map();          // login -> 'online'|'dnd'|'offline'
const relations = { friends: [], blocked: [], sent: [], incoming: [] };
const blocked = new Set(), blockedBy = new Set();
const clearedChats = new Map(); // room -> timestamp (ms)
try { const c = JSON.parse(localStorage.getItem("clearedChats") || "{}"); for (const [k, v] of Object.entries(c)) clearedChats.set(k, v); } catch {}
function persistCleared() { localStorage.setItem("clearedChats", JSON.stringify(Object.fromEntries(clearedChats))); }
const isDnd = () => myStatus === "dnd";

// ---------- Звуки (WebAudio) ----------
let audioCtx = null;
function ensureAudioCtx() { if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} } if (audioCtx && audioCtx.state === "suspended") audioCtx.resume(); return audioCtx; }
function beep(freq, dur, vol = 0.05) {
  const ctx = ensureAudioCtx(); if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = freq; o.type = "sine"; g.gain.value = vol;
  o.connect(g); g.connect(ctx.destination); o.start();
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur); o.stop(ctx.currentTime + dur);
}
function beepSeq(notes) { let dt = 0; notes.forEach(([f, d, v]) => { setTimeout(() => beep(f, d, v ?? 0.05), dt); dt += d * 900; }); }

// Every UI sound is a named slot. A file in public/src/sounds/ named after the slot
// (mic_off.mp3, ringtone.ogg, …) replaces the built-in tone; slots without a file keep the
// synth. The server lists the folder (/src/sounds/manifest.json). One-shots are decoded once
// into AudioBuffers so they start on the next audio frame instead of after a fetch.
const SOUND_DIR = "/src/sounds/";
const soundUrls = new Map();   // slot -> url
const soundBufs = new Map();   // slot -> decoded AudioBuffer
const LOOPED_SLOTS = new Set(["ringtone", "ringback"]);   // played through <audio loop>, not decoded
const soundManifest = fetch(SOUND_DIR + "manifest.json", { cache: "no-cache" })
  .then((r) => r.json())
  .then(({ files }) => { for (const f of files || []) { const slot = f.replace(/\.[^.]+$/, "").toLowerCase(); if (!soundUrls.has(slot)) soundUrls.set(slot, SOUND_DIR + f); } })
  .catch(() => {});
let soundsDecoding = null;
function preloadSounds() {
  if (soundsDecoding) return soundsDecoding;
  soundsDecoding = soundManifest.then(() => {
    const ctx = ensureAudioCtx(); if (!ctx) return;
    return Promise.all([...soundUrls].filter(([slot]) => !LOOPED_SLOTS.has(slot)).map(async ([slot, url]) => {
      try { soundBufs.set(slot, await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer())); } catch {}
    }));
  });
  return soundsDecoding;
}
const _soundLast = new Map();
function playSound(slot, fallback, vol = 0.8) {
  const now = performance.now();
  if (now - (_soundLast.get(slot) || 0) < 120) return;   // a burst (3 peers joining at once) → one chime
  _soundLast.set(slot, now);
  const buf = soundBufs.get(slot), ctx = buf && ensureAudioCtx();
  if (!ctx) { if (fallback) fallback(); return; }
  const src = ctx.createBufferSource(), g = ctx.createGain();
  src.buffer = buf; g.gain.value = vol; src.connect(g); g.connect(ctx.destination); src.start();
}
// Per-type volume from Settings → Notifications → Sounds (NT is defined further down; these
// only run later, on events).
const SND_DEFAULT = { volMsg: 0.25, volMention: 0.35, volRing: 0.5, volRingback: 0.25, volCall: 0.4 };
function sndVol(k) { try { const v = NT[k]; return typeof v === "number" ? v : SND_DEFAULT[k]; } catch { return SND_DEFAULT[k]; } }
const inCall = (slot, fb) => () => playSound(slot, fb, sndVol("volCall"));
const sfx = {
  msg: () => playSound("message", () => beep(660, 0.12), sndVol("volMsg")),
  mention: () => playSound("mention", () => beep(880, 0.18), sndVol("volMention")),
  start: inCall("call_start", () => beepSeq([[440, 0.1], [660, 0.1], [880, 0.13]])),
  end: inCall("call_end", () => beepSeq([[523, 0.12], [330, 0.18]])),
  join: inCall("user_join", () => beepSeq([[523, 0.09], [784, 0.12]])),
  leave: inCall("user_leave", () => beepSeq([[784, 0.09], [415, 0.13]])),
  mute: inCall("mic_off", () => beep(300, 0.07)),
  unmute: inCall("mic_on", () => beep(560, 0.07)),
  deafen: inCall("deafen_on", () => beepSeq([[440, 0.07], [262, 0.1]])),
  undeafen: inCall("deafen_off", () => beepSeq([[262, 0.07], [440, 0.1]])),
  camOn: inCall("camera_on", null),      // silent unless a file is provided
  camOff: inCall("camera_off", null),
  screenOn: inCall("screen_start", () => beepSeq([[587, 0.07], [880, 0.1]])),
  screenOff: inCall("screen_stop", () => beepSeq([[880, 0.07], [587, 0.1]])),
};
// Message sound gate: the open-chat toggle and "quiet during a call" (mentions always ping).
function msgSoundAllowed(openChat) {
  try { if (openChat && NT.sndOpenChat === false) return false; if (NT.sndQuietInCall && call.active) return false; } catch {}
  return true;
}

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const motionOff = () => reduceMotion.matches || document.body.classList.contains("motion-off");

// Per-theme msg SFX hook (currently uniform for all built-in themes).
function msgSfxForTheme() { return sfx.msg; }
document.addEventListener("pointerdown", () => { ensureAudioCtx(); preloadSounds(); }, { once: true });

// ---- Wallpaper (global + per-chat background images) ----
// BSAV: хранилище — localStorage. Один глобальный dataURL + map chatKey→dataURL
// для per-chat overrides. Resolution: per-chat > global > null (тема по умолчанию).
// Cap 2 MB raw (~2.7 MB base64) — фактор 1.36x для localStorage budget; там же
// живут token, profile, ringtone, до 50 DM чатов. Превышение лимита ловим в UI:
// показываем i18n error в .form-error, файл просто не сохраняем.
const BG_MAX_BYTES = 2 * 1024 * 1024;
const BG_GLOBAL_KEY = "dialog_bg_global";
const BG_PER_CHAT_KEY = "dialog_bg_per_chat";
function getGlobalBg() { try { const v = localStorage.getItem(BG_GLOBAL_KEY); return v && v.startsWith("data:") ? v : null; } catch { return null; } }
// Общий детектор quota-exceeded: разные браузеры называют ошибку по-разному —
// Firefox использует `name === "QuotaExceededError"`, WebKit `code === 22`, Safari
// (iOS) исторически кидал `code === 1014` для QUOTA_EXCEEDED_ERR. Если не эта ошибка
// — пробрасываем дальше (это либо наш баг, либо недоступность storage, не проглатываем).
function isQuotaError(e) { return e && (e.name === "QuotaExceededError" || e.code === 22 || e.code === 1014); }
// Булль возврата: `true` — запись прошла (или был удалён), `false` — quota exceeded.
// Старый silent try/catch проглатывал quota-ошибки — обои «сохранялись» в UI, исчезали
// после reload. Caller теперь показывает локализованную "bg_quota" ошибку в .form-error.
function setGlobalBg(dataUrl) {
  try { if (dataUrl) localStorage.setItem(BG_GLOBAL_KEY, dataUrl); else localStorage.removeItem(BG_GLOBAL_KEY); return true; }
  catch (e) { if (isQuotaError(e)) return false; throw e; }
}
function getBgPerChatMap() { try { const raw = localStorage.getItem(BG_PER_CHAT_KEY); return raw ? JSON.parse(raw) : {}; } catch { return {}; } }
function setBgPerChatMap(map) {
  try { localStorage.setItem(BG_PER_CHAT_KEY, JSON.stringify(map || {})); return true; }
  catch (e) { if (isQuotaError(e)) return false; throw e; }
}
function getChatBg(chatKey) { return chatKey ? (getBgPerChatMap()[chatKey] || null) : null; }
function setChatBg(chatKey, dataUrl) {
  if (!chatKey) return true;
  const map = getBgPerChatMap();
  if (dataUrl) map[chatKey] = dataUrl; else delete map[chatKey];
  return setBgPerChatMap(map);
}
function resolveBgForChat(chatKey) {
  const per = getChatBg(chatKey);
  if (per && per.startsWith("data:")) return per;
  const glob = getGlobalBg();
  if (glob && glob.startsWith("data:")) return glob;
  const theme = document.body.dataset.theme;
  if (theme === "aero") return "/src/aerobg.png";
  if (theme && theme !== "matrix" && theme !== "flashbang") return "/src/DefaultBG.png";   // Flashbang: plain paper
  return null;
}
// Применяем wallpaper на уровне .chat (= #chatPane): при активном чате достаём URL
// из resolveBg, кладём в CSS custom property + добавляем .has-wallpaper. При отсутствии
// чата (empty state / log outs) — снимаем оба. Также обновляем статус-строки в
// открытых настроечных UI (Settings → Themes + chat-bg modal) — текст мог устареть.
function applyWallpaper() {
  const cp = $("chatPane");
  if (!cp) return;
  const url = myRoom ? resolveBgForChat(myRoom) : null;
  if (url) {
    // URL-escape кавычек (теоретически dataURL содержит base64 без них, но безопаснее).
    cp.style.setProperty("--chat-wallpaper-url", "url(\"" + url.replace(/"/g, "%22") + "\")");
    cp.classList.add("has-wallpaper");
    cp.classList.toggle("wp-default", url === "/src/DefaultBG.png");   // light themes tone the stock pattern down
  } else {
    cp.style.removeProperty("--chat-wallpaper-url");
    cp.classList.remove("has-wallpaper", "wp-default");
  }
  refreshBgStatusTexts();
}
// Обновить «status: global/per-chat/none» подписи в обоих местах: Settings секция и
// chat-bg modal. Используется И после изменения apply (upload/clear), И из langchange
// листенера ниже чтобы при переключении языка цифры переводились на лету.
function refreshBgStatusTexts() {
  const gEl = $("bgGlobalStatus");
  if (gEl) { const hasG = !!getGlobalBg(); const k = hasG ? "bg_status_global" : "bg_status_none"; gEl.dataset.i18n = k; gEl.textContent = t(k); }
  // Скрываем "Use global" если глобального фона нет — иначе клик просто снимает per-chat
  // override и откатывает к теме по дефолту (а не «использует глобальный»), что misleading.
  // "Remove" остаётся видимым — clearing override семантически валиден в любом случае.
  const useGlobalBtn = $("cbgUseGlobalBtn");
  if (useGlobalBtn) useGlobalBtn.classList.toggle("hidden", !getGlobalBg());
  const m = $("chatBgModal"); const cEl = $("cbgStatus");
  if (cEl && m && m.dataset.chatkey) {
    const per = getChatBg(m.dataset.chatkey);
    const hasPB = !!(per && per.startsWith("data:"));
    const hasG = !!getGlobalBg();
    let k;
    if (hasPB) k = "bg_status_per_chat";
    else if (hasG) k = "bg_per_chat_use_global_help";
    else k = "bg_status_none";
    cEl.textContent = t(k);
  }
}
// Превью-thumbnails (если картинка загружена) — в обеих UI локациях.
function renderBgPreviews() {
  const globalP = $("bgGlobalPreview"); if (globalP) {
    globalP.innerHTML = "";
    const u = getGlobalBg();
    if (u) { const img = document.createElement("img"); img.src = u; globalP.appendChild(img); }
    // Явный класс вместо `:not(:empty)` — последний ломается от любого whitespace внутри
    // блока, который легко залетает через VS Code "format on save" / prettier-html.
    globalP.classList.toggle("has-img", !!u);
  }
  const chatP = $("cbgPreview"); const m = $("chatBgModal");
  if (chatP && m && m.dataset.chatkey) {
    chatP.innerHTML = "";
    const u = resolveBgForChat(m.dataset.chatkey);
    if (u) { const img = document.createElement("img"); img.src = u; chatP.appendChild(img); }
    chatP.classList.toggle("has-img", !!u);
  }
}
// Глобальная фон-секция (Settings → Themes): wire кнопок и загрузку файла.
$("bgChooseGlobal") && ($("bgChooseGlobal").onclick = () => $("bgFileGlobal")?.click());
$("bgFileGlobal") && $("bgFileGlobal").addEventListener("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  const err = $("bgGlobalError"); if (err) err.textContent = "";
  if (f.size > BG_MAX_BYTES) { if (err) err.textContent = t("bg_too_big"); e.target.value = ""; return; }
  e.target.value = "";
  compressImage(f, 2560, 0.8).then(readAsDataUrl).then((url) => {
    if (!setGlobalBg(url)) { if (err) err.textContent = t("bg_quota"); return; }
    renderBgPreviews(); applyWallpaper();
  }, () => { if (err) err.textContent = "Read error"; });
});
$("bgRemoveGlobal") && ($("bgRemoveGlobal").onclick = () => { setGlobalBg(null); renderBgPreviews(); applyWallpaper(); });

// Per-chat wallpaper modal: open/close + file upload + удалить override + сбросить на глобальный.
// modal.dataset.chatkey хранит текущий ключ комнаты (chatKey) — ставим при open, чистим при close.
function openChatBgModal() {
  if (!myRoom) return;
  const m = $("chatBgModal"); if (!m) return;
  m.dataset.chatkey = myRoom;
  renderBgPreviews(); refreshBgStatusTexts(); m.classList.remove("hidden");
}
function closeChatBgModal() {
  const m = $("chatBgModal"); if (m) { m.removeAttribute("data-chatkey"); m.classList.add("hidden"); }
}
$("cbgCloseBtn") && ($("cbgCloseBtn").onclick = closeChatBgModal);
$("chatBgModal") && $("chatBgModal").addEventListener("click", (e) => { if (e.target === $("chatBgModal")) closeChatBgModal(); });
// Esc отдельно ловим здесь, чтобы не конфликтовать с существующим Escape-listener на lightbox/createGroupModal
// (каждый modal сам проверяет свою открытость).
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("chatBgModal").classList.contains("hidden")) closeChatBgModal(); });
$("cbgChooseBtn") && ($("cbgChooseBtn").onclick = () => $("bgFileChat")?.click());
$("bgFileChat") && $("bgFileChat").addEventListener("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  const err = $("cbgError"); if (err) err.textContent = "";
  if (f.size > BG_MAX_BYTES) { if (err) err.textContent = t("bg_too_big"); e.target.value = ""; return; }
  const key = $("chatBgModal").dataset.chatkey; if (!key) return;
  e.target.value = "";
  compressImage(f, 2560, 0.8).then(readAsDataUrl).then((url) => {
    if (!setChatBg(key, url)) { if (err) err.textContent = t("bg_quota"); return; }
    renderBgPreviews(); applyWallpaper(); refreshBgStatusTexts();
  }, () => { if (err) err.textContent = "Read error"; });
});
// «Remove» — снимает override для текущего чата. Если глобальный фон задан, chat
// автоматически перейдёт на него (resolveBgForChat). Если глобального нет — уйдёт
// в тему по умолчанию.
$("cbgClearBtn") && ($("cbgClearBtn").onclick = () => {
  const key = $("chatBgModal").dataset.chatkey; if (!key) return;
  setChatBg(key, null); renderBgPreviews(); applyWallpaper(); refreshBgStatusTexts();
});
// «Use global background» — то же действие семантически (снять override). Дублируем
// для UX ясности. Если нет глобального, перейдёт на тему по умолчанию.
$("cbgUseGlobalBtn") && ($("cbgUseGlobalBtn").onclick = () => {
  const key = $("chatBgModal").dataset.chatkey; if (!key) return;
  setChatBg(key, null); renderBgPreviews(); applyWallpaper(); refreshBgStatusTexts();
});
// При смене языка — пере-отрисовать status-строки wallpaper-UI (они написаны напрямую
// через t(), а не через data-i18n, поэтому applyI18n не подхватит).
window.addEventListener("langchange", refreshBgStatusTexts);

// ---------- Темы ----------

// ---------- Темы ----------
// 5 pre-stabilized themes. Matrix — дефолт; legacy "contrast"/"high_contrast" localStorage
// значения мигрируются в "matrix" в applyTheme() ниже. swatch = [accent1, accent2, accent3, bg]
// — 4 цвета для превью-полоски в #themeGrid.
const THEMES = [
  { key: "matrix",    name: "theme_matrix",    desc: "theme_desc_matrix",    swatch: ["#00ff5a", "#88ffaa", "#b6ffd2", "#000000"] },
  { key: "mono",      name: "theme_mono",      desc: "theme_desc_mono",      swatch: ["#ffffff", "#cccccc", "#888888", "#000000"] },
  { key: "flashbang", name: "theme_flashbang", desc: "theme_desc_flashbang", swatch: ["#ff4d00", "#0a0a0a", "#f1f1ef", "#ffffff"] },
  { key: "aero",      name: "theme_aero",      desc: "theme_desc_aero",      swatch: ["#6cbb3c", "#a6e56f", "#2f6015", "#7fb4e6"], beta: true },
];
// Contrast colour for anything painted on the accent (buttons, active tabs, badges): white
// text on a dark accent, near-black on a light one. Computed from the live --primary-rgb so
// it's correct for every built-in AND custom theme.
function relLumRgb(r, g, b) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); }
function refreshOnAccent() {
  const rgb = getComputedStyle(document.body).getPropertyValue("--primary-rgb").trim();
  let lum = 0.5;
  if (rgb) { const p = rgb.split(",").map((n) => Number(n.trim())); if (p.length === 3 && p.every((x) => !isNaN(x))) lum = relLumRgb(p[0], p[1], p[2]); }
  document.documentElement.style.setProperty("--on-accent", lum > 0.42 ? "#0a1512" : "#ffffff");
  refreshBadgeColor();
}
// Notification pings wear the theme's SECONDARY colour. On a light secondary (white being the
// obvious case) white digits vanish, so the number goes red instead.
function refreshBadgeColor() {
  const cs = getComputedStyle(document.body);
  // User themes publish --secondary-rgb; the built-in palettes carry it as --accent-300.
  const sec = cs.getPropertyValue("--secondary-rgb").trim();
  let p = null;
  if (sec) { const v = sec.split(",").map((n) => Number(n.trim())); if (v.length === 3 && v.every((x) => !isNaN(x))) p = v; }
  if (!p) {
    const raw = cs.getPropertyValue("--accent-300").trim();
    if (raw.startsWith("#")) p = hexToRgb(raw);
    else { const m = raw.match(/\d+/g); if (m && m.length >= 3) p = m.slice(0, 3).map(Number); }
  }
  if (!p) return;
  const root = document.documentElement.style;
  root.setProperty("--badge-bg", `rgb(${p[0]}, ${p[1]}, ${p[2]})`);
  // "Is it white" is a channel test, not a luminance one: a mint green is bright but nowhere
  // near white, and red digits on it would be arbitrary. White (or near-white) → red digits,
  // as asked. Otherwise pick whichever of dark/white the background can actually carry.
  const whiteish = Math.min(p[0], p[1], p[2]) >= 225;
  const lum = relLumRgb(p[0], p[1], p[2]);
  root.setProperty("--badge-fg", whiteish ? "var(--danger)" : lum > 0.55 ? "#0a1512" : "#ffffff");
}
function applyTheme(key, animate = false) {
  // Legacy "contrast"/"high_contrast" and the retired "dracula"/"midnight" → matrix (migration
  // for users with old localStorage); unknown keys → matrix. Custom themes no longer exist.
  if (["contrast", "high_contrast", "dracula", "midnight"].includes(key)) key = "matrix";
  else if (!THEMES.find((x) => x.key === key)) key = "matrix";
  const swap = () => {
    document.body.dataset.theme = key;
    try { localStorage.setItem("dialog_theme", key); } catch {}
    const grid = $("themeGrid");
    if (grid) grid.querySelectorAll(".theme-opt").forEach((o) => o.classList.toggle("active", o.dataset.theme === key));
    applyThemeDerived(key);
    // Themes can change the default chat wallpaper (e.g. aero → aerobg.png), so repaint
    // the open chat's background immediately instead of waiting for the next chat open.
    try { applyWallpaper(); } catch {}
  };
  // Cross-fade via the View Transitions API: the browser snapshots the old and new page and
  // fades the two pictures on the GPU — ONE style recalc. The old way transitioned 7 colour
  // properties on every element for 450ms (a full-page recalc + repaint each frame, two more
  // to add/remove the class): seconds of frozen UI on a phone with a long chat open.
  // No API (older WebViews) or reduced motion → instant switch.
  if (animate && document.startViewTransition && !motionOff()) document.startViewTransition(swap);
  else swap();
}
// --on-accent / badge colours are derived from the theme's computed palette. Reading that back
// forces a full-page style recalc right after the switch, so the result is remembered per
// built-in theme (it never changes) and applied together with the theme in the same frame.
const THEME_DERIVED_KEY = "dialog_theme_derived_v1";
const themeDerived = (() => { try { return JSON.parse(localStorage.getItem(THEME_DERIVED_KEY) || "{}") || {}; } catch { return {}; } })();
function applyThemeDerived(key) {
  const root = document.documentElement.style, d = themeDerived[key];
  if (d) { root.setProperty("--on-accent", d.on); root.setProperty("--badge-bg", d.bb); root.setProperty("--badge-fg", d.bf); return; }
  refreshOnAccent();
  themeDerived[key] = { on: root.getPropertyValue("--on-accent"), bb: root.getPropertyValue("--badge-bg"), bf: root.getPropertyValue("--badge-fg") };
  try { localStorage.setItem(THEME_DERIVED_KEY, JSON.stringify(themeDerived)); } catch {}
}

// ---------- User themes (Theme Studio + Workshop) ----------
// A user theme is a set of tokens; applying it injects a <style> that overrides the
// CSS variables (+ a few rules) scoped to body[data-theme="user"], loads its Google Font,
// and paints its background. Fully separate from the built-in data-theme presets.
const DEFAULT_TOKENS = {
  name: "My Theme", primary: "#00ff5a", secondary: "#3df58a", bg: "#000604",
  online: "#3fb950", dnd: "#ff5252", offline: "#6e7681",
  alpha: 0.92, blur: 0, font: "", bgImage: "", border: "", radius: 1,
};
function hexToRgb(hex) {
  hex = String(hex || "").trim().replace("#", "");
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
  const n = parseInt(hex, 16);
  if (isNaN(n) || hex.length !== 6) return [0, 255, 90];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgbStr = (hex) => hexToRgb(hex).join(", ");
function shade(hex, pct) {
  const [r, g, b] = hexToRgb(hex); const f = pct / 100;
  const adj = (c) => Math.max(0, Math.min(255, Math.round(f < 0 ? c * (1 + f) : c + (255 - c) * f)));
  return `rgb(${adj(r)}, ${adj(g)}, ${adj(b)})`;
}
function themeCss(tk) {
  const t = { ...DEFAULT_TOKENS, ...(tk || {}) };
  const p = rgbStr(t.primary);
  const bgRgb = hexToRgb(t.bg);
  const bg = bgRgb.join(", ");
  // Auto-contrast: pick text + surface direction from the background luminance so a light
  // background becomes a proper light theme (dark text) and a dark one a dark theme.
  const lum = (0.2126 * bgRgb[0] + 0.7152 * bgRgb[1] + 0.0722 * bgRgb[2]) / 255;
  const light = lum > 0.55;
  const d = light ? -1 : 1; // raised surfaces get darker on light themes, lighter on dark
  const alpha = Math.max(0.25, Math.min(1, Number(t.alpha)));
  const blur = Math.max(0, Math.min(40, Number(t.blur)));
  const bc = rgbStr(t.border || t.primary);
  const a100 = light ? shade(t.primary, -55) : shade(t.primary, 72);
  const a200 = light ? shade(t.primary, -40) : shade(t.primary, 46);
  const a300 = light ? shade(t.primary, -25) : shade(t.primary, 22);
  const text = light ? "#22262e" : shade(t.primary, 34);
  const textStrong = light ? "#0f1218" : shade(t.primary, 74);
  const textDim = light ? "#6b7280" : shade(t.primary, -18);
  const s = 'body[data-theme="user"]';
  // Roundness (0 = square, 1 = as designed, 2 = extra round). Workshop themes are other people's
  // data, so it's clamped to a number here before it touches CSS.
  const rk = Math.max(0, Math.min(2, Number(t.radius ?? 1) || 0));
  let css = `${s}{
    --rk:${rk};--rc:min(1, calc(${rk} * 3));
    --primary-rgb:${p};
    --accent-100:${a100};--accent-200:${a200};--accent-300:${a300};
    --accent-400:${t.primary};--accent-500:${shade(t.primary, -26)};--accent-600:${shade(t.primary, -46)};
    --text:${text};--text-strong:${textStrong};--text-dim:${textDim};
    --secondary-rgb:${rgbStr(t.secondary)};
    --bg-0:${shade(t.bg, light ? -8 : -34)};--bg-1:${t.bg};--bg-2:${shade(t.bg, d * 6)};--bg-3:${shade(t.bg, d * 12)};--bg-4:${shade(t.bg, d * 20)};
    --border-1:rgba(${bc},.22);--border-2:rgba(${bc},.38);--border-3:rgba(${bc},.6);
    ${t.font ? `font-family:'${t.font.replace(/[^\w \-]/g, "")}', ui-sans-serif, system-ui, sans-serif;` : ""}
  }
  ${s} .st-online{background:${t.online} !important;box-shadow:0 0 0 2px rgba(${hexToRgb(t.online).join(",")},.25) !important;}
  ${s} .st-dnd{background:${t.dnd} !important;}
  ${s} .st-offline{background:${t.offline} !important;opacity:.85;}
  ${s} .msg.me .bubble{border-color:rgba(var(--secondary-rgb),.55);}
  ${s} a{color:rgba(var(--secondary-rgb),1);}`;
  // Light custom themes: the menus/pickers/action bars use hardcoded dark backgrounds
  // in the base CSS — repaint them with theme surfaces so black text stays readable.
  if (light) {
    css += `\n${s} .msg-actions, ${s} .chat-menu, ${s} .account-menu, ${s} .react-picker, ${s} .composer-more, ${s} .emoji-picker, ${s} .gif-panel, ${s} .me-status-menu, ${s} .row-menu, ${s} .msg-menu, ${s} .input-menu{background:var(--bg-1) !important;color:var(--text) !important;border-color:var(--border-2) !important;}`;
  }
  if (alpha < 0.999 || blur > 0) {
    const surf = ".chatlist, .chat-head, .composer, .settings-card, .admin-card, .chat-menu, .account-menu, .call-actions, .cl-head";
    css += `\n${s} :is(${surf}){background-color:rgba(${bg}, ${alpha});${blur ? `backdrop-filter:blur(${blur}px) saturate(130%);-webkit-backdrop-filter:blur(${blur}px) saturate(130%);` : ""}}`;
  }
  if (t.bgImage) {
    const url = String(t.bgImage).replace(/["\\]/g, "");
    css += `\n${s} .messages, ${s} .empty-state{background-image:url("${url}") !important;background-size:cover !important;background-position:center !important;}`;
  }
  return css;
}
function loadThemeFont(font) {
  const clean = String(font || "").replace(/[^\w \-]/g, "").trim();
  let link = document.getElementById("user-theme-font");
  if (!clean) { if (link) link.remove(); return; }
  const href = "https://fonts.googleapis.com/css2?family=" + encodeURIComponent(clean).replace(/%20/g, "+") + ":wght@400;500;600;700&display=swap";
  if (!link) { link = document.createElement("link"); link.id = "user-theme-font"; link.rel = "stylesheet"; document.head.appendChild(link); }
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}
function applyUserTheme(tk, opts = {}) {
  const preview = !!opts.preview;
  const id = preview ? "user-theme-preview" : "user-theme";
  let style = document.getElementById(id);
  if (!style) { style = document.createElement("style"); style.id = id; document.head.appendChild(style); }
  style.textContent = themeCss(tk);
  loadThemeFont(tk.font);
  document.body.dataset.theme = "user";
  if (!preview) {
    const pv = document.getElementById("user-theme-preview"); if (pv) pv.remove();
    try { localStorage.setItem("dialog_user_theme", JSON.stringify(tk)); localStorage.setItem("dialog_theme", "user"); } catch {}
    const grid = $("themeGrid"); if (grid) grid.querySelectorAll(".theme-opt").forEach((o) => o.classList.remove("active"));
  }
  refreshOnAccent();
}
function clearThemePreview() {
  const pv = document.getElementById("user-theme-preview"); if (pv) pv.remove();
  // Restore whatever real theme was active before previewing.
  try { const saved = localStorage.getItem("dialog_theme"); if (saved === "user") { const tk = JSON.parse(localStorage.getItem("dialog_user_theme") || "{}"); applyUserTheme(tk); } else { const st = document.getElementById("user-theme"); if (st) st.remove(); loadThemeFont(""); applyTheme(saved || "matrix"); } } catch {}
}
// Restore theme from localStorage on init WITHOUT triggering the flashbang easter egg.
// Reads the saved key and stamps body[data-theme] directly. Invalid/missing keys leave
// the attribute empty, so :root defaults (matrix-style tokens) apply — same as before
// this fix, except now an actual saved pick keeps across reloads.
// User-facing theme entry. For every theme except flashbang, just applyTheme() directly.
  // For flashbang, open the centered confirmation modal first; only on confirm do we call
  // applyTheme() (which then runs maybeFlashbangEgg() after the 2s timer). loadSavedTheme()
  // still calls applyTheme() directly so init restore never shows the modal.
  function selectTheme(key) {
    if (key === "flashbang") {
      openFlashbangConfirm(() => applyTheme(key, true));
      return;
    }
    applyTheme(key, true);
  }
  // Show the centered flashbang confirm dialog with a "Don't show again" checkbox.
  // Skips the dialog entirely if the user previously checked the box.
  // Closes on: Yes, Cancel, ✕, backdrop click, Escape. Idempotent.
  // Auto-focuses the Yes button so Enter confirms without tabbing.
  const FLASHBANG_CONFIRM_KEY = "dialog_fb_confirm";
  function flashbangConfirmSkipped() {
    try { return localStorage.getItem(FLASHBANG_CONFIRM_KEY) === "1"; } catch { return false; }
  }
  function openFlashbangConfirm(onConfirm) {
    if (flashbangConfirmSkipped()) { if (onConfirm) onConfirm(); return; }
    const m = $("flashbangConfirmModal");
    if (!m) return;
    if (!m.classList.contains("hidden")) return;
    const yesBtn   = $("flashbangConfirmYes");
    const noBtn    = $("flashbangConfirmNo");
    const closeBtn = $("flashbangConfirmClose");
    const cb       = $("flashbangDontShow");
    const onYes  = () => { m.classList.add("hidden"); cleanup(); if (cb && cb.checked) try { localStorage.setItem(FLASHBANG_CONFIRM_KEY, "1"); } catch {} if (onConfirm) onConfirm(); };
    const onNo   = () => { m.classList.add("hidden"); cleanup(); };
    const onKey  = (e) => { if (e.key === "Escape") onNo(); };
    const onBack = (e) => { if (e.target === m) onNo(); };
    function cleanup() {
      if (yesBtn)   yesBtn.removeEventListener("click", onYes);
      if (noBtn)    noBtn.removeEventListener("click", onNo);
      if (closeBtn) closeBtn.removeEventListener("click", onNo);
      document.removeEventListener("keydown", onKey);
      m.removeEventListener("click", onBack);
    }
    m.classList.remove("hidden");
    if (yesBtn)   yesBtn.addEventListener("click", onYes);
    if (noBtn)    noBtn.addEventListener("click", onNo);
    if (closeBtn) closeBtn.addEventListener("click", onNo);
    document.addEventListener("keydown", onKey);
    m.addEventListener("click", onBack);
    if (yesBtn) yesBtn.focus();
  }
    function loadSavedTheme() {
  try {
    const saved = localStorage.getItem("dialog_theme");
    if (saved === "user") {
      const tk = JSON.parse(localStorage.getItem("dialog_user_theme") || "null");
      if (tk) { applyUserTheme(tk); return; }
    }
    if (saved && THEMES.find((x) => x.key === saved)) document.body.dataset.theme = saved;
  } catch {}
}



function renderThemes() {
  const grid = $("themeGrid");
  if (!grid) return;
  grid.querySelectorAll(".theme-opt").forEach((el) => el.remove());
  // Loop var MUST not be `t` — local `t` would shadow window.t() (i18n) and the
  // first `t("theme_" + …)` would throw, leaving the theme grid empty.
  for (const theme of THEMES) {
    const b = document.createElement("button");
    b.className = "theme-opt";
    b.dataset.theme = theme.key;
    b.type = "button";
    b.innerHTML = `<div class="theme-swatch">${theme.swatch.map((c) => `<span style="background:${c}"></span>`).join("")}</div><span class="theme-name">${escapeHtml(window.t("theme_" + theme.key))}${theme.beta ? `<span class="theme-beta">${window.t("beta")}</span>` : ""}</span><span class="theme-desc">${escapeHtml(window.t("theme_desc_" + theme.key))}</span>`;
    b.onclick = () => selectTheme(theme.key);
    grid.appendChild(b);
  }
  // Highlight active
  const active = document.body.dataset.theme;
  grid.querySelectorAll(".theme-opt").forEach((o) => o.classList.toggle("active", o.dataset.theme === active));
}




// ---------- Appearance (Settings → Appearances) ----------
// Glow was removed (kept at 0). Borders now live in the Theme Studio, not here.
// Display preferences (per device): interface size (CSS zoom on the root) and avatar shape.
// Corner roundness is no longer a setting — each theme sets it (AeroDialog is square).
// Interface size is a continuous slider (80–150 %), applied as CSS zoom on <html>. Two things
// zoom doesn't do for us: viewport units scale with it (100dvh became 125 % of the window and
// pushed the composer off-screen) — so every vh/dvh/vw in style.css is divided by --zf — and
// on-screen coordinates (getBoundingClientRect, clientX, innerWidth) are in screen px while a
// style.left inside the zoomed page is multiplied by the zoom — so positions set from screen
// coordinates go through zpos().
const UI_SCALE_MIN = 0.8, UI_SCALE_MAX = 1.5;
let uiZoom = 1;
// Engines before Chrome 128 (older installed apps) give element positions without the zoom, newer
// ones with it. Bring the old ones in line, or menus drift away from their buttons.
(() => {
  const el = document.body.appendChild(document.createElement("div")); el.style.cssText = "position:absolute;width:10px;zoom:2";
  const old = el.getBoundingClientRect().width < 15; el.remove(); if (!old) return;
  const raw = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () { const r = raw.call(this); return uiZoom === 1 ? r : new DOMRect(r.x * uiZoom, r.y * uiZoom, r.width * uiZoom, r.height * uiZoom); };
})();
function zpos(v) { return v / uiZoom; }
// An element's size as it appears ON SCREEN (offsetWidth is in zoomed-page px) — for clamping
// a popover against innerWidth/innerHeight, which are screen px.
const zw = (el) => (el ? el.offsetWidth * uiZoom : 0), zh = (el) => (el ? el.offsetHeight * uiZoom : 0);
const AVA_SHAPES = [["theme", "pref_ava_theme"], ["circle", "pref_ava_circle"], ["rounded", "pref_ava_rounded"], ["square", "pref_ava_square"]];
const uiScale = () => { const v = parseFloat(localStorage.getItem("dialog_ui_scale")); return Number.isFinite(v) ? Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, v)) : 1; };
const avaShape = () => { const v = localStorage.getItem("dialog_ava_shape"); return AVA_SHAPES.some((x) => x[0] === v) ? v : "theme"; };
function applyDisplayPrefs() {
  const z = uiScale(); uiZoom = z;
  document.documentElement.style.zoom = z === 1 ? "" : String(z);
  document.documentElement.style.setProperty("--zf", String(z));
  document.body.classList.remove("ava-circle", "ava-rounded", "ava-square");
  if (avaShape() !== "theme") document.body.classList.add("ava-" + avaShape());
  if (typeof scheduleFsLayout === "function") scheduleFsLayout();
}
function renderChips(boxId, items, cur, onPick) {
  const box = $(boxId); if (!box) return;
  box.innerHTML = "";
  for (const [v, key] of items) {
    const b = document.createElement("button"); b.type = "button"; b.className = "ld-opt" + (v === cur ? " on" : ""); b.textContent = t(key);
    b.onclick = () => { onPick(v); renderDisplayPrefs(); };
    box.appendChild(b);
  }
}
function renderDisplayPrefs() {
  const box = $("prefScaleOpts");
  if (box && !box.querySelector("input")) {
    box.classList.add("pref-scale");
    box.innerHTML = `<span class="ps-end">A</span><input type="range" id="prefScale" min="${UI_SCALE_MIN}" max="${UI_SCALE_MAX}" step="0.05" aria-label="${escapeHtml(t("pref_ui_scale"))}"><span class="ps-end big">A</span><span class="ps-val" id="prefScaleVal"></span><button type="button" class="ld-opt" id="prefScaleReset">${escapeHtml(t("pref_scale_m"))}</button>`;
    const r = $("prefScale");
    // Live while dragging (so you see it), saved when you let go.
    r.oninput = () => { try { localStorage.setItem("dialog_ui_scale", r.value); } catch {} applyDisplayPrefs(); $("prefScaleVal").textContent = Math.round(r.value * 100) + "%"; };
    $("prefScaleReset").onclick = () => { r.value = 1; r.oninput(); };
  }
  if ($("prefScale")) { $("prefScale").value = uiScale(); $("prefScaleVal").textContent = Math.round(uiScale() * 100) + "%"; }
  renderChips("prefAvaOpts", AVA_SHAPES, avaShape(), (v) => { try { localStorage.setItem("dialog_ava_shape", v); } catch {} applyDisplayPrefs(); });
}
function applyAppearance() {
  document.documentElement.style.setProperty("--glow-strength", "0");
  document.body.classList.remove("custom-border");
  try { localStorage.removeItem("dialog_ap_corners"); } catch {}   // retired per-device setting
  applyDisplayPrefs();
}
function initAppearanceControls() {
  renderBootSpeed();
  const subtabs = $("apSubtabs");
  if (subtabs) subtabs.querySelectorAll(".settings-subtab").forEach((b) => b.onclick = () => {
    subtabs.querySelectorAll(".settings-subtab").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".ap-subpane").forEach((p) => p.classList.toggle("active", p.dataset.apsubpane === b.dataset.apsub));
  });
  renderDisplayPrefs();
  const cv = $("apCallViz");
  if (cv) { cv.checked = callVizOn(); cv.onchange = () => localStorage.setItem("dialog_ap_callviz", cv.checked ? "on" : "off"); }
  renderFavThemes();
}
// Favorite themes (installed from the Workshop) — stored client-side, shown in the Themes subtab.
function getFavThemes() { try { return JSON.parse(localStorage.getItem("dialog_fav_themes") || "[]"); } catch { return []; } }
function addFavTheme(name, tokens) {
  if (!tokens) return;
  const favs = getFavThemes();
  if (favs.some((f) => f.name === name)) return;
  favs.push({ name: name || "Theme", tokens });
  localStorage.setItem("dialog_fav_themes", JSON.stringify(favs.slice(-24)));
  renderFavThemes();
}
function renderFavThemes() {
  const box = $("favThemes"); if (!box) return;
  const favs = getFavThemes();
  const title = $("favTitle"); if (title) title.classList.toggle("hidden", !favs.length);
  box.innerHTML = favs.map((f, i) => {
    const tk = f.tokens || {};
    const sw = [tk.primary || "#00ff5a", tk.secondary || "#3df58a", tk.bg || "#000604", tk.online || "#3fb950"];
    return `<button class="theme-opt fav-opt" data-fav="${i}" type="button"><div class="theme-swatch">${sw.map((c) => `<span style="background:${escapeHtml(String(c))}"></span>`).join("")}</div><span class="theme-name">${escapeHtml(f.name)}</span><span class="fav-remove" data-favdel="${i}" title="Remove">✕</span></button>`;
  }).join("");
  box.querySelectorAll(".fav-opt").forEach((el) => el.onclick = (e) => {
    const del = e.target.closest(".fav-remove");
    if (del) { const favs2 = getFavThemes(); favs2.splice(Number(del.dataset.favdel), 1); localStorage.setItem("dialog_fav_themes", JSON.stringify(favs2)); renderFavThemes(); return; }
    const f = getFavThemes()[Number(el.dataset.fav)]; if (f) applyUserTheme({ ...DEFAULT_TOKENS, ...f.tokens });
  });
}

// ---------- Язык ----------
function initLang() {
  const v = window.getLang();
  const sel = $("settingsLang");
  if (sel) { sel.value = v; sel.onchange = () => window.setLang(sel.value); }
  applyI18n();
}
window.addEventListener("langchange", () => {
  const sel = $("settingsLang");
  if (sel) sel.value = window.getLang();
  renderChatList($("searchInput").value);
  applyI18n(document.querySelector('[data-pane="themes"]'));
  setIcons();   // re-localize the [data-tip] tooltip pills (call bar etc.) — they were stale in the startup language
  updateSettingsHeadTitle(); // keep the mobile detail header title in the new language
  updateCallButton();
  pushState();
});

// ---------- API ----------
async function api(path, body, method = "POST") {
  const res = await fetch(path, { method, headers: { "Content-Type": "application/json", ...(authToken ? { Authorization: "Bearer " + authToken } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { ok: res.ok, data: await res.json().catch(() => ({})) };
}

// ---------- Аутентификация ----------
// ── Auth terminal ────────────────────────────────────────────────────────────
// The terminal is a SECOND way to fill the same form: each row owns a real input
// bound to the matching field on the left, so typing in either updates both. The
// form is always authoritative and works alone — the terminal can be closed, and
// on phones it is not rendered at all.
const AUTH_MODES = {
  login: { cmd: "login", fields: [["Username", "login"], ["Password", "password", true]] },
  register: { cmd: "signup", fields: [["Display name", "name"], ["Username", "login"], ["Email", "email"], ["Password", "password", true], ["Repeat Password", "password2", true]] },
  forgot: { cmd: "recover", fields: [["Email", "email"]] }
};
let authMode = "login", termBusy = false;
function activeAuthForm() { return authMode === "register" ? $("registerForm") : authMode === "forgot" ? $("forgotForm") : $("loginForm"); }

// Rebuild the rows. Only called when the mode changes — re-rendering on every
// keystroke would blow away focus and the caret position mid-word.
function buildTerminal() {
  const box = $("termLines"); if (!box) return;
  const m = AUTH_MODES[authMode]; if (!m) return;
  const cmdEl = $("termCmd"), titleEl = $("termTitleCmd");
  if (cmdEl) cmdEl.textContent = m.cmd;
  if (titleEl) titleEl.textContent = m.cmd;
  // Labels are padded to a common width so the values line up in a column.
  const pad = Math.max(...m.fields.map(([l]) => l.length));
  box.innerHTML = "";
  for (const [label, name, mask] of m.fields) {
    const row = document.createElement("div");
    row.className = "tl";
    const lab = document.createElement("span");
    lab.className = "tlab";
    lab.textContent = "~$: " + label + ": " + " ".repeat(pad - label.length + 1);
    const inp = document.createElement("input");
    inp.type = mask ? "password" : "text";
    inp.autocomplete = "off"; inp.spellcheck = false;
    inp.dataset.field = name;
    row.appendChild(lab); row.appendChild(inp);
    box.appendChild(row);
  }
  wireTerminalInputs();
  syncTerminal();
}

// terminal → form. The form's own listeners then run, so validation, the mirror
// and everything else behaves exactly as if the user typed on the left.
function wireTerminalInputs() {
  const form = activeAuthForm(); if (!form) return;
  $("termLines").querySelectorAll("input").forEach((inp) => {
    inp.oninput = () => {
      const el = form.elements[inp.dataset.field];
      if (el && el.value !== inp.value) { el.value = inp.value; el.dispatchEvent(new Event("input", { bubbles: true })); }
    };
    inp.onkeydown = (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (typeof form.requestSubmit === "function") form.requestSubmit(); else form.onsubmit(new Event("submit"));
    };
  });
}

// form → terminal (values only; never touches the DOM structure or focus).
function syncTerminal() {
  if (termBusy) return;
  const box = $("termLines"); if (!box) return;
  const form = activeAuthForm(); if (!form) return;
  box.querySelectorAll("input").forEach((inp) => {
    const el = form.elements[inp.dataset.field];
    const v = el ? el.value : "";
    if (document.activeElement !== inp && inp.value !== v) inp.value = v;
  });
}
function updateTerminal() { syncTerminal(); }
function setAuthMode(mode) { authMode = mode; buildTerminal(); }

function wireAuthMirror() {
  if (wireAuthMirror._done) return; wireAuthMirror._done = true;
  ["loginForm", "registerForm", "forgotForm"].forEach((fid) => {
    const f = $(fid); if (!f) return;
    f.querySelectorAll("input").forEach((inp) => inp.addEventListener("input", syncTerminal));
  });
  buildTerminal();
  wireTerminalWindow();
  wireEyeToggles();
}

// ── Terminal window chrome: drag, minimise/close, maximise, reopen ──
function wireTerminalWindow() {
  if (wireTerminalWindow._done) return; wireTerminalWindow._done = true;
  const win = $("authTerminal"), bar = $("termBar"), open = $("termOpen");
  if (!win || !bar) return;
  let pos = { x: 0, y: 0 }, drag = null;

  bar.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button") || win.classList.contains("maxed")) return;
    drag = { x: e.clientX, y: e.clientY, ox: pos.x, oy: pos.y };
    bar.classList.add("dragging");
    bar.setPointerCapture && bar.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  addEventListener("pointermove", (e) => {
    if (!drag) return;
    pos = { x: drag.ox + (e.clientX - drag.x), y: drag.oy + (e.clientY - drag.y) };
    win.style.transform = "translate(" + pos.x + "px," + pos.y + "px)";
  });
  addEventListener("pointerup", () => { drag = null; bar.classList.remove("dragging"); });

  // Closing and opening are sequenced, not snapped: the window scales away into
  // the corner where the chip appears, and only then does the column glide to the
  // middle. Reopening runs it backwards. Feels like a document, not a div.
  const stage = document.querySelector(".auth-stage");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const hide = () => {
    if (win.classList.contains("hidden") || win.dataset.busy) return;
    win.dataset.busy = "1";
    win.classList.remove("maxed");
    const settle = () => {
      win.classList.add("hidden");
      win.classList.remove("closing");
      win.style.transform = "";          // drop any drag offset while it is away
      stage && stage.classList.add("solo");
      open && open.classList.remove("hidden");
      delete win.dataset.busy;
    };
    if (reduced) return settle();
    win.classList.add("closing");
    let done = false;
    const once = () => { if (done) return; done = true; settle(); };
    win.addEventListener("animationend", once, { once: true });
    setTimeout(once, 600);               // never strand the window if the event is missed
  };

  const show = () => {
    if (!win.classList.contains("hidden") || win.dataset.busy) return;
    pos = { x: 0, y: 0 };
    stage && stage.classList.remove("solo");
    open && open.classList.add("hidden");
    win.classList.remove("hidden", "closing");
    // restart the open animation even if the node never left the DOM
    win.style.animation = "none"; void win.offsetWidth; win.style.animation = "";
  };

  $("termMin") && ($("termMin").onclick = hide);
  $("termClose") && ($("termClose").onclick = hide);
  $("termMax") && ($("termMax").onclick = () => {
    win.classList.toggle("maxed");
    if (!win.classList.contains("maxed")) win.style.transform = "translate(" + pos.x + "px," + pos.y + "px)";
    else win.style.transform = "";
  });
  open && (open.onclick = show);
}

// Show/hide password toggles — wires every .toggle-eye once (login + profile).
function wireEyeToggles() {
  document.querySelectorAll(".toggle-eye").forEach((btn) => {
    if (btn._wired) return; btn._wired = true;
    btn.innerHTML = window.ICON.eye;
    btn.onclick = () => {
      const inp = btn.parentElement.querySelector("input");
      const reveal = inp.type === "password";
      inp.type = reveal ? "text" : "password";
      btn.innerHTML = reveal ? window.ICON.eyeOff : window.ICON.eye;
    };
  });
}
// ── Change password (profile) — needs current password, 3-day cooldown ──
const PW_COOLDOWN_MS = 3 * 24 * 3600 * 1000;
function refreshPwCooldown() {
  const btn = $("pwSaveBtn"), msg = $("pwMsg"); if (!btn || !msg) return;
  const last = (profile && Number(profile.pwChangedAt)) || 0;
  const until = last + PW_COOLDOWN_MS;
  if (last && Date.now() < until) {
    btn.disabled = true;
    if (msg.className.indexOf("ok") === -1) { msg.className = "form-error"; msg.textContent = t("pw_cooldown", { date: new Date(until).toLocaleDateString() }); }
  } else {
    btn.disabled = false;
    if (msg.className.indexOf("ok") === -1) msg.textContent = "";
  }
}
$("pwSaveBtn") && ($("pwSaveBtn").onclick = async () => {
  const msg = $("pwMsg"); msg.className = "form-error";
  const cur = $("pwCurrent").value, n1 = $("pwNew").value, n2 = $("pwNew2").value;
  if (n1.length < 6) { msg.textContent = t("err_pass_short"); return; }
  if (n1 !== n2) { msg.textContent = t("err_pass_mismatch"); return; }
  const { ok, data } = await api("/api/account/password", { current: cur, password: n1 });
  if (!ok) {
    if (data.error === "wrong_current") msg.textContent = t("pw_wrong_current");
    else if (data.error === "cooldown") { profile.pwChangedAt = (data.retryAt || 0) - PW_COOLDOWN_MS; refreshPwCooldown(); }
    else msg.textContent = data.error || t("err_generic");
    return;
  }
  profile.pwChangedAt = data.changedAt || Date.now();
  $("pwCurrent").value = $("pwNew").value = $("pwNew2").value = "";
  msg.className = "form-error ok"; msg.textContent = t("pw_changed");
  refreshPwCooldown();
});
// Cosmetic post-auth sequence in the terminal, then load the app.
// Post-auth sequence: the log area counts down, then the rain starts and the app
// loads. Writes to #termLog, not the field rows — those hold live inputs now.
function playAuthSuccess() {
  termBusy = true;
  const log = $("termLog");
  const done = () => { termBusy = false; enterApp(); };
  if (!log || isMobile()) { done(); return; }   // phones skip the terminal cutscene and go straight in
  const who = (activeAuthForm().elements.login || {}).value || (authMode === "register" ? "newuser" : "guest");
  const head = authMode === "register"
    ? "~$: creating account " + who + " …\n~$: keypair generated · stored locally"
    : "~$: authenticating " + who + " …\n~$: key exchange … ok";
  log.textContent = head;
  const at = (ms, text) => setTimeout(() => { log.textContent = text; }, ms);
  at(700,  head + "\n\nSUCCESS! Logging in 3...");
  at(1600, head + "\n\nSUCCESS! Logging in 3... 2..");
  at(2500, head + "\n\nSUCCESS! Logging in 3... 2.. 1.");
  setTimeout(() => {
    log.textContent = head + "\n\nSUCCESS! Logging in 3... 2.. 1.\n~$: session established";
    if (window.DialogRain) window.DialogRain.reveal();   // only once you are through
  }, 3400);
  // The screen recedes rather than blinking out — the handoff a desktop makes
  // when it finishes unlocking. enterApp() runs as it finishes.
  setTimeout(() => { const l = $("login"); if (l) l.classList.add("handoff"); }, 4000);
  setTimeout(done, 4600);
}

document.querySelectorAll(".auth-tab").forEach((tab) => tab.onclick = () => {
  document.querySelectorAll(".auth-tab").forEach((x) => x.classList.toggle("active", x === tab));
  $("loginForm").classList.toggle("hidden", tab.dataset.mode !== "login");
  $("registerForm").classList.toggle("hidden", tab.dataset.mode !== "register");
  $("forgotForm").classList.add("hidden");
  setAuthMode(tab.dataset.mode);
});
// Map the account-email error codes to the current UI language. The server sends
// codes, never prose — it has no idea which language the caller reads.
function emailErr(data) {
  const code = data && data.error;
  if (code === "cooldown") return t("acc_email_cooldown", { date: new Date(data.retryAt).toLocaleDateString() });
  if (code === "same_email") return t("acc_email_same");
  if (code === "bad_email") return t("err_bad_email");
  if (code === "email_taken") return t("err_email_taken");
  return code || t("err_generic");
}
// Register/reset codes → localized text (auth.js and the reset route return
// codes now, not prose, so the language is chosen here).
function regErr(code) {
  const map = { bad_login: "err_bad_login", pass_short: "err_pass_short", bad_email: "err_bad_email",
    login_taken: "err_login_taken", email_taken: "err_email_taken" };
  if (code === "too_many_accounts") return t("acct_limit", { n: MAX_ACCOUNTS });
  return map[code] ? t(map[code]) : (code || t("err_register_failed"));
}
// Map server auth error codes to the current UI language.
function authErr(code) {
  if (!code) return t("err_login_failed");
  if (code === "bad_credentials") return t("err_login_failed");
  if (code === "too_many_accounts") return t("acct_limit", { n: MAX_ACCOUNTS });
  if (String(code).startsWith("account_banned")) {
    // "account_banned[:reason]" — guideline codes render localized, free text shows as typed.
    const raw = String(code).slice("account_banned".length + 1);
    if (!raw) return t("account_banned");
    const known = ["ban_spam", "ban_harassment", "ban_nsfw", "ban_scam", "ban_evasion", "ban_illegal", "ban_underage"];
    return t("account_banned") + " — " + (known.includes(raw) ? t(raw) : raw);
  }
  if (String(code).startsWith("report_banned:")) {
    const until = Number(String(code).split(":")[1]) || 0;
    return t("report_banned_until", { date: new Date(until).toLocaleString() });
  }
  return code; // already-localized or unknown — show as-is
}
$("loginForm").onsubmit = async (e) => {
  e.preventDefault(); const f = e.target;
  const codeEl = $("loginCode");
  const body = { login: f.login.value.trim(), password: f.password.value };
  if (codeEl && !codeEl.parentElement.classList.contains("hidden")) body.code = codeEl.value.trim();
  const { ok, data } = await api("/api/login", body);
  if (!ok) {
    // The account has 2FA on: reveal the code field and let them submit again. The password is
    // already verified server-side at this point, so this is a second step, not a retry.
    if (data.error === "totp_required" || data.error === "totp_invalid") {
      const wrap = $("loginCodeWrap");
      if (wrap) { wrap.classList.remove("hidden"); codeEl.value = ""; codeEl.focus(); }
      $("loginError").textContent = data.error === "totp_invalid" ? t("twofa_bad_code") : t("twofa_login_hint");
      return;
    }
    $("loginError").textContent = authErr(data.error); return;
  }
  onAuth(data);
};
$("registerForm").onsubmit = async (e) => {
  e.preventDefault(); const f = e.target;
  if (f.password.value !== f.password2.value) { $("registerError").textContent = t("err_pass_mismatch"); return; }
  const { ok, data } = await api("/api/register", { name: f.name.value.trim(), login: f.login.value.trim(), email: f.email.value.trim(), password: f.password.value });
  if (!ok) { $("registerError").textContent = regErr(data && data.error); return; }
  onAuth(data);
};
// Forgot password — reveal the email form, POST /api/forgot (server always 200).
$("forgotLink") && ($("forgotLink").onclick = () => { $("loginForm").classList.add("hidden"); $("forgotForm").classList.remove("hidden"); $("forgotMsg").className = "form-error"; $("forgotMsg").textContent = ""; setAuthMode("forgot"); });
$("forgotBack") && ($("forgotBack").onclick = () => { $("forgotForm").classList.add("hidden"); $("loginForm").classList.remove("hidden"); setAuthMode("login"); });
$("forgotForm") && ($("forgotForm").onsubmit = async (e) => {
  e.preventDefault();
  await api("/api/forgot", { email: e.target.email.value.trim() });
  $("forgotMsg").className = "form-error ok"; $("forgotMsg").textContent = t("forgot_sent");
});
// Language switch (en / ru) on the login screen.
(function initLangSwitch() {
  const sw = $("langSwitch"); if (!sw) return;
  const mark = () => sw.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.lang === (window.getLang ? getLang() : "en")));
  sw.querySelectorAll("button").forEach((b) => b.onclick = () => { if (window.setLang) setLang(b.dataset.lang); mark(); updateTerminal(); });
  mark();
})();
function onAuth({ token: tk, profile: p }) {
  token = "1"; profile = p;
  if (IS_NATIVE && tk) { authToken = tk; try { localStorage.setItem("dialog_token", tk); } catch {} }
  rememberAccount(p, tk);
  stopBootHints(); playAuthSuccess();
}

// ---------- Multi-account (switch account, max 2 per device) ----------
const MAX_ACCOUNTS = 5;
let addingAccount = false;
// Raw store: {login,name} on web; {login,name,token} on native (the token lets a
// shell switch accounts even if cookies are dropped). getAccounts() returns
// names only for the menu; getAccountsRaw() is native-internal.
function getAccountsRaw() { try { return JSON.parse(localStorage.getItem("dialog_accounts") || "[]"); } catch { return []; } }
function getAccounts() { return getAccountsRaw().map((x) => ({ login: x.login, name: x.name })); }
function saveAccounts(a) { localStorage.setItem("dialog_accounts", JSON.stringify(a.slice(0, MAX_ACCOUNTS))); }
function rememberAccount(p, tk) {
  if (!p) return;
  let a = getAccountsRaw().filter((x) => x.login !== p.login);
  // Web stores names only (nothing secret in storage). Native also keeps the
  // token so account switching survives a dropped cookie.
  a.unshift(IS_NATIVE && tk ? { login: p.login, name: p.name, token: tk } : { login: p.login, name: p.name });
  saveAccounts(a);
}
async function switchToAccount(login) {
  if (profile && login === profile.login) return;
  if (IS_NATIVE) {
    const acc = getAccountsRaw().find((x) => x.login === login);
    if (acc && acc.token) { authToken = acc.token; try { localStorage.setItem("dialog_token", acc.token); } catch {} }
    else { authToken = null; try { localStorage.removeItem("dialog_token"); } catch {} }   // the old account's token must not speak for this one
    api("/api/session/activate", { login }).finally(() => location.reload());  // set cookie too, belt-and-braces
    return;
  }
  // Web: the server flips the active-account cookie (works because this browser
  // is already signed into that account).
  const { ok } = await api("/api/session/activate", { login });
  if (ok) location.reload(); else { notify(t("err_generic")); renderAccountMenu(); }
}
async function signOutAccount(login) {
  await api("/api/session/signout", { login });
  saveAccounts(getAccountsRaw().filter((x) => x.login !== login));
  if (profile && login === profile.login) {
    if (IS_NATIVE) {
      const next = getAccountsRaw()[0];
      if (next && next.token) { authToken = next.token; try { localStorage.setItem("dialog_token", next.token); } catch {} }
      else { authToken = null; try { localStorage.removeItem("dialog_token"); } catch {} }
    }
    location.reload();
  } else renderAccountMenu();
}
function beginAddAccount() {
  if (getAccounts().length >= MAX_ACCOUNTS) { notify(t("acct_limit", { n: MAX_ACCOUNTS })); return; }
  sessionStorage.setItem("dialog_add_account", "1");
  location.reload();
}
// Small popover listing stored accounts + "Add account".
function renderAccountMenu() {
  let menu = $("accountMenu");
  if (!menu) { menu = document.createElement("div"); menu.id = "accountMenu"; menu.className = "chat-menu account-menu hidden"; document.body.appendChild(menu); }
  const accs = getAccounts();
  menu.innerHTML = "";
  const head = document.createElement("div"); head.className = "acct-head"; head.textContent = t("switch_account"); menu.appendChild(head);
  for (const a of accs) {
    const isActive = profile && a.login === profile.login;
    const row = document.createElement("div"); row.className = "acct-row" + (isActive ? " active" : "");
    row.innerHTML = `<div class="avatar acct-av" data-login="${escapeHtml(a.login)}"><img src="${avaUrl(a.login)}" data-fallback="remove">${initials(a.name || a.login)}</div>`
      + `<div class="acct-meta"><span class="acct-name">${escapeHtml(a.name || a.login)}</span><span class="acct-login">@${escapeHtml(a.login)}</span></div>`
      + `<div class="acct-side">${isActive ? `<span class="acct-cur">${t("acct_current")}</span>` : ""}<button class="acct-out" title="${t("btn_logout")}">${window.ICON.logout || "✕"}</button></div>`;
    row.querySelector(".acct-out").onclick = (e) => { e.stopPropagation(); signOutAccount(a.login); };
    if (!isActive) row.onclick = () => switchToAccount(a.login);
    menu.appendChild(row);
  }
  // Saved messages: a note-to-self chat. It belongs with "my account" things rather than the
  // contact list, where it would sort around like a normal conversation.
  const saved = document.createElement("button"); saved.className = "acct-add";
  saved.innerHTML = (window.ICON.bookmark || "★") + "<span>" + t("saved_messages") + "</span>";
  saved.onclick = () => { closeAccountMenu(); openSavedMessages(); };
  menu.appendChild(saved);
  if (accs.length < MAX_ACCOUNTS) {
    const add = document.createElement("button"); add.className = "acct-add";
    add.innerHTML = (window.ICON.plus || "+") + "<span>" + t("add_account") + "</span>";
    add.onclick = () => { closeAccountMenu(); beginAddAccount(); };
    menu.appendChild(add);
  } else {
    const note = document.createElement("div"); note.className = "acct-limit-note"; note.textContent = t("acct_limit", { n: MAX_ACCOUNTS });
    menu.appendChild(note);
  }
  return menu;
}
function closeAccountMenu() { const m = $("accountMenu"); if (m) m.classList.add("hidden"); }
function toggleAccountMenu() {
  const menu = renderAccountMenu();
  const btn = $("accountBtn");
  if (!menu.classList.contains("hidden")) { menu.classList.add("hidden"); return; }
  menu.classList.remove("hidden");
  menu._openedAt = Date.now();
  const r = btn.getBoundingClientRect();
  const mw = zw(menu) || 240;
  menu.style.top = zpos((r.bottom + 6)) + "px";
  menu.style.left = zpos(Math.max(8, Math.min(r.left, innerWidth - mw - 8))) + "px";
}
$("accountBtn") && ($("accountBtn").onclick = (e) => { e.stopPropagation(); toggleAccountMenu(); });
$("addAcctBack") && ($("addAcctBack").onclick = () => { sessionStorage.removeItem("dialog_add_account"); location.reload(); });
document.addEventListener("click", (e) => {
  const m = $("accountMenu"); if (!m || m.classList.contains("hidden")) return;
  if (Date.now() - (m._openedAt || 0) < 300) return;
  if (!e.target.closest("#accountMenu") && !e.target.closest("#accountBtn")) m.classList.add("hidden");
});

// ── Email reminder (secure account / verify) ──────────────────────────────
function maybeShowEmailNag() {
  if (!profile || profile.nagDismissed) return;
  if (profile.email && profile.emailVerified) return; // fully set up
  if (Date.now() < Number(localStorage.getItem("dialog_email_nag_snooze") || 0)) return; // "remind later"
  const unverified = !!profile.email && !profile.emailVerified;
  $("emailNagTitle").textContent = unverified ? t("email_verify_title") : t("email_nag_title");
  $("emailNagBody").textContent = unverified ? t("email_verify_body", { email: profile.email }) : t("email_nag_body");
  $("emailNagInput").classList.toggle("hidden", unverified);
  $("emailNagInput").value = "";
  $("emailNagSave").textContent = unverified ? t("email_resend") : t("email_nag_save");
  $("emailNagMsg").className = "form-error"; $("emailNagMsg").textContent = "";
  $("emailNagDontShow").checked = false;
  $("emailNagModal").classList.remove("hidden");
}
$("emailNagForm") && ($("emailNagForm").onsubmit = async (e) => {
  e.preventDefault();
  const msg = $("emailNagMsg"); msg.className = "form-error";
  if (profile.email && !profile.emailVerified) {          // resend verification
    const { ok, data } = await api("/api/account/resend-verify", {});
    if (ok && data.alreadyVerified) { profile.emailVerified = true; $("emailNagModal").classList.add("hidden"); return; }
    msg.className = ok ? "form-error ok" : "form-error"; msg.textContent = ok ? t("email_resent") : (data && data.error) || t("err_generic");
    return;
  }
  const email = ($("emailNagInput").value || "").trim();     // add email
  const { ok, data } = await api("/api/account/email", { email });
  if (!ok) { msg.textContent = emailErr(data); return; }
  profile.email = data.email; profile.emailVerified = false;
  msg.className = "form-error ok"; msg.textContent = t("email_link_sent");
  setTimeout(() => $("emailNagModal").classList.add("hidden"), 1600);
});
$("emailNagLater") && ($("emailNagLater").onclick = () => { localStorage.setItem("dialog_email_nag_snooze", String(Date.now() + 24 * 3600 * 1000)); $("emailNagModal").classList.add("hidden"); });
$("emailNagDontShow") && ($("emailNagDontShow").onchange = async (e) => { if (e.target.checked) { await api("/api/account/dismiss-nag", {}); profile.nagDismissed = true; $("emailNagModal").classList.add("hidden"); } });
function showLogin() {
  $("loginLoading").classList.add("hidden");
  $("loginAuth").classList.remove("hidden");
  // Coming back (sign out, add account) must start from a clean stage.
  $("login").classList.remove("handoff");
  const stage = document.querySelector(".auth-stage"); if (stage) stage.classList.remove("solo");
  const chip = $("termOpen"); if (chip) chip.classList.add("hidden");
  const term = $("authTerminal"); if (term) term.classList.remove("hidden", "closing", "maxed");
  wireAuthMirror();
  updateTerminal();
  try {
    if (localStorage.getItem("dialog_banned")) {
      localStorage.removeItem("dialog_banned");
      const err = $("loginError"); if (err) { err.textContent = t("account_banned"); err.style.color = "#ff5a5a"; }
    }
  } catch {}
}
async function checkSession() {
  // Save the current URL route before any auth redirect — so after login we can
  // jump straight to the intended DM/group instead of staring at the empty app.
  const route = window.parsePath ? parsePath() : { lang: null, login: null, groupId: null };
  if (route.login || route.groupId) sessionStorage.setItem("dialog_route", JSON.stringify(route));
  // "Add account" was requested: show the login screen even though a session
  // exists — the previous account stays stored so you can return or switch back.
  if (sessionStorage.getItem("dialog_add_account")) {
    sessionStorage.removeItem("dialog_add_account");
    addingAccount = true;
    showLogin();
    const back = $("addAcctBack"); if (back && getAccounts().length) back.classList.remove("hidden");
    return;
  }
  const { ok, data } = await api("/api/me", null, "GET");
  if (ok) { token = "1"; profile = data.profile; enterApp(); } else { token = null; if (IS_NATIVE) { authToken = null; try { localStorage.removeItem("dialog_token"); } catch {} } showLogin(); }
}

function enterApp() {
  rememberAccount(profile); // keep the active account listed in the switcher (name only)
  myName = profile.name; myStatus = profile.status || "online"; myDesc = profile.description || ""; myActivity = profile.activity || "";
  presence.set(profile.login, myStatus === "invisible" ? "offline" : myStatus);
  $("login").classList.add("hidden"); $("app").classList.remove("hidden");
  applyChatListChrome();   // restore collapsed / resized sidebar
  loadPendingWarnings();   // a warning issued while offline still has to land
  registerE2eKey();        // publish this device's public key for Secret DMs
  $("myName").textContent = myName; setMyAvatar(); renderMeStatus();
  const adminBtn = $("adminBtn"); if (adminBtn) adminBtn.classList.toggle("hidden", !profile.admin);
  // The socket may have connected before login (no session cookie on that
  // handshake). Reconnect so the handshake carries the cookie; the connect
  // handler then emits identify. Returning visits already had the cookie, but a
  // single path is simpler and the reconnect is cheap.
  try { socket.disconnect(); } catch {}
  socket.connect();
  socket.emit("identify", IS_NATIVE && authToken ? { token: authToken, login: profile?.login } : {});   // web: handshake cookie; native: token fallback
  applyBackgroundMode(); // native Android: keep the socket alive in the background
  requestFcmToken();     // native Android: fetch + register the FCM push token
  loadDevicePrefs();
  loadStoredChats(); loadGroups(); loadRelations(); renderChatList();
  refreshPresence(); // начальный снимок присутствия для DM/друзей; дальше клиент держится за socket «presence» ивенты — 25-сек poll убран, иначе он ре-фетчил /api/avatar моей авы в холодном HTTP-кеше (см. updateDots ниже).
  initPush(); requestMediaPermissions(); syncPushPrefs(); setTimeout(checkForUpdate, 4000);
  setTimeout(maybeShowEmailNag, 1200); // gentle email reminder after the app settles
  // Если пользователь пришёл по ?invite= ссылке (код лежит в sessionStorage), redeem'им сейчас —
  // это первая пост-логин точка где есть валидный Authorization для /api/groups/redeem.
  redeemStoredInvite();
  // Initial URL route (DM/group from path) — runs after chats/groups are loaded.
  // Prefer a previously saved route (set before auth redirect) over the current URL,
  // so a reload while logged out still opens the right chat after login.
  let route;
  try { route = JSON.parse(sessionStorage.getItem("dialog_route")); } catch {}
  if (!route || (!route.login && !route.groupId)) route = window.parsePath ? parsePath() : { lang: null, login: null, groupId: null };
  sessionStorage.removeItem("dialog_route");
  if (route.lang && window.setLang) window.setLang(route.lang);
  if (route.login && window.openDM) {
    const key = "@dm:" + [profile.login, route.login].sort().join("~");
    const existing = chats.get(key);
    if (existing) openChat(existing);
    else openDM(route.login);
  } else if (route.groupId) {
    const key = "@grp:" + route.groupId;
    const existing = chats.get(key);
    if (existing) openChat(existing);
  }
}
socket.on("connect", () => {
  if (!token) return;
  // The P2P media keeps flowing through a socket blip, but the disconnect took us out of the
  // call server-side — so once we're identified again, step back into it (never re-rings).
  socket.emit("identify", IS_NATIVE && authToken ? { token: authToken, login: profile?.login } : {}, () => {
    if (call.active && call.roomKey) socket.emit("call-join", { title: call.roomTitle, room: call.roomKey, rejoin: true });
  });
  if (myRoom) socket.emit("join", IS_NATIVE && authToken ? { room: myRoom, token: authToken, login: profile?.login } : { room: myRoom });
});
socket.on("auth-error", () => { if (IS_NATIVE) { authToken = null; try { localStorage.removeItem("dialog_token"); } catch {} } location.reload(); });
// Admin kicked this device (or ban): drop just THIS account and reload.
socket.on("force-logout", () => {
  if (NATIVE && NATIVE.keepAlive) { try { NATIVE.keepAlive(false); } catch (e) {} }
  if (profile) saveAccounts(getAccountsRaw().filter((x) => x.login !== profile.login));
  if (IS_NATIVE) { authToken = null; try { localStorage.removeItem("dialog_token"); } catch {} }
  location.reload();
});
socket.on("banned", () => { try { localStorage.setItem("dialog_banned", "1"); } catch {} if (IS_NATIVE) { authToken = null; try { localStorage.removeItem("dialog_token"); } catch {} } location.reload(); });

// ---------- Хранилище чатов (ЛС на сервере + localStorage fallback) ----------
const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k) || "[]"); } catch { return []; } };
const lsSet = (k, v) => localStorage.setItem(k, JSON.stringify(v));
function dmKey(login) { return "@dm:" + [profile.login, login].sort().join("~"); }
// The contact list is fully server-sided: DMs live in `user_dms`, pins in `pinned_chats`.
// No localStorage source of truth — the account's chat list follows it across devices.
let _dmsSynced = false;
let pinnedKeys = new Set();      // authoritative set of pinned chat keys (server-synced)
function applyPins() { for (const c of chats.values()) c.pinned = pinnedKeys.has(c.key); }
function loadStoredChats() {
  loadPins();
  if (!_dmsSynced) { _dmsSynced = true; syncDMsFromServer(); }
}
async function loadPins() {
  const { ok, data } = await api("/api/pins", null, "GET");
  if (ok && Array.isArray(data)) pinnedKeys = new Set(data);
  // One-time migration: older clients kept pins in localStorage. If the server has
  // none yet but we still have the old list, push it up once, then forget it.
  if (ok && pinnedKeys.size === 0) {
    const legacy = lsGet("dialog_pins");
    if (Array.isArray(legacy) && legacy.length) {
      pinnedKeys = new Set(legacy);
      api("/api/pins", { keys: [...pinnedKeys] });
      try { localStorage.removeItem("dialog_pins"); } catch {}
    }
  }
  applyPins();
  renderChatList($("searchInput").value);
}
async function savePins() {
  pinnedKeys = new Set([...chats.values()].filter((c) => c.pinned).map((c) => c.key));
  await api("/api/pins", { keys: [...pinnedKeys] });
}
function upsertChat(c) { const ex = chats.get(c.key); if (ex) { Object.assign(ex, { name: c.name || ex.name, ts: c.ts || ex.ts }); return ex; } chats.set(c.key, c); return c; }
async function syncDMsFromServer() {
  const { ok, data } = await api("/api/dms", null, "GET");
  if (!ok || !Array.isArray(data)) return;
  const localKeys = new Set([...chats.values()].filter((c) => c.type === "dm").map((c) => c.key));
  for (const d of data) {
    if (!localKeys.has(d.key)) chats.set(d.key, repairDM(d));
  }
  _dmsSynced = true;
  applyPins();
  renderChatList($("searchInput").value);
  loadPreviews();
}
async function persistDMs() {
  const dms = [...chats.values()].filter((c) => c.type === "dm").map(repairDM).slice(0, 50);
  await api("/api/dms", { dms });
}
// Fill every row's preview (last message + its time) on load — the list used to stay blank
// until a new message arrived or you opened the chat. Debounced: DMs and groups load separately.
let _previewT = 0;
function loadPreviews() {
  clearTimeout(_previewT);
  _previewT = setTimeout(async () => {
    const rooms = [...chats.keys()]; if (!rooms.length) return;
    const { ok, data } = await api("/api/chat-previews", { rooms });
    if (!ok || !data) return;
    for (const [room, m] of Object.entries(data)) {
      const c = chats.get(room); if (!c || (clearedChats.get(room) || 0) >= m.ts) continue;
      if (!c.ts || m.ts >= c.ts || !c.last) { c.last = preview(m); c.ts = Math.max(c.ts || 0, m.ts); }
    }
    scheduleChatList();
  }, 60);
}
async function loadGroups() {
  const { ok, data } = await api("/api/groups", null, "GET");
  if (!ok) return;
  data.groups.forEach((g) => { const key = "@grp:" + g.id; if (g.nsfw) adultRooms.add(key); if (!chats.has(key)) chats.set(key, { key, type: "group", id: g.id, name: g.name, last: "", ts: 0, unread: 0, pinned: false }); });
  applyPins();
  renderChatList($("searchInput").value);
  loadPreviews();
}
// Mute is stored as { room: untilTs } where 0 = forever. The legacy shape was a plain array of
// room keys, so anything already muted keeps working and gets migrated on the next change.
function mutedMap() {
  const raw = lsGet("dialog_muted");
  if (Array.isArray(raw)) { const o = {}; for (const k of raw) o[k] = 0; return o; }
  return raw && typeof raw === "object" ? raw : {};
}
function isMuted(room) {
  const m = mutedMap()[room];
  if (m === undefined) return false;
  if (!m) return true;                       // 0 → muted until turned back on
  if (Date.now() < m) return true;
  const all = mutedMap(); delete all[room]; lsSet("dialog_muted", all);  // expired → self-heal
  return false;
}
function muteUntil(room, ms) { const all = mutedMap(); all[room] = ms ? Date.now() + ms : 0; lsSet("dialog_muted", all); syncPushPrefs(); }
function unmute(room) { const all = mutedMap(); delete all[room]; lsSet("dialog_muted", all); syncPushPrefs(); }
function toggleMute(room) { if (isMuted(room)) unmute(room); else muteUntil(room, 0); }
// The bell opens a duration menu instead of a blind toggle (muting "for an hour" is the common
// case; muting forever by accident is the annoying one).
function openMuteMenu(anchor, room) {
  let menu = $("muteMenu");
  if (!menu) { menu = document.createElement("div"); menu.id = "muteMenu"; menu.className = "chat-menu hidden"; document.body.appendChild(menu); }
  menu.innerHTML = "";
  const item = (label, fn) => { const b = document.createElement("button"); b.innerHTML = "<span>" + label + "</span>"; b.onclick = () => { menu.classList.add("hidden"); fn(); }; menu.appendChild(b); };
  const refresh = () => { $("muteBtn").innerHTML = isMuted(room) ? window.ICON.bellOff : window.ICON.bell; renderChatList($("searchInput").value); };
  if (isMuted(room)) item(t("unmute"), () => { unmute(room); refresh(); });
  else {
    item(t("mute_15m"), () => { muteUntil(room, 15 * 60000); refresh(); });
    item(t("mute_1h"), () => { muteUntil(room, 3600000); refresh(); });
    item(t("mute_8h"), () => { muteUntil(room, 8 * 3600000); refresh(); });
    item(t("mute_always"), () => { muteUntil(room, 0); refresh(); });
  }
  menu.classList.remove("hidden");
  const r = anchor.getBoundingClientRect();
  menu.style.top = zpos((r.bottom + 4)) + "px";
  menu.style.left = zpos(Math.max(8, Math.min(r.right - (zw(menu) || 180), innerWidth - (zw(menu) || 180) - 8))) + "px";
  menu._openedAt = Date.now();
}
document.addEventListener("click", (e) => {
  const m = $("muteMenu"); if (!m || m.classList.contains("hidden")) return;
  if (Date.now() - (m._openedAt || 0) < 250) return;
  if (!e.target.closest("#muteMenu") && !e.target.closest("#muteBtn")) m.classList.add("hidden");
});

function preview(m) {
  if (!m) return "";
  if (m.type === "text") return m.text;
  if (m.type === "once") return "① " + t(m.mediaName === "video" ? "pv_video" : m.mediaName === "audio" ? "pv_voice" : "pv_photo");
  if (m.type === "e2e") return "🔒 " + t("e2e_message");
  if (m.type === "sticker") return "🩷 " + (m.mediaName || t("pv_sticker"));
  if (m.type === "image" || m.type === "gif") return "🖼 " + t("pv_photo");
  if (m.type === "video") return "🎬 " + t("pv_video");
  if (m.type === "audio") return "🎤 " + t("pv_voice");
  if (m.type === "file") return "📎 " + (m.mediaName || t("pv_file"));
  // System events (call/join/leave) were falling through to the literal "media".
  if (m.type === "call_started") return "📞 " + (m.name ? t("call_started_by", { name: m.name }) : t("call_started"));
  if (m.type === "call_ended")   return "📞 " + t("call_ended");
  if (m.type === "call_missed")  return "📞 " + t("call_missed");
  if (m.type === "join")  return "→ " + (m.name ? m.name + " " : "") + t("joined_chat");
  if (m.type === "leave") return "← " + (m.name ? m.name + " " : "") + t("left_chat");
  return "";
}

// ---------- Статусы доставки / просмотра ----------
function refreshOutgoingStatuses() {
  if (!messagesEl) return;
  messagesEl.querySelectorAll(".msg.me").forEach(statusOf);
}
function statusOf(el) {
  if (!el.classList.contains("me")) return;
  const id = Number(el.dataset.id) || 0;
  const acked = el.dataset.acked === "1";
  // Кэшируем <span.status> на самом элементе — на большой ленте это снимает сотни querySelector за один watermark-event.
  const icon = el._statusIcon || (el._statusIcon = el.querySelector(".msg-status"));
  if (!icon) return;
  if (!acked || !id) { setStatus(icon, "pending"); return; }
  const others = othersInRoom();
  if (!others.length) { setStatus(icon, "sent"); return; }
  // Read/delivered as soon as ANYONE else has it (Telegram-style). Waiting for every member
  // meant group ticks basically never turned — one inactive member held them back forever.
  let maxDelivered = 0, maxSeen = 0;
  for (const l of others) {
    const w = watermarks.get(l); if (!w) continue;
    if (w.delivered > maxDelivered) maxDelivered = w.delivered;
    if (w.seen > maxSeen) maxSeen = w.seen;
  }
  if (maxSeen >= id) setStatus(icon, "read");
  else if (maxDelivered >= id) setStatus(icon, "delivered");
  else setStatus(icon, "sent");
}
// Статусы доставки монотонны: галочки «не откатываются» назад при обновлении курсоров.
// pending (0) → sent (1) → delivered (2) → read (3). Достигнутый максимум сохраняется.
const STATUS_RANK = { pending: 0, sent: 1, delivered: 2, read: 3 };
function setStatus(iconEl, status) {
  if (!iconEl) return;
  const cur = iconEl.dataset.status || "pending";
  if (STATUS_RANK[status] <= STATUS_RANK[cur]) return; // постоянное состояние — не понижаем
  iconEl.dataset.status = status;
  if (status === "pending") iconEl.innerHTML = window.ICON.clock;     // ⏱ печатаем/ждём
  else if (status === "read") iconEl.innerHTML = window.ICON.checkCheck; // ✓✓ только когда ПРОЧИТАНО
  else iconEl.innerHTML = window.ICON.check;                          // ✓ sent/delivered — одинарная
  iconEl.title = t("status_" + status);
}
function othersInRoom() {
  if (!myRoom) return [];
  if (curKind === "dm") {
    const partner = myRoom.slice(4).split("~").find((l) => l !== profile.login);
    return partner ? [partner] : [];
  }
  // group: все из groupMembers + присоединившиеся peers
  const set = new Set();
  if (Array.isArray(groupMembers)) for (const m of groupMembers) if (m.login !== profile.login) set.add(m.login);
  peers.forEach((v) => { if (v.login && v.login !== profile.login) set.add(v.login); });
  return [...set];
}
function lastVisiblePartnerId() {
  // id последнего НЕ-нашего сообщения в ленте — до этой точки помечаем «доставлено/просмотрено».
  const els = messagesEl.querySelectorAll(".msg");
  for (let i = els.length - 1; i >= 0; i--) {
    const el = els[i]; if (el.classList.contains("me")) continue;
    const id = Number(el.dataset.id) || 0; if (id) return id;
  }
  return 0;
}
// "Seen" for messages that land while you're looking: chat open, window focused, scrolled to
// the bottom. Debounced; also fires on focus/visibility and when you scroll down to new ones.
let _seenT = 0, _seenSent = { room: "", id: 0 };
function scheduleSeen() {
  clearTimeout(_seenT);
  _seenT = setTimeout(() => {
    if (!myRoom || document.visibilityState !== "visible" || !document.hasFocus() || !atBottom()) return;
    const id = lastVisiblePartnerId();
    if (!id || (_seenSent.room === myRoom && _seenSent.id >= id)) return;
    markDeliveredSeenUpToLast();
  }, 150);
}
window.addEventListener("focus", scheduleSeen);
document.addEventListener("visibilitychange", scheduleSeen);
function markDeliveredSeenUpToLast() {
  const id = lastVisiblePartnerId();
  if (id && myRoom && document.visibilityState === "visible") _seenSent = { room: myRoom, id };
  if (id && !isDnd() && myRoom) {
    socket.emit("delivery", { maxId: id });
    // Respect the "read receipts" preference — if off, don't tell others we've read.
    if (document.visibilityState === "visible") {
      if (!profile || profile.prefReadReceipts !== false) socket.emit("seen", { maxId: id });
      else socket.emit("read", { room: myRoom, id });   // private: clears the badge on your other devices only
    }
  }
}
function repairDM(c) {
  // A DM row must never be keyed/named after yourself. Derive the partner from the room
  // key (source of truth) and fix a missing / self name — the "named after you" bug.
  if (!c || c.type !== "dm" || !profile) return c;
  if (c.key && c.key.startsWith("@dm:")) {
    const partner = c.key.slice(4).split("~").find((l) => l && l !== profile.login);
    if (partner) c.login = partner;
  }
  if (!c.name || c.login === profile.login || c.name === myName) c.name = c.login;
  return c;
}
// Hot paths (every incoming message / ping) schedule instead of rebuilding on the spot: a busy
// group used to tear down and recreate the whole list — every row, every avatar <img> — once per
// message. Now a burst collapses into one rebuild on the next frame.
let _chatListRaf = 0;
function scheduleChatList() {
  if (!_chatListRaf) _chatListRaf = requestAnimationFrame(() => { _chatListRaf = 0; renderChatList($("searchInput").value); });
}
function renderChatList(filter = "") {
  if (_chatListRaf) { cancelAnimationFrame(_chatListRaf); _chatListRaf = 0; }
  if (window.dialogDesktop && window.dialogDesktop.badge) { let n = 0; for (const c of chats.values()) if (!isMuted(c.key)) n += c.unread || 0; window.dialogDesktop.badge(n); }
  const ul = $("chatList"); ul.innerHTML = ""; filter = filter.toLowerCase();
  for (const c of chats.values()) if (c.type === "dm") repairDM(c);
  const oi = (k) => { const i = chatOrder.indexOf(k); return i === -1 ? 1e9 : i; };
  const list = [...chats.values()].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;      // pinned float to the top
    const d = oi(a.key) - oi(b.key); if (d) return d;          // then the manual drag order
    return (b.ts || 0) - (a.ts || 0);                          // then most-recent
  });
  let shown = 0;
  for (const c of list) {
    if (filter && !(c.name || "").toLowerCase().includes(filter)) continue;
    if (chatTypeFilter === "pinned") {
      if (!c.pinned) continue;
    } else if (chatTypeFilter === "online") {
      if (c.type === "group") { /* always show groups */ }
      else if (c.type === "dm" && presence.get(c.login) !== "online" && presence.get(c.login) !== "dnd") continue;
      else if (c.type !== "dm") continue;
    } else if (chatTypeFilter !== "all" && c.type !== chatTypeFilter) continue;
    shown++;
    const li = document.createElement("li");
    li.className = "chat-item" + (c.key === activeKey ? " active" : "") + (c.pinned ? " pinned" : "") + (c.mentioned && c.unread ? " has-mention" : "");
    li._chatKey = c.key; // метка для быстрого in-place обновления точек (см. updateDots)
    const dot = c.type === "dm" ? `<span class="st-dot ci-status st-${statusClass(presence.get(c.login))}"></span>` : "";
    const avaInner = c.type === "group"
      ? `<img src="/api/group-avatar/${c.id}?v=${avaVer}" data-fallback="group">`
      : `<img src="${avaUrl(c.login)}" data-fallback="remove">${initials(c.name)}`;
    li.innerHTML = `<div class="ava-wrap"><div class="avatar ${c.type === "group" ? "grp" : ""}" ${c.type === "dm" ? `data-login="${c.login}"` : ""}>${avaInner}</div>${dot}</div>
      <div class="ci-body"><div class="ci-top"><span class="ci-name">${escapeHtml(c.name)}</span><span class="ci-pin" data-key="${c.key}"><svg viewBox="0 0 16 16" width="12" height="12"><path d="${c.pinned ? 'M9.5 1.5v5l2 2v1h-3.5v6h-1v-6H3.5v-1l2-2v-5h.5V1h4v.5h.5z' : 'M9.5 1.5v5l2 2v1h-3.5v6h-1v-6H3.5v-1l2-2v-5h.5V1h4v.5h.5z'}" fill="${c.pinned ? '#fff' : 'none'}" stroke="#888" stroke-width="1.2"/></svg></span><span class="ci-time">${c.ts ? fmtTime(c.ts) : ""}</span></div>
      <div class="ci-bot"><span class="ci-last">${escapeHtml(c.last || "")}</span>${c.unread ? `<span class="badge${c.mentioned ? " mention-badge" : ""}">${c.mentioned ? "@" : ""}${c.unread}</span>` : (c.type === "group" ? `<span class="ci-del" title="${t("delete_chat")}">✕</span>` : "")}</div></div>`;
    // Клавиатурная навигация по списку чатов: Tab → focus (зелёное кольцо из .chat-item:focus-visible),
    // Enter/Space → то же, что и клик (открыть чат), Delete/Backspace → то же, что и клик по крестику.
    // Сам крестик — <span.c i-del> без tabindex, поэтому курсором он недоступен; это запасной клавиатурный путь.
    li.tabIndex = 0; li.setAttribute("role", "button");
    // The hover ✕ closes a DM (keeps history) or leaves/deletes a group.
    const rowPrimary = (cc) => (cc.type === "dm" ? closeDm(cc) : deleteChat(cc));
    li.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (e.target.closest(".ci-del")) { rowPrimary(c); return; }
        openChat(c);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        // Дребезг автоповтора клавиши: key-repeat (~30 Гц) иначе завалит очередь confirm()/deleteChat().
        // Пер-ли кешем — соседние строки под Дел не теряются.
        if (e.timeStamp - (li._lastDelete || 0) < 150) return;
        li._lastDelete = e.timeStamp;
        deleteChat(c);
      }
    };
    li.onclick = (e) => {
      if (li._suppressClick) { li._suppressClick = false; return; } // long-press just opened the menu
      if (e.target.closest(".ci-del")) { e.stopPropagation(); rowPrimary(c); return; }
      if (e.target.closest(".ci-pin")) { e.stopPropagation(); togglePin(c); return; }
      openChat(c);
    };
    // Long-press (mobile) / right-click (desktop) → context menu.
    li.oncontextmenu = (e) => { e.preventDefault(); openChatMenu(c, e.clientX, e.clientY); };
    li.addEventListener("touchstart", (e) => {
      clearTimeout(li._holdT);
      const tp = e.touches && e.touches[0];
      li._holdT = setTimeout(() => {
        li._suppressClick = true;
        setTimeout(() => { li._suppressClick = false; }, 600); // self-clear if no click follows
        try { navigator.vibrate && navigator.vibrate(15); } catch {}
        openChatMenu(c, tp ? tp.clientX : innerWidth / 2, tp ? tp.clientY : innerHeight / 2);
      }, 480);
    }, { passive: true });
    const cancelHold = () => clearTimeout(li._holdT);
    li.addEventListener("touchend", cancelHold);
    li.addEventListener("touchmove", cancelHold, { passive: true });
    li.addEventListener("touchcancel", cancelHold);
    ul.appendChild(li);
  }
  renderChatSuggestions(filter, list);
  $("chatsEmpty").classList.toggle("hidden", shown > 0 || !!filter);
}
// Context menu for a chat row (long-press on mobile, right-click on desktop):
// Pin/Unpin, Close DM (DMs only) and Delete.
function openChatMenu(c, x, y) {
  let menu = $("rowMenu");
  if (!menu) { menu = document.createElement("div"); menu.id = "rowMenu"; menu.className = "chat-menu row-menu"; document.body.appendChild(menu); }
  menu.innerHTML = "";
  const item = (label, icon, fn, danger) => { const b = document.createElement("button"); if (danger) b.className = "danger"; b.innerHTML = (window.ICON[icon] || "") + "<span>" + label + "</span>"; b.onclick = () => { menu.classList.add("hidden"); fn(); }; menu.appendChild(b); };
  item(c.pinned ? t("unpin_chat") : t("pin_chat"), c.pinned ? "pinOff" : "pin", () => togglePin(c));
  if (c.type === "dm") {
    // Turn a DM into a group with this contact already picked (they still confirm/join).
    item(t("new_group_with", { name: c.name || c.login }), "users", () => openCreateGroup(c.login));
    // Close the DM (hide it from the list) WITHOUT wiping the history — reopening restores it.
    item(t("close_dm"), "close", () => closeDm(c));
  }
  item(c.type === "dm" ? t("delete_chat") : t("leave_group"), "trash", () => deleteChat(c), true);
  menu.classList.remove("hidden");
  menu._openedAt = Date.now();
  const mw = zw(menu) || 180, mh = zh(menu) || 140;
  menu.style.left = zpos(Math.max(8, Math.min(x, innerWidth - mw - 8))) + "px";
  menu.style.top = zpos(Math.max(8, Math.min(y, innerHeight - mh - 8))) + "px";
}
document.addEventListener("click", (e) => {
  const m = $("rowMenu"); if (!m || m.classList.contains("hidden")) return;
  if (Date.now() - (m._openedAt || 0) < 350) return; // ignore the same gesture that opened it
  if (!e.target.closest("#rowMenu")) m.classList.add("hidden");
});
// Search suggestions: when filtering, offer (1) friends not in the list yet so a
// closed/never-opened DM reopens straight from search, and (2) ANY user on Dialog
// (global search) so you can find whoever you want and open a DM with them.
function suggestRow(login, name, sub) {
  const li = document.createElement("li"); li.className = "chat-item chat-suggest";
  li.innerHTML = `<div class="ava-wrap"><div class="avatar" data-login="${login}"><img src="${avaUrl(login)}" data-fallback="remove">${initials(name || login)}</div><span class="st-dot ci-status st-${statusClass(presence.get(login))}"></span></div>
    <div class="ci-body"><div class="ci-top"><span class="ci-name">${escapeHtml(name || login)}</span></div>
    <div class="ci-bot"><span class="ci-last">${escapeHtml(sub)}</span></div></div>`;
  li.onclick = () => { $("searchInput").value = ""; openDM(login); };
  return li;
}
function renderChatSuggestions(filter, shownList) {
  const ul = $("chatList");
  if (!filter) return;
  const inList = new Set(shownList.filter((c) => c.type === "dm").map((c) => c.login));
  const friendSet = new Set(relations.friends || []);
  // (1) Friends not already shown as a chat.
  const friendMatches = (relations.friends || [])
    .filter((login) => login && login !== profile.login && !inList.has(login) && login.toLowerCase().includes(filter))
    .slice(0, 8);
  if (friendMatches.length) {
    const head = document.createElement("li"); head.className = "chat-suggest-head"; head.textContent = t("suggested_chats");
    ul.appendChild(head);
    for (const login of friendMatches) ul.appendChild(suggestRow(login, login, t("dm_open")));
  }
  // (2) Everyone else on Dialog matching this query (results are fetched async and cached
  //     in globalUsers for the current query; friends + open DMs are filtered out here).
  const people = (globalUsersQ === filter ? globalUsers : [])
    .filter((u) => u.login !== profile.login && !friendSet.has(u.login) && !inList.has(u.login))
    .slice(0, 8);
  if (people.length) {
    const head = document.createElement("li"); head.className = "chat-suggest-head"; head.textContent = t("search_people");
    ul.appendChild(head);
    for (const u of people) ul.appendChild(suggestRow(u.login, u.name, "@" + u.login));
  }
}
// Global user search feeding the suggestions above. Debounced; re-renders the list when
// results for the current query arrive.
let globalUsers = [], globalUsersQ = "";
const fetchGlobalUsers = debounce(async (raw) => {
  const q = (raw || "").trim().toLowerCase();
  if (q.length < 2) { globalUsers = []; globalUsersQ = ""; return; }
  const { ok, data } = await api("/api/users/search?q=" + encodeURIComponent(q), null, "GET");
  if (!ok) return;
  globalUsers = data.users || []; globalUsersQ = q;
  if (($("searchInput").value || "").trim().toLowerCase() === q) renderChatList($("searchInput").value);
}, 250);
function togglePin(c) {
  c.pinned = !c.pinned;
  savePins();
  renderChatList($("searchInput").value);
}

// ---------- Chat list: collapse rail · resize · drag-to-reorder ----------
function applyChatListChrome() {
  const app = $("app"); if (!app) return;
  app.classList.toggle("cl-collapsed", clCollapsed);
  app.style.setProperty("--cl-full", clW + "px");                     // the expanded width — header keeps it while collapsed
  app.style.setProperty("--cl-w", (clCollapsed ? 76 : clW) + "px");   // JS owns the width → smooth @property transition
  const b = $("clCollapse"); if (b) b.title = t(clCollapsed ? "maximize" : "minimize");
}
$("clCollapse") && ($("clCollapse").onclick = () => {
  clCollapsed = !clCollapsed; localStorage.setItem("dialog_cl_collapsed", clCollapsed ? "1" : "0"); applyChatListChrome();
});
(function () {                                                          // drag the divider between list ↔ chat to resize
  const rz = $("clResizer"), app = $("app"); if (!rz || !app) return;
  let dragging = false;
  rz.addEventListener("pointerdown", (e) => {
    if (clCollapsed) return; dragging = true;
    rz.classList.add("active"); app.classList.add("cl-resizing");
    try { rz.setPointerCapture(e.pointerId); } catch {} e.preventDefault();
  });
  rz.addEventListener("pointermove", (e) => {
    if (!dragging) return; clW = Math.max(296, Math.min(520, Math.round(zpos(e.clientX))));  // seam follows the cursor (screen px → page px)
    app.style.setProperty("--cl-w", clW + "px"); app.style.setProperty("--cl-full", clW + "px");
  });
  const stop = () => { if (!dragging) return; dragging = false; rz.classList.remove("active"); app.classList.remove("cl-resizing"); localStorage.setItem("dialog_cl_w", String(clW)); };
  rz.addEventListener("pointerup", stop); rz.addEventListener("pointercancel", stop);
})();

// Ctrl/Cmd+R reloads Dialog everywhere — including the desktop app, whose menu (and its
// default reload accelerator) is stripped for lockdown. Leave Shift+R (hard reload) alone.
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "r" || e.key === "R")) {
    e.preventDefault();
    location.reload();
  }
});

// Drag a chat row to reorder; drop in the top zone to pin; drop out of bounds → springs back.
// Mouse/pen only (touch keeps native scroll + long-press menu).
(function () {
  const ul = $("chatList"); if (!ul) return;
  let cand = null, drag = null;
  ul.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    if (e.target.closest(".ci-del, .ci-pin")) return;
    const li = e.target.closest(".chat-item"); if (!li) return;
    cand = { li, sx: e.clientX, sy: e.clientY, id: e.pointerId };
  });
  window.addEventListener("pointermove", (e) => {
    if (drag) return updateDrag(e);
    if (!cand) return;
    if (Math.abs(e.clientX - cand.sx) + Math.abs(e.clientY - cand.sy) > 7) beginDrag(e);
  });
  window.addEventListener("pointerup", (e) => { if (drag) endDrag(e); cand = null; });

  function beginDrag(e) {
    const li = cand.li, r = li.getBoundingClientRect();
    const ghost = li.cloneNode(true); ghost.className = "chat-item drag-ghost";
    ghost.style.width = r.width + "px"; ghost.style.height = r.height + "px";
    document.body.appendChild(ghost);
    li.classList.add("drag-src"); ul.classList.add("drag-active");
    const pz = $("clPinzone"); if (pz) pz.classList.add("show");
    li._suppressClick = true; clearTimeout(li._holdT);
    drag = { li, ghost, ox: e.clientX - r.left, oy: e.clientY - r.top, srcRect: r };
    cand = null; updateDrag(e);
  }
  function updateDrag(e) {
    const g = drag.ghost;
    g.style.left = zpos((e.clientX - drag.ox)) + "px"; g.style.top = zpos((e.clientY - drag.oy)) + "px";
    const listR = ul.getBoundingClientRect();
    const oob = e.clientX < listR.left - 60 || e.clientX > listR.right + 60 || e.clientY < listR.top - 80 || e.clientY > listR.bottom + 80;
    drag.oob = oob; g.style.opacity = oob ? "0.55" : "1";
    const pz = $("clPinzone");
    const inPin = !oob && e.clientY < listR.top + 46;
    drag.pin = inPin; if (pz) pz.classList.toggle("hot", inPin);
    if (oob || inPin) return;
    // live shuffle: place src before the first row whose midpoint is below the pointer
    const rows = [...ul.querySelectorAll(".chat-item:not(.drag-src)")];
    let before = null;
    for (const row of rows) { const rr = row.getBoundingClientRect(); if (e.clientY < rr.top + rr.height / 2) { before = row; break; } }
    if (before) ul.insertBefore(drag.li, before); else ul.appendChild(drag.li);
  }
  function endDrag(e) {
    const li = drag.li, g = drag.ghost, pz = $("clPinzone");
    ul.classList.remove("drag-active"); if (pz) pz.classList.remove("show", "hot");
    const finish = () => { g.remove(); li.classList.remove("drag-src"); setTimeout(() => { li._suppressClick = false; }, 60); };
    if (drag.oob) {                                   // spring back, restore canonical order
      g.classList.add("returning"); g.style.left = zpos(drag.srcRect.left) + "px"; g.style.top = zpos(drag.srcRect.top) + "px";
      setTimeout(() => { finish(); renderChatList($("searchInput").value); }, 330);
    } else {
      if (drag.pin) { const c = chats.get(li._chatKey); if (c && !c.pinned) { c.pinned = true; savePins(); } }
      chatOrder = [...ul.querySelectorAll(".chat-item")].map((x) => x._chatKey).filter(Boolean);
      localStorage.setItem("dialog_chat_order", JSON.stringify(chatOrder));
      finish();
      renderChatList($("searchInput").value);
    }
    drag = null;
  }
})();
// Close a DM: drop it from the list WITHOUT clearing history — reopening it
// (via search suggestions or a contact) brings the whole conversation back.
function closeDm(c) {
  if (!c || c.type !== "dm") { deleteChat(c); return; }
  chats.delete(c.key); persistDMs(); savePins();
  if (c.key === activeKey) resetToEmpty();
  renderChatList($("searchInput").value);
}
function deleteChat(c) {
  // Wording follows what's actually being left. `curChannel` only describes the OPEN chat, so
  // it applies when that's the one going — leaving another group from the list stays "group".
  if (c.type === "group") { if (!confirm(t(c.key === myRoom && curChannel ? "leave_channel" : "leave_group"))) return; api("/api/groups/" + c.id + "/leave"); chats.delete(c.key); persistDMs(); savePins(); if (c.key === activeKey) resetToEmpty(); renderChatList($("searchInput").value); return; }
  const modal = $("deleteChatModal");
  const doDelete = (everyone) => {
    modal.classList.add("hidden");
    clearedChats.set(c.key, Date.now()); persistCleared();
    if (everyone) api("/api/room/" + encodeURIComponent(c.key) + "/delete", null, "POST");
    chats.delete(c.key);
    persistDMs(); savePins();
    if (c.key === activeKey) resetToEmpty();
    renderChatList($("searchInput").value);
  };
  modal.querySelector("#deleteChatMe").onclick = () => doDelete(false);
  modal.querySelector("#deleteChatEveryone").onclick = () => doDelete(true);
  modal.querySelector("#deleteChatClose").onclick = () => modal.classList.add("hidden");
  modal.onclick = (e) => { if (e.target === modal) modal.classList.add("hidden"); };
  modal.classList.remove("hidden");
}
function resetToEmpty() { activeKey = myRoom = ""; $("chatHead").classList.add("hidden"); $("messages").classList.add("hidden"); $("composer").classList.add("hidden"); $("emptyState").classList.remove("hidden"); const bn = document.getElementById("blockNotice"); if (bn) bn.remove(); applyWallpaper(); playChatAnim("close"); }
// Retrigger the open (slide in from the right) / close (slide in from the left) animation.
function playChatAnim(dir) {
  const p = $("chatPane"); if (!p) return;
  p.classList.remove("anim-open", "anim-close");
  void p.offsetWidth;                                  // force reflow so the animation replays
  p.classList.add(dir === "close" ? "anim-close" : "anim-open");
}

// ================== Saved messages · directory · scheduled posts ==================
// "Saved messages" is just the DM you have with yourself: @dm:<me>~<me>. The server treats it
// as a room with no partner, so nothing is pushed or pinged — it's a private scratchpad that
// syncs across your devices for free.
function savedKey() { return profile ? "@dm:" + profile.login + "~" + profile.login : ""; }
function isSavedRoom(key) { return !!profile && key === savedKey(); }
function openSavedMessages() {
  if (!profile) return;
  const key = savedKey();
  let c = chats.get(key);
  if (!c) c = upsertChat({ key, type: "dm", login: profile.login, name: t("saved_messages"), last: "", ts: Date.now(), unread: 0 });
  c.name = t("saved_messages");
  openChat(c);
}

// ---- Discover: channels, groups and bots their owners listed publicly ----
// A hero with search + keyword chips, tabs (All / Channels / Groups / Bots), a "Popular right now"
// row of big banner cards, then a grid. Every card has one clear action: Join (public groups —
// the listing is the invitation), Open (already a member) or Chat (bots).
let dirTab = "all", dirData = { groups: [], bots: [] }, dirLoaded = false;
async function openDirectory() {
  $("directoryModal").classList.remove("hidden");
  const ico = (id, k) => { const e = $(id); if (e && window.ICON) e.innerHTML = ICON[k] || ""; };
  ico("dscKickerIco", "compass"); ico("dscSearchIco", "search"); ico("dscEmptyIco", "compass");
  dirQuery = ""; const ds = $("dirSearch"); if (ds) ds.value = "";
  dirLoaded = false; renderDirectory();                     // skeleton cards while it loads
  const { ok, data } = await api("/api/directory", null, "GET");
  dirData = ok ? { groups: data.groups || [], bots: data.bots || [] } : { groups: [], bots: [] };
  dirLoaded = true; renderDirectory();
  if (ds && matchMedia("(pointer: fine)").matches) ds.focus({ preventScroll: true });
}
// Search ranks by where the hit is (name beats description) and offers keyword chips built
// from what's actually listed — so the suggestions lead somewhere instead of guessing.
let dirQuery = "";
function dirScore(r, q) {
  const name = String(r.name || "").toLowerCase();
  const login = String(r.login || "").toLowerCase();
  const about = String(r.about || r.description || "").toLowerCase();
  if (name.startsWith(q) || login.startsWith(q)) return 3;
  if (name.includes(q) || login.includes(q)) return 2;
  if (about.includes(q)) return 1;
  return 0;
}
function dirKeywords() {
  const stop = new Set(["the","and","for","with","your","you","this","that","are","from","all","bot","channel","канал","бот","для","это","все"]);
  const freq = new Map();
  for (const r of [...dirData.groups, ...dirData.bots]) {
    const text = `${r.name || ""} ${r.about || r.description || ""}`.toLowerCase();
    for (const w of text.split(/[^\p{L}\p{N}]+/u)) {
      if (w.length < 3 || stop.has(w)) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([w]) => w).slice(0, 8);
}
function renderDirSuggest() {
  const box = $("dirSuggest"); if (!box) return;
  box.innerHTML = "";
  const words = dirKeywords().filter((w) => !dirQuery || (w.startsWith(dirQuery) && w !== dirQuery));
  for (const w of words.slice(0, 6)) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "dir-chip"; b.textContent = w;
    b.onclick = () => { $("dirSearch").value = w; dirQuery = w; renderDirectory(); };
    box.appendChild(b);
  }
  box.classList.toggle("hidden", !box.children.length);
}
$("dirSearch") && ($("dirSearch").oninput = (e) => { dirQuery = e.target.value.trim().toLowerCase(); renderDirectory(); });
// Every listing as one shape: { kind: channel|group|bot, key, name, about, … }.
function dirItems() {
  const g = dirData.groups.map((r) => ({ kind: r.channel ? "channel" : "group", key: "g" + r.id, id: r.id, name: r.name, about: r.about || "",
    members: Number(r.members) || 0, banner: !!Number(r.has_banner), lastTs: Number(r.last_ts) || 0, created: Number(r.created) || 0, raw: r }));
  const b = dirData.bots.map((r) => ({ kind: "bot", key: "b" + r.login, login: r.login, name: r.name || r.login, about: r.description || "",
    banner: !!Number(r.has_banner), miniapp: !!r.miniapp, members: 0, lastTs: 0, created: 0, raw: r }));
  return [...g, ...b];
}
function dirTabFilter(it) { return dirTab === "all" || (dirTab === "bots" ? it.kind === "bot" : dirTab === "channels" ? it.kind === "channel" : it.kind === "group"); }
// A stable two-tone gradient per name, for listings without a banner image.
function dirGradient(seed) {
  let h = 0; for (const ch of String(seed || "")) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const a = h % 360, b = (a + 35 + (h >> 9) % 50) % 360;
  return `--g1:hsl(${a} 62% 34%);--g2:hsl(${b} 70% 16%)`;
}
function dirAction(it) {
  if (it.kind === "bot") return { label: t("dsc_chat"), cls: "chat" };
  return chats.has("@grp:" + it.id) ? { label: t("dir_open"), cls: "open" } : { label: t("dsc_join"), cls: "join" };
}
function dirCardHTML(it, big) {
  const banner = it.kind === "bot" ? (it.banner ? bannerUrl(it.login) : "") : (it.banner ? `/api/group-banner/${it.id}?v=${avaVer}` : "");
  const ava = it.kind === "bot"
    ? `<img src="${avaUrl(it.login)}" alt="" data-fallback="remove"><span>${escapeHtml(initials(it.name))}</span>`
    : `<img src="/api/group-avatar/${it.id}?v=${avaVer}" alt="" data-fallback="group">`;
  const day = 864e5, now = Date.now();
  const tags = [];
  if (it.kind !== "bot" && it.lastTs && now - it.lastTs < day) tags.push(`<span class="dsc-tag live"><i></i>${escapeHtml(t("dsc_active"))}</span>`);
  if (it.created && now - it.created < 7 * day) tags.push(`<span class="dsc-tag new">${escapeHtml(t("dsc_new"))}</span>`);
  if (it.miniapp) tags.push(`<span class="dsc-tag">${escapeHtml(t("dsc_miniapp"))}</span>`);
  const kindIco = it.kind === "bot" ? "code" : it.kind === "channel" ? "speaker" : "users";
  const meta = it.kind === "bot" ? "@" + it.login : t("dir_members", { n: it.members });
  const act = dirAction(it);
  return `<article class="dsc-item${big ? " big" : ""}" data-key="${escapeHtml(it.key)}" tabindex="0" role="button" aria-label="${escapeHtml(it.name)}">
    <div class="dsc-banner" style="${dirGradient(it.name + it.key)}">${banner ? `<img src="${banner}" alt="" loading="lazy" data-fallback="remove">` : ""}
      <span class="dsc-kind">${(window.ICON && ICON[kindIco]) || ""}${escapeHtml(t("dsc_" + it.kind))}</span></div>
    <div class="dsc-ava${it.kind === "bot" ? "" : " grp"}">${ava}</div>
    <div class="dsc-body">
      <div class="dsc-name">${escapeHtml(it.name)}</div>
      <div class="dsc-about">${escapeHtml(it.about || meta)}</div>
      <div class="dsc-meta"><span class="dsc-count">${escapeHtml(meta)}</span>${tags.join("")}</div>
    </div>
    <button type="button" class="dsc-act ${act.cls}">${escapeHtml(act.label)}</button>
  </article>`;
}
function renderDirectory() {
  const list = $("dirList"), feat = $("dirFeatured"), featWrap = $("dirFeaturedWrap"); if (!list) return;
  $("directoryModal").querySelectorAll("[data-dirtab]").forEach((b) => b.classList.toggle("active", b.dataset.dirtab === dirTab));
  if (!dirLoaded) {
    featWrap.classList.add("hidden"); $("dirEmpty").classList.add("hidden"); $("dirListTitle").textContent = "";
    list.innerHTML = Array.from({ length: 4 }, () => `<div class="dsc-item skel"><div class="dsc-banner"></div><div class="dsc-ava"></div><div class="dsc-body"><i></i><i></i></div></div>`).join("");
    return;
  }
  renderDirSuggest();
  let items = dirItems();
  if (dirQuery) {
    // A query searches every tab; if the current tab has nothing, jump to "All".
    const scored = items.map((it) => [it, dirScore(it.raw, dirQuery)]).filter(([, sc]) => sc > 0).sort((a, b) => b[1] - a[1]).map(([it]) => it);
    if (!scored.some(dirTabFilter)) dirTab = "all";
    items = scored.filter(dirTabFilter);
    $("directoryModal").querySelectorAll("[data-dirtab]").forEach((b) => b.classList.toggle("active", b.dataset.dirtab === dirTab));
  } else items = items.filter(dirTabFilter);
  // Featured: the 3 biggest active communities (bots ride along when on the Bots tab).
  let featured = [];
  if (!dirQuery && items.length > 4) {
    featured = [...items].sort((a, b) => (b.members - a.members) || (b.lastTs - a.lastTs) || (b.banner - a.banner)).slice(0, 3);
  }
  featWrap.classList.toggle("hidden", !featured.length);
  feat.innerHTML = featured.map((it) => dirCardHTML(it, true)).join("");
  const rest = items.filter((it) => !featured.includes(it));
  $("dirListTitle").textContent = dirQuery ? t("dsc_results", { q: dirQuery }) : featured.length ? t("dsc_more") : "";
  list.innerHTML = rest.map((it) => dirCardHTML(it, false)).join("");
  $("dirEmptyTxt").textContent = dirQuery ? t("dsc_empty_q", { q: dirQuery }) : t("dir_empty");
  $("dirEmpty").classList.toggle("hidden", items.length > 0);
}
async function dirActivate(key, btn) {
  const it = dirItems().find((x) => x.key === key); if (!it) return;
  if (it.kind === "bot") { $("directoryModal").classList.add("hidden"); openDM(it.login); return; }
  const room = "@grp:" + it.id;
  if (chats.has(room)) { $("directoryModal").classList.add("hidden"); openChat(chats.get(room)); return; }
  if (btn) { btn.disabled = true; btn.classList.add("busy"); }
  const { ok, data } = await api("/api/groups/" + it.id + "/join", {});
  if (!ok) { if (btn) { btn.disabled = false; btn.classList.remove("busy"); } notify((data && data.error) === "not_public" ? t("dir_join_hint") : t("dsc_join_fail")); return; }
  if (btn) { btn.classList.remove("busy"); btn.classList.add("done"); btn.textContent = t("dsc_joined"); }
  await loadGroups();
  setTimeout(() => { $("directoryModal").classList.add("hidden"); openRoomByKey(room, it.name); }, 450);
}
$("directoryModal") && $("directoryModal").addEventListener("click", (e) => {
  if (e.target === $("directoryModal")) { $("directoryModal").classList.add("hidden"); return; }
  const tab = e.target.closest("[data-dirtab]");
  if (tab) { dirTab = tab.dataset.dirtab; renderDirectory(); $("dscScroll") && ($("dscScroll").scrollTop = 0); return; }
  const card = e.target.closest(".dsc-item:not(.skel)");
  if (card) dirActivate(card.dataset.key, card.querySelector(".dsc-act"));
});
$("directoryModal") && $("directoryModal").addEventListener("keydown", (e) => {
  const card = e.target.closest && e.target.closest(".dsc-item:not(.skel)");
  if (card && (e.key === "Enter" || e.key === " ") && e.target === card) { e.preventDefault(); dirActivate(card.dataset.key, card.querySelector(".dsc-act")); }
});
$("discoverBtn") && ($("discoverBtn").onclick = openDirectory);
// Saved messages sits next to Discover: long-press/right-click Discover is too hidden, so it
// gets its own affordance in the chat list's empty state and the account menu.
$("discoverBtn") && $("discoverBtn").addEventListener("contextmenu", (e) => { e.preventDefault(); openSavedMessages(); });
$("dirClose") && ($("dirClose").onclick = () => $("directoryModal").classList.add("hidden"));

// ---- Scheduled posts (channel owners) ----
async function openSchedule() {
  if (!myRoom) return;
  $("schText").value = ""; $("schError").textContent = "";
  // Default to an hour from now, in the input's local-time format.
  const d = new Date(Date.now() + 3600000 - new Date().getTimezoneOffset() * 60000);
  $("schWhen").value = d.toISOString().slice(0, 16);
  $("scheduleModal").classList.remove("hidden");
  refreshScheduleList();
}
async function refreshScheduleList() {
  const box = $("schList"); if (!box) return;
  const { ok, data } = await api("/api/schedule?room=" + encodeURIComponent(myRoom), null, "GET");
  box.innerHTML = "";
  const posts = (ok && data.posts) || [];
  if (!posts.length) { box.innerHTML = `<div class="dir-empty">${t("scheduled_empty")}</div>`; return; }
  for (const p of posts) {
    const row = document.createElement("div"); row.className = "sch-row";
    row.innerHTML = `<span class="sch-when">${new Date(Number(p.due)).toLocaleString()}</span><span class="sch-text">${escapeHtml(p.text)}</span>`;
    const del = document.createElement("button"); del.className = "c-icon-btn"; del.innerHTML = window.ICON.trash;
    del.onclick = async () => { await api("/api/schedule/" + p.id, null, "DELETE"); refreshScheduleList(); };
    row.appendChild(del);
    box.appendChild(row);
  }
}
$("schClose") && ($("schClose").onclick = () => $("scheduleModal").classList.add("hidden"));
$("schCancel") && ($("schCancel").onclick = () => $("scheduleModal").classList.add("hidden"));
$("scheduleModal") && $("scheduleModal").addEventListener("click", (e) => { if (e.target === $("scheduleModal")) $("scheduleModal").classList.add("hidden"); });
$("schAdd") && ($("schAdd").onclick = async () => {
  const text = $("schText").value.trim(); const when = $("schWhen").value;
  if (!text || !when) return;
  const due = new Date(when).getTime();
  if (!due || due < Date.now()) { $("schError").textContent = t("schedule_past"); return; }
  const { ok, data } = await api("/api/schedule", { room: myRoom, text, due });
  if (!ok) { $("schError").textContent = data.error === "channel_readonly" ? t("channel_readonly") : t("err_generic"); return; }
  $("schText").value = ""; notify(t("scheduled_added"));
  refreshScheduleList();
});

// ---------- askText(): the in-app replacement for window.prompt() ----------
// prompt() is unimplemented in Electron and cancelled by the Android WebView (its
// WebChromeClient doesn't override onJsPrompt), so every prompt-based flow silently did
// nothing in the desktop and Android apps. Everything that needs a line of text goes
// through here instead.
let _askResolve = null;
// opts.multiline swaps the single-line field for a textarea — used where the answer
// is a paragraph rather than a name (admin warnings).
function askText(title, value = "", placeholder = "", opts = {}) {
  const m = $("askModal");
  if (!m) return Promise.resolve(window.prompt ? window.prompt(title, value) : null);
  $("askTitle").textContent = title || "";
  const multi = !!opts.multiline;
  const inp = $("askInput"), area = $("askArea");
  const field = multi ? area : inp;
  if (area) { area.classList.toggle("hidden", !multi); area.value = multi ? (value || "") : ""; area.placeholder = placeholder || ""; }
  inp.classList.toggle("hidden", multi);
  inp.value = multi ? "" : (value || ""); inp.placeholder = multi ? "" : (placeholder || "");
  m.classList.remove("hidden");
  setTimeout(() => { field.focus(); if (!multi) field.select(); }, 40);
  return new Promise((resolve) => {
    _askResolve = (v) => { _askResolve = null; m.classList.add("hidden"); resolve(v); };
  });
}
function askValue() {
  const area = $("askArea");
  const el = (area && !area.classList.contains("hidden")) ? area : $("askInput");
  return el.value.trim() || null;
}
window.askText = askText;
$("askOk") && ($("askOk").onclick = () => { if (_askResolve) _askResolve(askValue()); });
$("askCancel") && ($("askCancel").onclick = () => { if (_askResolve) _askResolve(null); });
$("askClose") && ($("askClose").onclick = () => { if (_askResolve) _askResolve(null); });
$("askModal") && $("askModal").addEventListener("click", (e) => { if (e.target === $("askModal") && _askResolve) _askResolve(null); });
$("askInput") && ($("askInput").onkeydown = (e) => {
  if (e.key === "Enter") { e.preventDefault(); if (_askResolve) _askResolve(askValue()); }
  if (e.key === "Escape") { e.preventDefault(); if (_askResolve) _askResolve(null); }
});
// In the textarea, Enter is a newline — Ctrl/⌘+Enter submits.
$("askArea") && ($("askArea").onkeydown = (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (_askResolve) _askResolve(askValue()); }
  if (e.key === "Escape") { e.preventDefault(); if (_askResolve) _askResolve(null); }
});

// ---------- Admin warnings (user side) ----------
// Queued rather than shown one-on-top-of-another, and acknowledged to the server so
// it does not reappear on the next load.
let warnQueue = [];
function showNextWarning() {
  const w = warnQueue[0];
  const m = $("warnModal");
  if (!w || !m) return;
  $("warnText").textContent = w.text;
  $("warnMeta").textContent = t("warn_from", { who: w.by }) + " · " + new Date(w.createdAt).toLocaleString();
  m.classList.remove("hidden");
}
$("warnOk") && ($("warnOk").onclick = async () => {
  const w = warnQueue.shift();
  $("warnModal").classList.add("hidden");
  if (w) await api(`/api/warnings/${w.id}/ack`, {});
  if (warnQueue.length) setTimeout(showNextWarning, 250);
});
function queueWarning(w) { warnQueue.push(w); if (warnQueue.length === 1) showNextWarning(); }
socket.on("admin-warning", (w) => queueWarning(w));
async function loadPendingWarnings() {
  const { ok, data } = await api("/api/warnings", null, "GET");
  if (ok && Array.isArray(data) && data.length) { warnQueue = data; showNextWarning(); }
}

// ================== DM settings (auto-clear) ==================
// Windows people actually think in. 0 = keep everything.
const DM_CLEAR_OPTS = [
  [0, "dm_keep"], [4 * 3600e3, "dm_4h"], [12 * 3600e3, "dm_12h"], [24 * 3600e3, "dm_1d"],
  [3 * 86400e3, "dm_3d"], [7 * 86400e3, "dm_7d"], [35 * 86400e3, "dm_5w"], [365 * 86400e3, "dm_1y"],
];
async function openDmSettings() {
  if (!myRoom) return;
  const { ok, data } = await api("/api/dm-settings?room=" + encodeURIComponent(myRoom), null, "GET");
  const cur = ok ? Number(data.autoClearMs) || 0 : 0;
  const box = $("dmClearOpts"); if (!box) return;
  box.innerHTML = "";
  for (const [ms, key] of DM_CLEAR_OPTS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dm-clear-opt" + (ms === cur ? " on" : "");
    b.textContent = t(key);
    b.onclick = async () => {
      await api("/api/dm-settings", { room: myRoom, autoClearMs: ms });
      box.querySelectorAll(".dm-clear-opt").forEach((x) => x.classList.toggle("on", x === b));
      notify(ms ? t("dm_autoclear_set", { window: t(key) }) : t("dm_autoclear_off"));
      // Re-join so history comes back filtered by the new window.
      socket.emit("join", IS_NATIVE && authToken ? { room: myRoom, token: authToken, login: profile?.login } : { room: myRoom });
    };
    box.appendChild(b);
  }
  $("dmSettingsModal").classList.remove("hidden");
}
$("dmSetClose") && ($("dmSetClose").onclick = () => $("dmSettingsModal").classList.add("hidden"));
$("dmSetDone") && ($("dmSetDone").onclick = () => $("dmSettingsModal").classList.add("hidden"));
$("dmSettingsModal") && $("dmSettingsModal").addEventListener("click", (e) => { if (e.target === $("dmSettingsModal")) $("dmSettingsModal").classList.add("hidden"); });

// ================== Boot screen pace ==================
// The terminal splash is deliberately unhurried — it's the designed pace. Anyone who'd rather
// be in the app can speed it up here; the desktop shell is told so its NEXT launch matches,
// since that splash runs before this code exists.
const BOOT_SPEEDS = [[1, "ld_cinematic"], [2, "ld_normal"], [4, "ld_fast"]];
function bootSpeed() { const v = parseFloat(localStorage.getItem("dialog_boot_speed")); return v > 0 ? v : 1; }
function setBootSpeed(v) {
  localStorage.setItem("dialog_boot_speed", String(v));
  try { window.dialogDesktop && window.dialogDesktop.setBootSpeed && window.dialogDesktop.setBootSpeed(v); } catch {}
  try { window.Android && window.Android.setBootSpeed && window.Android.setBootSpeed(v); } catch {}
  renderBootSpeed();
}
function renderBootSpeed() {
  const box = $("ldOpts"); if (!box) return;
  const cur = bootSpeed();
  box.innerHTML = "";
  for (const [v, key] of BOOT_SPEEDS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ld-opt" + (v === cur ? " on" : "");
    b.textContent = t(key);
    b.onclick = () => setBootSpeed(v);
    box.appendChild(b);
  }
}
// Tell both shells on boot as well, so a fresh install matches without visiting settings.
try { setTimeout(() => { const v = bootSpeed();
  if (window.dialogDesktop && window.dialogDesktop.setBootSpeed) window.dialogDesktop.setBootSpeed(v);
  if (window.Android && window.Android.setBootSpeed) window.Android.setBootSpeed(v); }, 1500); } catch {}

// ================== Loading hints ==================
// Settings people never find because nothing points at them. The sign-in screen and the
// reconnect banner both have dead air; put a rotating one there.
const HINTS = [
  "hint_theme", "hint_pin", "hint_reply", "hint_search", "hint_draft", "hint_saved",
  "hint_mute", "hint_2fa", "hint_devices", "hint_export", "hint_activities", "hint_presence",
  "hint_forward", "hint_jump", "hint_select", "hint_bots",
];
let hintTimer = null;
function startBootHints() {
  const el = $("bootHint"); if (!el) return;
  let i = Math.floor(Math.random() * HINTS.length);
  const paint = () => { el.textContent = "💡 " + t(HINTS[i % HINTS.length]); i++; };
  paint();
  clearInterval(hintTimer);
  hintTimer = setInterval(paint, 7000);
}
function stopBootHints() { clearInterval(hintTimer); hintTimer = null; }

// ================== Awards ==================
// Badges on a profile. Automatic ones are granted server-side by rule; the rest are handed
// out by an admin. Rendering is the same either way.
function renderAwards(box, awards) {
  if (!box) return;
  const list = awards || [];
  box.innerHTML = list.map((a) =>
    `<span class="award" style="border-color:${escapeHtml(a.color || "#00ff5a")};color:${escapeHtml(a.color || "#00ff5a")}" title="${escapeHtml(a.name)}${a.description ? " — " + escapeHtml(a.description) : ""}">` +
    `<span class="aw-ico">${escapeHtml(a.icon || "🏅")}</span><span class="aw-name">${escapeHtml(a.name)}</span></span>`).join("");
  box.classList.toggle("hidden", !list.length);
}
async function loadAwards(login, box) {
  const { ok, data } = await api("/api/awards/" + encodeURIComponent(login), null, "GET");
  renderAwards(box, ok ? data.awards : []);
}
// A newly earned badge announces itself once.
socket.on("award", (a) => { if (a && a.name) notify(`${a.icon || "🏅"} ${t("award_earned", { name: a.name })}`); });
socket.on("award-granted", () => { if (profile) loadAwards(profile.login, $("profileAwards")); });

// ================== Rich Presence ==================
// What you're doing rides along with the normal presence broadcast, filtered per recipient on
// the server. The client just declares it; the privacy rules are not the client's business.
// (`myActivity` is the manual profile status text — this is the live one.)
let myRichPresence = null;
function setActivity(type, name, detail) {
  myRichPresence = type && name ? { type, name, detail: detail || "", since: Date.now() } : null;
  socket.emit("presence-activity", myRichPresence);
}
window.dialogSetActivity = setActivity;   // native shells / mini-apps can report a game or track
// The computer app (1.5+) finds games and music itself, if that was allowed in the new design's settings.
if (window.dialogDesktop && window.dialogDesktop.activity) {
  const say = (l) => { myRichPresence = (l && l[0]) || null; socket.emit("presence-activity", l || []); }, look = () => window.dialogDesktop.activity.do("watch", true).then((l) => { if (l && l.length) say(l); }).catch(() => {});
  window.dialogDesktop.activity.on(say); socket.on("connect", () => setTimeout(look, 3000)); setTimeout(look, 3000);
}
// Friends' activities, for the chat list and profiles.
const activities = new Map();             // login -> {type,name,detail,since}
// Logins known to be bots. A bot is an account but not a user, so it never counts toward
// "how many friends do I have".
const botLoginCache = new Set();
const devices = new Map();                // login -> "mobile" | "desktop" | "web"
const inCallLogins = new Set();           // logins currently sitting in a call I can see
function activityLine(a) {
  if (!a) return "";
  const verb = a.type === "playing" ? t("rp_playing") : a.type === "listening" ? t("rp_listening") : t("rp_watching");
  return verb + " " + a.name + (a.detail ? " — " + a.detail : "");
}

// ---- Privacy UI (Settings → Preferences) ----
let rpHidden = new Set();
async function refreshPresencePrivacy() {
  const { ok, data } = await api("/api/presence-privacy", null, "GET");
  if (!ok) return;
  const sw = $("prefRichPresence"); if (sw) sw.checked = !!data.on;
  rpHidden = new Set(data.hidden || []);
  renderRpHideList("");
  const row = $("rpHideRow"); if (row) row.classList.toggle("hidden", !data.on);
}
function renderRpHideList(filter) {
  const box = $("rpHideList"); if (!box) return;
  box.innerHTML = "";
  const q = (filter || "").toLowerCase();
  for (const l of (relations.friends || [])) {
    if (q && !l.toLowerCase().includes(q)) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "fp-chip" + (rpHidden.has(l) ? " on" : "");
    b.textContent = l;
    b.onclick = async () => {
      const hide = !rpHidden.has(l);
      if (hide) rpHidden.add(l); else rpHidden.delete(l);
      b.classList.toggle("on", hide);
      await api("/api/presence-privacy", { target: l, hidden: hide });
    };
    box.appendChild(b);
  }
}
$("rpHideSearch") && ($("rpHideSearch").oninput = (e) => renderRpHideList(e.target.value));
$("prefRichPresence") && ($("prefRichPresence").addEventListener("change", async (e) => {
  await api("/api/presence-privacy", { on: e.target.checked });
  const row = $("rpHideRow"); if (row) row.classList.toggle("hidden", !e.target.checked);
}));

// ---------- Ban reason picker (admin) ----------
// The common cases are one tap; anything else is typed. The chosen code is stored on the user
// and echoed back at login, so a banned account is told WHY instead of just being refused.
const BAN_PRESETS = ["ban_spam", "ban_harassment", "ban_nsfw", "ban_scam", "ban_evasion", "ban_illegal", "ban_underage"];
let banTarget = null, banPreset = null;
function openBanModal(login) {
  banTarget = login; banPreset = null;
  $("banWho").textContent = t("adm_confirm_ban", { login });
  $("banOther").value = "";
  const box = $("banPresets"); box.innerHTML = "";
  for (const code of BAN_PRESETS) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "ban-preset"; b.textContent = t(code); b.dataset.code = code;
    b.onclick = () => {
      banPreset = banPreset === code ? null : code;
      box.querySelectorAll(".ban-preset").forEach((x) => x.classList.toggle("on", x.dataset.code === banPreset));
      if (banPreset) $("banOther").value = "";     // a preset and free text are mutually exclusive
    };
    box.appendChild(b);
  }
  $("banModal").classList.remove("hidden");
}
$("banOther") && ($("banOther").oninput = () => {
  if (!$("banOther").value.trim()) return;
  banPreset = null;
  $("banPresets").querySelectorAll(".ban-preset").forEach((x) => x.classList.remove("on"));
});
$("banClose") && ($("banClose").onclick = () => $("banModal").classList.add("hidden"));
$("banCancel") && ($("banCancel").onclick = () => $("banModal").classList.add("hidden"));
$("banModal") && $("banModal").addEventListener("click", (e) => { if (e.target === $("banModal")) $("banModal").classList.add("hidden"); });
$("banConfirm") && ($("banConfirm").onclick = async () => {
  const reason = banPreset || $("banOther").value.trim();
  if (!reason) { notify(t("ban_reason_required")); return; }
  const login = banTarget;
  $("banModal").classList.add("hidden");
  const { ok, data } = await api("/api/admin/ban", { login, banned: true, reason });
  if (!ok) { notify((data && data.error) || "error"); return; }
  notify(t("adm_done_ban", { login }));
  window.dispatchEvent(new CustomEvent("admin-refresh"));
});

// ================== Group invitations (add requests) ==================
// Being added to a group is a request now. It arrives live as a popup; ignoring the popup for a
// minute just closes it — the request itself stays pending and shows up in Settings → Group.
const GROUP_INVITE_TIMEOUT = 60000;
let giQueue = [], giCurrent = null, giTimer = null, giTick = null;
function showGroupInvite(inv) {
  giQueue.push(inv);
  if (!giCurrent) nextGroupInvite();
}
function nextGroupInvite() {
  clearTimeout(giTimer); clearInterval(giTick);
  giCurrent = giQueue.shift() || null;
  const modal = $("groupInviteModal"); if (!modal) return;
  if (!giCurrent) { modal.classList.add("hidden"); return; }
  $("giName").textContent = giCurrent.groupName || t("group");
  $("giFrom").textContent = t("group_invite_from", { name: giCurrent.fromName || giCurrent.fromLogin });
  $("giAva").innerHTML = `<img src="/api/group-avatar/${giCurrent.groupId}?v=${avaVer}" data-fallback="group">`;
  modal.classList.remove("hidden");
  // Visible countdown so the popup closing itself doesn't look like a bug.
  let left = Math.round(GROUP_INVITE_TIMEOUT / 1000);
  const paint = () => { const el = $("giTimer"); if (el) el.textContent = t("group_invite_timer", { n: left }); };
  paint();
  giTick = setInterval(() => { left--; paint(); if (left <= 0) clearInterval(giTick); }, 1000);
  giTimer = setTimeout(() => { closeGroupInvite(); notify(t("group_invite_moved")); }, GROUP_INVITE_TIMEOUT);
}
function closeGroupInvite() {
  clearTimeout(giTimer); clearInterval(giTick);
  giCurrent = null;
  $("groupInviteModal") && $("groupInviteModal").classList.add("hidden");
  refreshGroupInvites();
  if (giQueue.length) setTimeout(nextGroupInvite, 260);
}
async function answerGroupInvite(id, action) {
  const { ok, data } = await api(`/api/group-invites/${id}/${action}`, {});
  if (ok && action === "accept") {
    await loadGroups();
    notify(t("group_invite_accepted"));
    const c = chats.get("@grp:" + (data.groupId || ""));
    if (c) openChat(c);
  }
  refreshGroupInvites();
}
$("giAccept") && ($("giAccept").onclick = async () => { const inv = giCurrent; closeGroupInvite(); if (inv) await answerGroupInvite(inv.id, "accept"); });
$("giDeny") && ($("giDeny").onclick = async () => { const inv = giCurrent; closeGroupInvite(); if (inv) await answerGroupInvite(inv.id, "decline"); });
$("giClose") && ($("giClose").onclick = () => closeGroupInvite());     // close ≠ answer: it stays pending
$("groupInviteModal") && $("groupInviteModal").addEventListener("click", (e) => { if (e.target === $("groupInviteModal")) closeGroupInvite(); });
socket.on("group-invite", (inv) => { if (inv && inv.id) { showGroupInvite(inv); refreshGroupInviteCount(); } });

// The badge on the Group settings tab. Kept in its own function so it can run at startup
// and on every invite event — not only while the pane is open.
function setGroupInviteBadge(n) {
  const b = $("groupTabBadge"); if (!b) return;
  b.textContent = n > 99 ? "99+" : String(n);
  b.classList.toggle("show", n > 0);
}
async function refreshGroupInviteCount() {
  const { ok, data } = await api("/api/group-invites", null, "GET");
  setGroupInviteBadge(ok ? ((data.invites || []).length) : 0);
}
// The same requests, listed at the top of Settings → Group.
async function refreshGroupInvites() {
  const { ok, data } = await api("/api/group-invites", null, "GET");
  const rows = (ok && data.invites) || [];
  setGroupInviteBadge(rows.length);
  const box = $("gsInviteList"); if (!box) return;
  box.innerHTML = "";
  $("gsInviteEmpty") && $("gsInviteEmpty").classList.toggle("hidden", rows.length > 0);
  $("gsInviteCard") && $("gsInviteCard").classList.toggle("hidden", false);
  for (const r of rows) {
    const row = document.createElement("div"); row.className = "contact-row";
    row.innerHTML = `<div class="avatar grp" style="width:32px;height:32px"><img src="/api/group-avatar/${r.groupId}?v=${avaVer}" data-fallback="group"></div>` +
      `<span class="c-name">${escapeHtml(r.groupName || "")}</span><span class="c-mutual">${escapeHtml(t("group_invite_from", { name: r.fromLogin }))}</span>`;
    const ok2 = document.createElement("button"); ok2.className = "c-icon-btn"; ok2.title = t("accept_request"); ok2.innerHTML = window.ICON.check || "✓";
    ok2.onclick = () => answerGroupInvite(r.id, "accept");
    const no = document.createElement("button"); no.className = "c-icon-btn danger"; no.title = t("decline"); no.innerHTML = window.ICON.close || "✕";
    no.onclick = () => answerGroupInvite(r.id, "decline");
    row.appendChild(ok2); row.appendChild(no);
    box.appendChild(row);
  }
}

// ---------- Открытие чата ----------
// 18+ groups: a warning first, once until the tab is closed. Who never said how old they are is asked by the server's "age-needed".
const adultRooms = new Set(), adultSeen = (room) => { const l = JSON.parse(sessionStorage.getItem("dialog_adult_ok") || "[]"); if (room) sessionStorage.setItem("dialog_adult_ok", JSON.stringify([...l, room])); return l; };
function askAge(room) {
  const m = document.createElement("div"); m.className = "modal"; m.innerHTML = `<div class="modal-card age-card"><div class="modal-title">${escapeHtml(t("adult_title"))}</div><p>${escapeHtml(t("adult_ask"))}</p><input type="date" class="field" min="1900-01-01" max="${new Date().toISOString().slice(0, 10)}"/><small>${escapeHtml(t("adult_born_d"))}</small><div class="modal-actions"><button type="button" class="btn-ghost">${escapeHtml(t("no"))}</button><button type="button" class="btn-primary">${escapeHtml(t("adult_go"))}</button></div></div>`;
  const [no, go] = m.querySelectorAll("button"); no.onclick = () => m.remove();
  go.onclick = async () => { const born = m.querySelector("input").value; if (!born) return; const { ok, data } = await api("/api/v2/age", { born }); m.remove(); if (!ok) return notify(t("err_generic")); if (!data.adult) return notify(t("adult_young")); adultRooms.add(room); const c = chats.get(room); if (c) openChat(c); };
  document.body.appendChild(m); m.querySelector("input").focus();
}
socket.on("age-needed", ({ room, young }) => { if (myRoom === room) { $("messages").innerHTML = ""; $("composer").classList.add("hidden"); } if (young) notify(t("adult_young")); else askAge(room); });
function openChat(c) {
  if (adultRooms.has(c.key) && !adultSeen().includes(c.key)) { if (!confirm(t("adult_warn", { name: c.name }))) return; adultSeen(c.key); }
  c = upsertChat(c);
  // How many messages were unread when we walked in — the "unread from here" divider is placed
  // that many messages up once history lands. Read before c.unread is cleared below.
  pendingUnread = Number(c.unread) || 0;
  activeKey = c.key; myRoom = c.key; curKind = c.type; curTitle = c.name; c.unread = 0; c.mentioned = false;
  // Nothing from the previous chat may survive the switch.
  clearReply(); exitSelectMode(); renderPinned(null); pendingJumpId = null; clearTyping(); vpCur = null; renderClPlayer();
  const csb = $("chatSearch"); if (csb) csb.classList.add("hidden");
  const cfb = $("chatFavs"); if (cfb) cfb.classList.add("hidden");
  loadFavIds();   // which messages in this room are starred
  dismissNotif(c.key);
  socket.emit("join", IS_NATIVE && authToken ? { room: c.key, token: authToken, login: profile?.login } : { room: c.key }); // звонок НЕ завершаем — он живёт отдельно
  watermarkSnapshotApplied = false; // следующий watermark-снимок — это первый для новой комнаты, пересчитываем
  setTimeout(() => markDeliveredSeenUpToLast(), 300); // отметить переписку как доставленную/просмотренную
  $("emptyState").classList.add("hidden");
  $("chatHead").classList.remove("hidden"); $("messages").classList.remove("hidden"); $("composer").classList.remove("hidden");
  curChannel = false; applyChannelUI();   // reset channel state on open; loadGroupMembers re-applies for channels
  playChatAnim("open");
  $("messages").innerHTML = "";
  showMsgSkeletons(); // placeholder until history arrives
  $("chatTitle").textContent = c.name;
  renderSecretBadge();     // 🔒 marker if this DM is a Secret chat
  if (c.type === "group") {
    $("chatSub").textContent = t("room_sub_group");
  } else {
    const st = presence.get(c.login);
    const act = activities.get(c.login);
    // A friend's activity is more interesting than "online" — show it when we have one.
    $("chatSub").textContent = act ? activityLine(act) : (st ? t("status_" + st) : t("room_sub_dm"));
  }
  $("chatAva").className = "avatar ch-ava" + (c.type === "group" ? " grp" : "");
  $("chatAva").setAttribute("data-login", c.type === "dm" ? c.login : "");
  if (c.type === "group") {
    $("chatAva").innerHTML = `<img src="/api/group-avatar/${c.id}?v=${avaVer}" data-fallback="group">`;
  } else {
    const st = presence.get(c.login);
    $("chatAva").innerHTML = `<img src="${avaUrl(c.login)}" data-fallback="remove">${initials(c.name)}<span class="st-dot ch-status st-${statusClass(st)}"></span>`;
  }
  // Title для чат-аватара: DM → open_profile (мини-профиль собеседника), группа → settings overlay
  // (пейн «groups»). Ставим напрямую .title — applyI18n() бежит только в init, поэтому меняем
  // по факту смены чата, а не через data-i18n-title.
  $("chatAva").title = t(c.type === "group" ? "group_settings" : "open_profile");
  // DM: the name in the header opens their profile too (like Discord's header).
  const ct = $("chatTitle"); if (ct) { if (c.type === "dm" && c.login) { ct.setAttribute("data-profile", c.login); ct.setAttribute("role", "button"); ct.tabIndex = 0; } else { ct.removeAttribute("data-profile"); ct.removeAttribute("role"); ct.removeAttribute("tabindex"); } }
  updateBotCmds(c);
  $("muteBtn").innerHTML = isMuted(c.key) ? window.ICON.bellOff : window.ICON.bell;
  restoreDraft();
  syncBlockComposer();
  $("app").classList.add("in-chat");
  // боковая панель участников для групп (на десктопе)
  groupMembers = [];
  $("infoBtn").classList.toggle("hidden", c.type !== "group");
  if (c.type === "group") { loadGroupMembers(); if (!isMobile()) { $("infoTitle").textContent = t("group_info"); $("infoPanel").classList.remove("hidden"); } }
  else if (c.type === "dm") $("infoPanel").classList.add("hidden");
  renderChatList($("searchInput").value);
  if (call.active && c.key === call.roomKey) call.minimized = false; // вернулись в чат звонка
  syncCallUI(); updateCallButton();
  applyWallpaper();
  setTimeout(scrollDown, 50); // scroll to newest when opening/reopening a chat
  pushState();
}
function syncBlockComposer() {
  if (!myRoom || !myRoom.startsWith("@dm:")) return;
  const partner = myRoom.slice(4).split("~").find((l) => l !== profile.login);
  const isBlocked = partner && blocked.has(partner);
  const isBlockedBy = partner && blockedBy.has(partner);
  // "Closed DMs": partner accepts DMs from friends only, and you aren't one → the
  // composer reads as blocked (add them as a friend to reach them).
  const dmClosed = partner && curPartner && curPartner.login === partner && !curPartner.isBot &&
    !curPartner.dmOpen && !(relations.friends || []).includes(partner);
  const blockedMsg = isBlockedBy ? t("blocked_by_user") : isBlocked ? t("blocked_msg_send") : dmClosed ? t("dm_closed_notice") : "";
  if (blockedMsg) {
    $("composer").classList.add("hidden");
    let bn = document.getElementById("blockNotice");
    if (!bn) { bn = document.createElement("div"); bn.id = "blockNotice"; bn.className = "block-notice"; $("messages").after(bn); }
    bn.textContent = blockedMsg;
  } else {
    $("composer").classList.remove("hidden");
    const bn = document.getElementById("blockNotice"); if (bn) bn.remove();
  }
}
// Leaving a chat for the list. EVERY way out goes through here — the ‹ button, the Android
// hardware back (window.dialogOnBack) and a browser Back that popped the chat URL — so the
// pane always slides off instead of some paths cutting to the list instantly.
function exitChatToList() {
  const app = $("app");
  if (!app || !app.classList.contains("in-chat")) return;
  const reveal = () => { app.classList.remove("in-chat"); activeKey = ""; renderChatList($("searchInput").value); };
  const chat = $("chatPane");
  if (chat && isMobile()) {
    // Reveal + render the contact list FIRST so it sits under the chat as it slides off to
    // the right — otherwise the list stays display:none behind the pane and you see black
    // until the animation ends. .mob-leaving keeps the chat as a fixed overlay meanwhile.
    reveal();
    chat.classList.add("mob-leaving");
    setTimeout(() => chat.classList.remove("mob-leaving"), 300);
  } else reveal();
}
window.exitChatToList = exitChatToList; // router.js (popstate) calls it across files
$("backBtnMobile").onclick = $("esBackBtn").onclick = exitChatToList;
$("muteBtn").onclick = () => { if (!myRoom) return; openMuteMenu($("muteBtn"), myRoom); };
$("infoBtn").onclick = () => {
  if (!myRoom) return;
  renderMembers();
  $("infoTitle").textContent = curKind === "group" ? (curChannel ? t("channel_info") : t("group_info")) : t("info");
  $("infoPanel").classList.toggle("hidden");
};
$("infoClose").onclick = () => $("infoPanel").classList.add("hidden");

// ---------- Меню чата (⋮) ----------
// ── Secret DMs (E2E) ──────────────────────────────────────────────────────────
// Per-DM opt-in. `secretRooms` = the DM keys the user has turned encryption on
// for (remembered locally). A message is encrypted only when the room is secret
// AND we could fetch the peer's device keys.
let secretRooms = new Set();
try { secretRooms = new Set(JSON.parse(localStorage.getItem("dialog_secret") || "[]")); } catch {}
function saveSecret() { try { localStorage.setItem("dialog_secret", JSON.stringify([...secretRooms])); } catch {} }
function isSecret(room) { return secretRooms.has(room); }
function dmPeer(room) { return room && room.startsWith("@dm:") ? room.slice(4).split("~").find((l) => l !== profile.login) : null; }

// Publish this device's public key once per session (so peers can encrypt to it).
async function registerE2eKey() {
  if (!window.E2E || !E2E.available()) return;
  try { await api("/api/e2e/keys", { deviceId: E2E.deviceId(), pubkey: await E2E.spki() }); } catch {}
}
// Fetch a peer's device keys plus our own other devices (so our other devices,
// and the sender, can also read the message).
async function e2eRecipients(peer) {
  const mine = (await api("/api/e2e/keys/" + encodeURIComponent(profile.login), null, "GET")).data;
  const theirs = (await api("/api/e2e/keys/" + encodeURIComponent(peer), null, "GET")).data;
  const all = [...((mine && mine.devices) || []), ...((theirs && theirs.devices) || [])];
  return { devices: all, peerCount: ((theirs && theirs.devices) || []).length };
}
async function toggleSecret() {
  if (curKind !== "dm" || !myRoom) return;
  if (isSecret(myRoom)) { secretRooms.delete(myRoom); saveSecret(); notify(t("e2e_off")); renderSecretBadge(); return; }
  if (!window.E2E || !E2E.available()) { notify(t("e2e_unsupported")); return; }
  await registerE2eKey();
  const peer = dmPeer(myRoom);
  const { peerCount } = await e2eRecipients(peer);
  if (!peerCount) { notify(t("e2e_peer_nokeys")); return; }  // peer hasn't opened Dialog on a device that supports it
  secretRooms.add(myRoom); saveSecret(); notify(t("e2e_on")); renderSecretBadge();
}
async function decryptBubble(el) {
  if (!el || el.dataset.done) return;
  el.dataset.done = "1";
  const env = el.getAttribute("data-e2e") || "";
  const pt = (window.E2E && E2E.available()) ? await E2E.decrypt(env) : null;
  if (pt == null) { el.innerHTML = `<span class="e2e-locked">🔒 ${escapeHtml(t("e2e_unavailable"))}</span>`; return; }
  el.classList.add("e2e-open"); el.textContent = "";
  el.innerHTML = formatMessage(pt);
}
function renderSecretBadge() {
  const head = $("chatTitle"); if (!head) return;
  let b = document.getElementById("secretBadge");
  if (isSecret(myRoom)) {
    if (!b) { b = document.createElement("span"); b.id = "secretBadge"; b.className = "secret-badge"; b.textContent = "🔒"; b.title = t("e2e_on"); head.appendChild(b); }
  } else if (b) b.remove();
}
async function showFingerprint() {
  const peer = dmPeer(myRoom); if (!peer) return;
  const mine = (await api("/api/e2e/keys/" + encodeURIComponent(profile.login), null, "GET")).data;
  const theirs = (await api("/api/e2e/keys/" + encodeURIComponent(peer), null, "GET")).data;
  const spkis = [...((mine&&mine.devices)||[]), ...((theirs&&theirs.devices)||[])].map((d) => d.spki);
  const fp = await E2E.fingerprint(spkis);
  await askText(t("e2e_fingerprint"), fp, "", { multiline: true });
}

$("chatMenuBtn").onclick = (e) => {
  e.stopPropagation(); const menu = $("chatMenu");
  // .chat-head keeps a transform (chatChromeIn fills forwards), and a transformed ancestor
  // becomes the containing block for position:fixed — so this menu was being placed relative
  // to the header and landed off-screen on desktop. Every other menu lives on <body>; so does
  // this one now.
  if (menu.parentElement !== document.body) document.body.appendChild(menu);
  if (!menu.classList.contains("hidden")) { menu.classList.add("hidden"); return; }
  menu.innerHTML = "";
  const item = (label, icon, fn, danger) => { const b = document.createElement("button"); if (danger) b.className = "danger"; b.innerHTML = (window.ICON[icon] || "") + "<span>" + label + "</span>"; b.onclick = () => { menu.classList.add("hidden"); fn(); }; menu.appendChild(b); };
  // The ⋮ is the OPEN chat's full action set. Everything here is otherwise only reachable by
  // long-pressing / right-clicking the row in the list (pin · new group · close DM) or from
  // a panel two taps away — this is the discoverable copy, so keep the two in sync.
  const c = chats.get(myRoom);
  const isChannel = curKind === "group" && curChannel;
  if (c) item(c.pinned ? t("unpin_chat") : t("pin_chat"), c.pinned ? "pinOff" : "pin", () => togglePin(c));
  item(t("search_in_chat"), "search", () => toggleChatSearch());
  item(t("favs_title"), "bookmark", () => toggleChatFavs());
  item(t("jump_to_date"), "calendar", () => { $("jumpModal").classList.remove("hidden"); setTimeout(() => $("jumpDate").focus(), 30); });
  // Queue a post for later — the same posting rule as live messages (channel → owner only).
  if (curKind === "group" && (!curChannel || groupOwner)) item(t("schedule_post"), "clock", () => openSchedule());
  if (curKind === "group") {
    // Wallpaper — эстетический пункт, не чат-контроль. Пункты ниже — control.
    item(t("chat_wallpaper"), "image", () => openChatBgModal());
    // Овнер добавляет напрямую, не-овнер — предлагает (та же модалка, режим решается в openAddMembers).
    item(groupOwner ? t("add_member_btn") : t("suggest_member_btn"), "userPlus", () => openAddMembers());
    item(isChannel ? t("channel_settings") : t("group_settings"), "settings", () => openSettings("groups", true));
    // deleteChat() уже спрашивает confirm(leave_group) — второй confirm здесь давал два диалога подряд.
    item(isChannel ? t("leave_channel_btn") : t("leave_group_btn"), "logOut", () => leaveCurrentGroup(), true);
  } else if (curKind === "dm") {
    const partner = myRoom.slice(4).split("~").find((l) => l !== profile.login);
    const isB = blocked.has(partner);
    if (c) item(t("new_group_with", { name: c.name || partner }), "users", () => openCreateGroup(partner));
    item(t("chat_wallpaper"), "image", () => openChatBgModal());
    item(isB ? t("unblock_user") : t("block_user"), "block", () => block(partner, isB ? "unblock" : "block"), !isB);
    // Close = hide the DM but keep the history (reopening restores it); Delete wipes it.
    item(isSecret(myRoom) ? t("e2e_stop") : t("e2e_start"), "shield", () => toggleSecret());
    if (isSecret(myRoom)) item(t("e2e_verify"), "check", () => showFingerprint());
    item(t("dm_settings"), "sliders", () => openDmSettings());
    if (c) item(t("close_dm"), "close", () => closeDm(c));
    item(t("delete_chat"), "trash", () => { if (c) deleteChat(c); }, true);
  }
  menu.classList.remove("hidden");
  // позиционируем фикс-меню под кнопкой, прижимая к правому краю (не вылезает за экран)
  const r = $("chatMenuBtn").getBoundingClientRect();
  menu.style.top = zpos((r.bottom + 4)) + "px";
  menu.style.left = zpos(Math.max(8, Math.min(r.right - zw(menu), innerWidth - zw(menu) - 8))) + "px";
};
document.addEventListener("click", (e) => { if (!e.target.closest(".chat-menu-wrap") && !e.target.closest(".chat-menu")) $("chatMenu").classList.add("hidden"); });
function leaveCurrentGroup() { const c = chats.get(myRoom); if (c) deleteChat(c); }

// ---------- Добавление/предложение участников (group) ----------
// Отдельная точка фхода от ⋮-меню и + над участниками → #addMemberModal. Один пейлоад, но ДВА
// режима: amMode='add' для овнера (POST /members), amMode='suggest' для не-овнера (POST /suggest),
// который создаёт заявку в pending-очередь и ждёт одобрения. gmAdd локально хранит выбранных.
let gmAdd = new Set();
let amMode = "add";     // 'add' | 'suggest' — определяется в openAddMembers() по data.owner
function syncAddMemberUI() {
  // Только овнер текущей открытой группы видит infoAddBtn (быстрое добавление). НЕ-овнер использует
  // только эту же модалку через ⋮-меню (suggest-режим) — так что infoAddBtn остатётся владельческим.
  const show = curKind === "group" && groupOwner;
  const infoBtn = $("infoAddBtn"); if (infoBtn) infoBtn.classList.toggle("hidden", !show);
}
async function openAddMembers() {
  if (curKind !== "group") return;
  const id = myRoom.slice(5);
  const { ok, data } = await api("/api/groups/" + id, null, "GET");
  if (!ok) return;
  amMode = (data.owner === profile.login) ? "add" : "suggest";
  // Сервер тоже проверит на '/members', но мы заранее выбираем endpoint чтобы клиент не шёл POST
  // с пустой формой и не получал 403. amTargetLogin остаётся null (это не redeem-флоу).
  amTargetLogin = null;
  const memberSet = new Set((data.members || []).map((m) => m.login));
  gmAdd.clear();
  // Подтянем свежие relations, если friends не загружались — пикер бывает пуст от старта сессии.
  if (!relations.friends.length) await loadRelations();
  renderAmPicker([...relations.friends].filter((l) => !memberSet.has(l)));
  $("amError").textContent = "";
  // Заголовок и кнопка подписи зависят от режима (i18n).
  const title = $("addMemberModal").querySelector(".modal-title");
  if (title) title.textContent = t(amMode === "add" ? "add_members_title" : "suggest_members_title");
  $("amConfirm").textContent = t(amMode === "add" ? "add_member_btn" : "suggest_member_btn");
  $("amConfirm").disabled = true;
  $("addMemberModal").classList.remove("hidden");
}
function renderAmPicker(candidates) {
  const box = $("amPicker"); box.innerHTML = "";
  $("amEmpty").classList.toggle("hidden", candidates.length > 0);
  candidates.forEach((l) => {
    const b = document.createElement("button"); b.className = "fp-chip"; b.textContent = l;
    b.onclick = () => {
      if (gmAdd.has(l)) { gmAdd.delete(l); b.classList.remove("on"); }
      else { gmAdd.add(l); b.classList.add("on"); }
      $("amConfirm").disabled = gmAdd.size === 0;
    };
    box.appendChild(b);
  });
}
$("amCancel").onclick = () => $("addMemberModal").classList.add("hidden");
$("addMemberModal").addEventListener("click", (e) => { if (e.target === $("addMemberModal")) $("addMemberModal").classList.add("hidden"); });
$("infoAddBtn").onclick = () => openAddMembers();
$("amConfirm").onclick = async () => {
  $("amError").textContent = "";
  if (curKind !== "group" || !gmAdd.size) return;
  const id = myRoom.slice(5);
  if (amMode === "add") {
    const payload = { add: [...gmAdd] };
    const { ok, data } = await api("/api/groups/" + id + "/members", payload);
    if (!ok) { $("amError").textContent = data.error || "Couldn't add members"; return; }
    notify(t("invite_sent_to", { names: payload.add.join(", ") }));   // they must accept now
  } else {
    // suggest: comma-list на сервере перебирает и молча пропускает уже-участников / несуществующих.
    const payload = { target: [...gmAdd].join(",") };
    const { ok, data } = await api("/api/groups/" + id + "/suggest", payload);
    if (!ok) { $("amError").textContent = data.error || "error"; return; }
    notify(data?.created ? t("redeem_pending") : t("redeem_already"));
  }
  gmAdd.clear();
  $("addMemberModal").classList.add("hidden");
  loadGroupMembers();
  loadGroups();
};

// ---------- Настройки группы (живёт в settingsOverlay → пейн groups) ----------
let gsId = null, gsOwner = false, gsAvatar = null, gsBanner, gsAdd = new Set();   // gsBanner: undefined = untouched, "" = remove, data URL = new
// Заполняет пейн groups в #settingsOverlay. Если группа не открыта — показывает placeholder.
async function populateGroupSettingsPane() {
  refreshGroupInvites();   // invitations show regardless of whether a group is open
  const placeholder = $("groupPanelPlaceholder"); const body = $("groupSettingsBody");
  if (curKind !== "group") {
    if (placeholder) placeholder.classList.remove("hidden");
    if (body) body.classList.add("hidden");
    return { ok: true, noGroup: true }; // placeholder — это успешный рендер (без API-вызова), кешируем
  }
  gsId = myRoom.slice(5); gsAvatar = null; gsBanner = undefined; gsAdd.clear();
  if (placeholder) placeholder.classList.add("hidden");
  if (body) body.classList.remove("hidden");
  const { ok, data } = await api("/api/groups/" + gsId, null, "GET");
  if (!ok) {
    const err = $("gsError"); if (err) err.textContent = t("err_load_group"); // без i18n — отдельный ключ «t(\"err_*\")» в словаре не подходит
    return { ok: false };
  }
  gsOwner = data.owner === profile.login;
  // Discover listing (owner-only UI, enforced server-side too).
  const pub = $("gsPublic"); if (pub) { pub.checked = !!data.isPublic; pub.disabled = !gsOwner; }
  const abt = $("gsAbout"); if (abt) { abt.value = data.about || ""; abt.disabled = !gsOwner; }
  // 'is-owner' модификатор вешаем на сам #settingsOverlay вместо удалённого модала
  $("settingsOverlay").classList.toggle("is-owner", gsOwner);
  $("gsError").textContent = "";
  $("gsName").value = data.name; $("gsName").disabled = !gsOwner;
  $("gsAvaImg").src = "/api/group-avatar/" + gsId + "?v=" + Date.now();
  $("gsAvaImg").onerror = () => { $("gsAvaImg").style.display = "none"; $("gsAvaInit").style.display = "block"; };
  $("gsAvaImg").style.display = "block"; $("gsAvaInit").style.display = "none";
  showGsBanner("/api/group-banner/" + gsId + "?v=" + Date.now(), data.name);
  const box = $("gsMembers"); box.innerHTML = "";
  data.members.forEach((m) => {
    const row = document.createElement("div"); row.className = "contact-row";
    const ownerTag = m.login === data.owner ? `<span class="owner-tag">(${t("owner")})</span>` : "";
    row.innerHTML = `<div class="avatar" data-login="${m.login}" data-profile="${m.login}" role="button" tabindex="0" style="width:30px;height:30px;font-size:13px"><img src="${avaUrl(m.login)}" data-fallback="remove">${initials(m.name)}</div><span class="c-name" data-profile="${m.login}" role="button" tabindex="0">${escapeHtml(m.name)}</span>${ownerTag}`;
    if (gsOwner && m.login !== data.owner) { const b = document.createElement("button"); b.className = "danger"; b.textContent = t("remove"); b.onclick = () => removeGroupMember(m.login); row.appendChild(b); }
    box.appendChild(row);
  });
  const memberSet = new Set(data.members.map((m) => m.login));
  const addBox = $("gsAddPick"); addBox.innerHTML = "";
  relations.friends.filter((l) => !memberSet.has(l)).forEach((l) => {
    const b = document.createElement("button"); b.className = "fp-chip"; b.textContent = l;
    b.onclick = () => { if (gsAdd.has(l)) { gsAdd.delete(l); b.classList.remove("on"); } else { gsAdd.add(l); b.classList.add("on"); } };
    addBox.appendChild(b);
  });
  // Параллельный рефетч инвайтов + (если овнер) заявок сразу после основного рендера. Без
  // Promise.all пришлось бы делать последовательно — лишний RTT. Сетевые ошибки тихо проглатываем,
  // соответствующий раздел UI просто останется пустым (см. gsInviteEmpty / gsPendingEmpty).
  const [ir, pr] = await Promise.all([
    api("/api/groups/" + gsId + "/invites", null, "GET"),
    gsOwner ? api("/api/groups/" + gsId + "/pending", null, "GET") : Promise.resolve({ ok: false, data: {} }),
  ]);
  if (ir.ok) renderInviteList(ir.data.invites || []);
  if (gsOwner && pr.ok) renderPendingList(pr.data.pending || []);
  return { ok: true };
}
$("gsAvaBtn").onclick = () => $("gsAvaFile").click();
$("gsAvaFile").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  if (f.size > 15 * 1024 * 1024) { $("gsError").textContent = t("err_avatar_too_big"); return; }
  const out = await editImage(f, { shape: "square", sizes: [128, 256, 512], size: 256 });
  if (!out) return;
  gsAvatar = out; $("gsAvaImg").src = out; $("gsAvaImg").style.display = "block"; $("gsAvaInit").style.display = "none";
};
// Group banner: no image → the same name-seeded gradient Discover uses.
function showGsBanner(src, name) {
  const wrap = $("gsBanner"), img = $("gsBannerImg"); if (!wrap || !img) return;
  wrap.setAttribute("style", dirGradient((name || "") + "g" + gsId));
  img.onload = () => { wrap.classList.add("has-banner"); $("gsBannerRemove").classList.toggle("hidden", !gsOwner); };
  img.onerror = () => { wrap.classList.remove("has-banner"); img.removeAttribute("src"); $("gsBannerRemove").classList.add("hidden"); };
  wrap.classList.remove("has-banner"); $("gsBannerRemove").classList.add("hidden");
  if (src) img.src = src; else img.removeAttribute("src");
}
$("gsBannerBtn") && ($("gsBannerBtn").onclick = () => $("gsBannerFile").click());
$("gsBannerFile") && ($("gsBannerFile").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  if (f.size > 15 * 1024 * 1024) { $("gsError").textContent = t("err_avatar_too_big"); return; }
  const out = await editImage(f, { shape: "free", sizes: [512, 1024, 1600], size: 1024 });
  if (!out) return;
  gsBanner = out; showGsBanner(out, $("gsName").value);
});
$("gsBannerRemove") && ($("gsBannerRemove").onclick = () => { gsBanner = ""; showGsBanner("", $("gsName").value); });
$("gsSave").onclick = async () => {
  if (!gsOwner) return;
  const body = { name: $("gsName").value.trim() }; if (gsAvatar) body.avatar = gsAvatar; if (gsBanner !== undefined) body.banner = gsBanner;
  await api("/api/groups/" + gsId, body);
  if (gsAdd.size) await api("/api/groups/" + gsId + "/members", { add: [...gsAdd] });
  avaVer = Date.now(); closeSettings(); loadGroups();
};
async function removeGroupMember(login) { await api("/api/groups/" + gsId + "/members", { remove: login }); populateGroupSettingsPane(); }
$("gsLeave").onclick = () => { closeSettings(); if (confirm(t("leave_group"))) leaveCurrentGroup(); };
$("gsDelete").onclick = () => {
  if (!gsOwner) return;
  const gname = (chats.get("@grp:" + gsId) || {}).name || $("gsName")?.value || t("group");
  confirmByTyping({
    title: t("delete_group"), body: t("ctd_body"), name: gname, confirmLabel: t("delete_group"),
    onConfirm: async () => { const gid = gsId; await api("/api/groups/" + gid, null, "DELETE"); closeSettings(); },
  });
};

// ---------- Reusable "type the name to confirm" destructive dialog ----------
let _ctd = null;
function confirmByTyping({ title, body, name, confirmLabel, onConfirm }) {
  _ctd = { name: String(name || ""), onConfirm };
  $("ctdTitle").textContent = title || t("delete_group");
  if (body) $("ctdBody").textContent = body;
  $("ctdConfirmLabel").textContent = confirmLabel || t("delete_group");
  $("ctdNameText").textContent = _ctd.name;
  $("ctdCopyIc").innerHTML = window.ICON.copy || "⧉";
  const input = $("ctdInput");
  input.value = "";
  ctdValidate();
  $("confirmTypeModal").classList.remove("hidden");
  setTimeout(() => input.focus(), 30);
}
function ctdValidate() {
  const ok = _ctd && $("ctdInput").value.trim() === _ctd.name.trim() && _ctd.name.trim().length > 0;
  $("ctdConfirm").disabled = !ok;
  return ok;
}
function closeCtd() { $("confirmTypeModal").classList.add("hidden"); _ctd = null; }
$("ctdInput") && ($("ctdInput").oninput = ctdValidate);
$("ctdConfirm") && ($("ctdConfirm").onclick = () => { if (!ctdValidate()) return; const fn = _ctd.onConfirm; closeCtd(); if (fn) fn(); });
$("ctdCancel") && ($("ctdCancel").onclick = closeCtd);
$("ctdClose") && ($("ctdClose").onclick = closeCtd);
// Click the name chip to copy it (like the screenshot).
$("ctdName") && ($("ctdName").onclick = () => {
  if (!_ctd) return;
  copyToClipboard(_ctd.name);
  const chip = $("ctdName"); chip.classList.add("copied");
  setTimeout(() => chip.classList.remove("copied"), 1100);
});
// Keyboard: Ctrl/⌘+Enter confirms, Esc cancels — only while this modal is open.
document.addEventListener("keydown", (e) => {
  if ($("confirmTypeModal").classList.contains("hidden")) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeCtd(); }
  else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (ctdValidate()) { const fn = _ctd.onConfirm; closeCtd(); if (fn) fn(); } }
}, true);

// ---------- Group invites + pending queue (UI рисует; владельцу — pending, всем — инвайты) ----------
// Копирование в буфер с fallback на execCommand: navigator.clipboard требует user gesture и secure
// context, иначе promise reject — тогда используем textarea. В HTTP на ip-адресе это основной путь.
async function copyToClipboard(text) {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.focus(); ta.select();
    const ok = document.execCommand("copy"); document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}
function invExpiryLabel(ts) {
  const ms = ts - Date.now();
  if (ms <= 0) return t("invite_expired");
  const d = Math.floor(ms / 86400000);
  if (d >= 1) return t("invite_in_days", { n: d });
  const h = Math.max(1, Math.ceil(ms / 3600000));
  return t("invite_in_hours", { n: h });
}
function renderInviteList(invites) {
  const box = $("gsInviteList"); if (!box) return;
  box.innerHTML = "";
  $("gsInviteEmpty").classList.toggle("hidden", invites.length > 0);
  // Все участники видят все активные коды (прозрачность внутри группы). Revoke — овнер (любые)
  // или сам создатель (свои).
  invites.forEach((inv) => {
    const row = document.createElement("div"); row.className = "contact-row invite-row";
    const creator = inv.creator_login;
    const label = creator === profile.login ? t("you_suffix") : creator;
    const usesTxt = inv.max_uses != null ? `${inv.uses}/${inv.max_uses}` : `${inv.uses}·∞`;
    const expTxt = inv.expires != null ? invExpiryLabel(inv.expires) : t("invite_never_short");
    row.innerHTML = `<div class="avatar" data-login="${escapeHtml(creator)}" style="width:30px;height:30px;font-size:13px"><img src="${avaUrl(creator)}" data-fallback="remove">${initials(creator)}</div>`
      + `<span class="c-name">${escapeHtml(label)}<span class="owner-tag" style="margin-left:6px">#${inv.id}</span>`
      + `<span class="invite-tags"><span class="inv-tag" title="${t("invite_uses")}">${window.ICON.users || ""} ${usesTxt}</span><span class="inv-tag" title="${t("invite_expiry")}">${window.ICON.clock || ""} ${escapeHtml(expTxt)}</span></span></span>`;
    const canRevoke = gsOwner || creator === profile.login;
    if (canRevoke) {
      const b = document.createElement("button"); b.className = "danger"; b.textContent = t("invite_revoke");
      b.onclick = async () => {
        if (!confirm(t("invite_revoke") + "?")) return;
        await api("/api/groups/" + gsId + "/invites/" + inv.id, null, "DELETE");
        renderInviteList(invites.filter((x) => x.id !== inv.id));
      };
      row.appendChild(b);
    }
    box.appendChild(row);
  });
}
function renderPendingList(items) {
  const box = $("gsPendingList"); if (!box) return;
  box.innerHTML = "";
  $("gsPendingEmpty").classList.toggle("hidden", items.length > 0);
  items.forEach((p) => {
    const row = document.createElement("div"); row.className = "contact-row";
    const byName = p.invited_by === profile.login ? t("you_suffix") : p.invited_by;
    const label = p.name || p.login;
    row.innerHTML = `<div class="avatar" data-login="${escapeHtml(p.login)}" style="width:30px;height:30px;font-size:13px"><img src="${avaUrl(p.login)}" data-fallback="remove">${initials(label)}</div><span class="c-name">${escapeHtml(label)}<span class="owner-tag" style="margin-left:6px">${escapeHtml(t("pending_by", { name: byName }))}</span></span>`;
    const a = document.createElement("button"); a.textContent = "✓"; a.style.color = "var(--accent-300)";
    a.title = t("pending_approve");
    a.onclick = () => resolvePending(p.id, "approve");
    row.appendChild(a);
    const d = document.createElement("button"); d.className = "danger"; d.textContent = "✕";
    d.title = t("pending_decline");
    d.onclick = () => resolvePending(p.id, "decline");
    row.appendChild(d);
    box.appendChild(row);
  });
}
async function resolvePending(pid, action) {
  if (action === "approve" && !confirm(t("pending_approve") + "?")) return;
  if (action === "decline" && !confirm(t("pending_decline") + "?")) return;
  const { ok, data } = await api("/api/groups/" + gsId + "/pending/" + pid, { action });
  if (!ok) { const e = $("gsInviteError"); if (e) e.textContent = data.error || "error"; return; }
  // approve триггерит server-side group-updated через addGroupMembers: loadGroupMembers всё равно
  // подхватит через socket; локальный рефетч pending ниже — UI сразу отражает решение.
  const { ok: okList, data: dataList } = await api("/api/groups/" + gsId + "/pending", null, "GET");
  if (okList) renderPendingList(dataList.pending || []);
  if (action === "approve") loadGroupMembers();
}
$("gsGenerateCode").onclick = async () => {
  $("gsInviteError").textContent = "";
  const maxUses = Math.max(0, Number($("gsInviteUses")?.value) || 0);
  const days = Math.max(0, Number($("gsInviteDays")?.value) || 0);
  const { ok, data } = await api("/api/groups/" + gsId + "/invites", { maxUses, days });
  if (!ok) { $("gsInviteError").textContent = data.error || t("err_invite_create"); return; }
  // Endpoint возвращает plaintext ОДИН РАЗ (как пароль) — формируем полный URL и кладём в clipboard.
  // Fallback: буфер недоступен → показываем URL/код в тосте, чтобы пользователь мог скопировать вручную.
  const link = location.origin + (data.url || ("/?invite=" + encodeURIComponent(data.code || "")));
  const okCopy = await copyToClipboard(link);
  notify(t("invite_link_copied") + (okCopy ? "" : ": " + link));
  // Рефетч списка:创建атель увидит новую запись; revoke теперь доступен.
  const { ok: okList, data: dataList } = await api("/api/groups/" + gsId + "/invites", null, "GET");
  if (okList) renderInviteList(dataList.invites || []);
};
async function refreshGsLists(id) {
  // Работает только если активная группа соответствует интересующей И пейн groups сейчас открыт;
  // иначе пользователь не смотрит на UI — фоновый refresh будет лишней работой.
  if (curKind !== "group" || myRoom !== "@grp:" + id) return;
  if (!settingsOpen) return;
  const tab = $("settingsTabs")?.querySelector(".settings-tab.active")?.dataset.tab;
  if (tab !== "groups") return;
  const grpId = myRoom.slice(5);
  const [ir, pr] = await Promise.all([
    api("/api/groups/" + grpId + "/invites", null, "GET"),
    groupOwner ? api("/api/groups/" + grpId + "/pending", null, "GET") : Promise.resolve({ ok: false, data: {} }),
  ]);
  if (ir.ok) renderInviteList(ir.data.invites || []);
  if (groupOwner && pr.ok) renderPendingList(pr.data.pending || []);
}

// Capture URL ?invite=<code> на самом раннем этапе (top of file) — до login-flow. После авторизации
// enterApp() подхватит код из sessionStorage и вызовет redeemStoredInvite(). Сохраняем и снимаем
// query из адресной строки чтобы не «светить» код дальше по share.
// A shared theme link (/?theme=<id>): stash the id, strip it from the URL, and install it once
// we're authenticated (the install endpoint requires a session). Same shape as the invite flow.
function readThemeFromUrl() {
  try {
    const p = new URLSearchParams(location.search);
    const id = p.get("theme");
    if (!id || !/^\d+$/.test(id)) return;
    try { sessionStorage.setItem("dialog_theme_share", id); } catch {}
    const u = new URL(location.href);
    u.searchParams.delete("theme");
    history.replaceState(null, "", u.pathname + (u.searchParams.toString() ? "?" + u.searchParams.toString() : "") + u.hash);
  } catch {}
}
async function installSharedTheme() {
  let id;
  try { id = sessionStorage.getItem("dialog_theme_share"); } catch {}
  if (!id) return;
  try { sessionStorage.removeItem("dialog_theme_share"); } catch {}
  const { ok, data } = await api("/api/themes/" + id + "/install", {});
  if (!ok || !data.theme) return;
  let tokens = data.theme.tokens;
  if (typeof tokens === "string") { try { tokens = JSON.parse(tokens); } catch { return; } }
  applyUserTheme(tokens);
  notify(t("theme_imported", { name: data.theme.name }));
}

function readInviteFromUrl() {
  try {
    const p = new URLSearchParams(location.search);
    const c = p.get("invite");
    if (!c) return;
    try { sessionStorage.setItem("dialog_inv", c); } catch {}
    try {
      const u = new URL(location.href);
      u.searchParams.delete("invite");
      const next = u.pathname + (u.searchParams.toString() ? "?" + u.searchParams.toString() : "") + u.hash;
      history.replaceState(null, "", next);
    } catch {}
  } catch {}
}
async function redeemStoredInvite() {
  installSharedTheme().catch(() => {});
  refreshSessionExpiry().catch(() => {});   // a deadline set elsewhere still applies here
  refreshGroupInviteCount().catch(() => {});   // badge is right from the first paint
  let code;
  try { code = sessionStorage.getItem("dialog_inv"); } catch {}
  if (!code) return;
  // Удаляем сразу — при retry ниже (loginRequired) положим обратно. Защита от двойного POST.
  try { sessionStorage.removeItem("dialog_inv"); } catch {}
  const { ok, data } = await api("/api/groups/redeem", { code });
  if (!ok) return;
  if (data.loginRequired) {
    // Не залогинен — пусть висит до следующего enterApp(). Если token вообще нет, UI логина
    // покажется и пользователь сам выберет регистрацию или вход.
    try { sessionStorage.setItem("dialog_inv", code); } catch {}
    return;
  }
  if (data.status === "joined" || data.status === "already") {
    notify(t(data.status === "joined" ? "redeem_joined" : "redeem_already"));
    await loadGroups();
    if (data.group) openRoomByKey("@grp:" + data.group);
  } else if (data.status === "pending" || data.status === "duplicate") {
    // duplicate — пользователь уже предложил этого юзера ранее; UX одинаков с pending.
    notify(t("redeem_pending")); loadGroups();
  } else if (data.status === "invalid") {
    notify(t("redeem_invalid"));
  } else if (data.status === "expired") {
    notify(t("redeem_expired"));
  } else if (data.status === "used_up") {
    notify(t("redeem_used_up"));
  }
}
// group-updated: если пейн groups активен — перечитать; иначе просто обновить список чатов/панели.
// Если активна группа — перечитать её участников сразу (add/remove с любого клиента). Внутри
// loadGroupMembers уже есть защита от stale ответов (сверка myRoom === "@grp:" + id) и она же
// обновит groupOwner + renderMembers + syncAddMemberUI.
socket.on("group-updated", () => {
  loadGroups();
  if (curKind === "group") loadGroupMembers();
  if (curKind === "group" && settingsOpen && $("settingsTabs")?.querySelector('.settings-tab.active')?.dataset.tab === "groups") populateGroupSettingsPane();
});

// Invites + pending queue: сервер шлёт эти события когда кто-то создал/отозвал инвайт или
// появилась новая заявка / заявка была approve/decline. UI-списки в settings → groups перерисуем
// через refreshGsLists() если пейн сейчас открыт; тосты целевым юзерам — через notify().
socket.on("invite-created", (p) => refreshGsLists(p.id));
socket.on("invites-changed", (p) => refreshGsLists(p.id));
socket.on("pending-new", (p) => {
  refreshGsLists(p.id);
  // Тот, кого пригласили, получает тост «заявка отправлена» даже если пейн закрыт — иначе
  // действие invisible.
  if (profile && p.login === profile.login) notify(t("redeem_pending"));
  // Group owner gets a native heads-up that someone wants to join (approve in the app).
  else if (NATIVE && NATIVE.notify) {
    const g = chats.get("@grp:" + p.id);
    try { NATIVE.notify(t("group_join_req_title"), t("group_join_req_body", { login: p.login, group: (g && g.name) || ("#" + p.id) }), "@grp:" + p.id); } catch (e) {}
  }
});
socket.on("pending-resolved", (p) => {
  if (profile) notify(p.action === "approve" ? t("pending_approve") : t("pending_decline"));
  if (p.action === "approve") {
    loadGroups();
    if (curKind === "group" && String(p.id || p.group) === myRoom.slice(5)) loadGroupMembers();
  }
  refreshGsLists(p.id);
});
socket.on("group-deleted", ({ id }) => { const key = "@grp:" + id; chats.delete(key); if (myRoom === key) resetToEmpty(); if (settingsOpen) closeSettings(); renderChatList($("searchInput").value); });
socket.on("room-cleared", ({ room }) => { clearedChats.set(room, Date.now()); persistCleared(); if (chats.has(room)) { chats.delete(room); persistDMs(); if (myRoom === room) resetToEmpty(); renderChatList($("searchInput").value); } });

// ---------- Аватары ----------
function avaUrl(login) { return "/api/avatar/" + encodeURIComponent(login || "") + "?v=" + avaVer; }
function bannerUrl(login) { return "/api/banner/" + encodeURIComponent(login || "") + "?v=" + avaVer; }
function initials(n) { 
  // Берём ПЕРВЫЙ непробельный символ имени; пустая/пробельная строка → "?", чтобы аватар никогда
  // не оказался пустым. Раньше было `(n || "?").trim().charAt(0)` — а при name=" " (truthy!)
  // trim() возвращал пустую строку, charAt(0) давал "", аватар выглядел blank-квадратом.
  const s = String(n == null ? "" : n).trim();
  return (s.charAt(0) || "?").toUpperCase();
}
function setMyAvatar() { const a = $("myAvatar"); a.setAttribute("data-login", profile.login); a.innerHTML = `<img src="${avaUrl(profile.login)}" data-fallback="remove">${initials(myName)}<span class="st-dot ci-status st-${statusClass(myStatus === "invisible" ? "offline" : myStatus)}"></span>`; }

// ---------- Создание новой группы с друзьями ----------
// (#newchat пейн в #settingsOverlay удалён → новая группа создаётся через #createGroupModal.
// Точки входа: + в хедере чатлиста (#newGroupBtn) и CTA empty-state (#emptyNewGroup). Один и тот
// же flow, одна и та же модалка из двух мест.)
let cgPicked = new Set();    // логин → выбранный для новой группы
let cgAvatar = null;          // dataURL или null (опциональный логотип)
let cgFriends = [];           // отфильтрованный список при search
function openCreateGroup(preselect) {
  if (!profile) return;
  cgPicked.clear(); cgAvatar = null; cgFriends = [];
  const ch = $("cgChannel"); if (ch) ch.checked = false;
  if (preselect && preselect !== profile.login) cgPicked.add(preselect); // e.g. "New group with @x"
  const nameInp = $("cgName"); if (nameInp) nameInp.value = "";
  const search = $("cgSearch"); if (search) search.value = "";
  if (!relations.friends.length) loadRelations().then(() => renderCgPicker());
  else renderCgPicker();
  $("cgAvaImg").style.display = "none";
  $("cgAvaInit").style.display = "grid";
  $("cgAvaImg").src = "";
  $("cgAvaInit").textContent = "#";
  $("cgAvaClear").classList.add("hidden");
  $("cgError").textContent = "";
  updateCgCount();
  $("cgCreate").disabled = true;
  $("createGroupModal").classList.remove("hidden");
  setTimeout(() => nameInp?.focus(), 50);
}
function closeCreateGroup() {
  $("createGroupModal").classList.add("hidden");
  const p = $("cgPicker"); if (p) p.innerHTML = "";
  const err = $("cgError"); if (err) err.textContent = "";
}
function renderCgPicker() {
  const q = ($("cgSearch")?.value || "").trim().toLowerCase();
  // Любой подходящий суффикс матчится — username быстрее печатать, но display name тоже полезен.
  cgFriends = (relations.friends || []).filter((l) => l.toLowerCase().includes(q));
  // Если есть relations.friendsNames (login→name), фильтруем по имени тоже. Раньше этот маппинг
  // не хранился на клиенте; загружаем по требованию — каждый draw уже подтянут через /api/relations
  // с friends:[logins], без отдельных имён. Поэтому матчим только по логину (он уникальный).
  const box = $("cgPicker"); if (!box) return; box.innerHTML = "";
  $("cgEmpty").classList.toggle("hidden", cgFriends.length > 0);
  $("cgSelectAll").classList.toggle("hidden", cgFriends.length === 0);
  cgFriends.forEach((l) => {
    const row = document.createElement("div");
    row.className = "cg-row" + (cgPicked.has(l) ? " on" : "");
    row.dataset.login = l;
    row.innerHTML = `<div class="avatar cg-ava-mini" data-login="${escapeHtml(l)}"><img src="${avaUrl(l)}" data-fallback="remove">${initials(l)}</div>` +
      `<span class="cg-row-name">${escapeHtml(l)}</span>` +
      `<span class="cg-tick" aria-hidden="true">${cgPicked.has(l) ? "✓" : ""}</span>`;
    row.onclick = () => {
      if (cgPicked.has(l)) cgPicked.delete(l); else cgPicked.add(l);
      row.classList.toggle("on", cgPicked.has(l));
      row.querySelector(".cg-tick").textContent = cgPicked.has(l) ? "✓" : "";
      updateCgCount();
    };
    box.appendChild(row);
  });
  updateCgCount();
}
function updateCgCount() {
  const total = (relations.friends || []).length;
  const picked = cgPicked.size;
  const el = $("cgCount");
  if (el) {
    el.textContent = t("members_n_of_m", { n: picked, m: total });
    el.classList.toggle("full", picked > 0);
  }
  const nm = ($("cgName")?.value || "").trim();
  $("cgCreate").disabled = !(nm && (picked > 0 || $("cgChannel")?.checked));
}
$("cgCloseBtn")?.addEventListener?.("click", closeCreateGroup);
$("cgCancel")?.addEventListener?.("click", closeCreateGroup);
$("createGroupModal")?.addEventListener?.("click", (e) => { if (e.target === $("createGroupModal")) closeCreateGroup(); });
$("cgAvaBtn")?.addEventListener?.("click", () => $("cgAvaFile")?.click());
$("cgAvaFile")?.addEventListener?.("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  if (f.size > 5 * 1024 * 1024) { $("cgError").textContent = t("err_avatar_too_big"); return; }
  e.target.value = "";
  compressImage(f, 512, 0.85).then(readAsDataUrl).then((url) => {
    cgAvatar = url;
    const img = $("cgAvaImg"); img.src = url; img.style.display = "block";
    $("cgAvaInit").style.display = "none";
    $("cgAvaClear").classList.remove("hidden");
  });
});
$("cgAvaClear")?.addEventListener?.("click", () => {
  cgAvatar = null;
  const img = $("cgAvaImg"); img.src = ""; img.style.display = "none";
  $("cgAvaInit").style.display = "grid";
  $("cgAvaClear").classList.add("hidden");
});
$("cgName")?.addEventListener?.("input", updateCgCount);
$("cgChannel")?.addEventListener?.("change", updateCgCount);
$("cgSearch")?.addEventListener?.("input", renderCgPicker);
$("cgSelectAll")?.addEventListener?.("click", () => {
  // Тоггл «выбрать всех видимых» — клик на пустом фильтре = все друзья. Если уже все выбраны → сброс.
  const allInView = cgFriends.length > 0 && cgFriends.every((l) => cgPicked.has(l));
  cgFriends.forEach((l) => allInView ? cgPicked.delete(l) : cgPicked.add(l));
  renderCgPicker();
});
async function submitCreateGroup() {
  $("cgError").textContent = "";
  const name = ($("cgName")?.value || "").trim();
  const isChannel = !!$("cgChannel")?.checked;
  if (!name) { $("cgError").textContent = t("err_group_name"); return; }
  if (cgPicked.size === 0 && !isChannel) { $("cgError").textContent = t("err_pick_members"); return; }
  const body = { name, members: [...cgPicked].join(","), channel: isChannel };
  if (cgAvatar) body.avatar = cgAvatar;
  $("cgCreate").disabled = true;
  const { ok, data } = await api("/api/groups", body);
  if (!ok) {
    $("cgCreate").disabled = false;
    $("cgError").textContent = data.error || "error";
    return;
  }
  closeCreateGroup();
  const key = "@grp:" + data.id;
  chats.set(key, { key, type: "group", id: data.id, name: data.name, last: "", ts: Date.now(), unread: 0, pinned: false });
  renderChatList($("searchInput").value);
  openChat(chats.get(key));
  notify(t("group_created_toast", { name }));
  // Очищаем FormData-state, чтобы следующее открытие было чистым
  cgPicked.clear(); cgAvatar = null; cgFriends = [];
  $("cgName").value = ""; $("cgSearch").value = "";
}
$("cgCreate")?.addEventListener?.("click", submitCreateGroup);

// Хедер чатлиста: doвесить пусковые кнопки к фиксированным id.
$("newGroupBtn")?.addEventListener?.("click", openCreateGroup);
$("emptyNewGroup")?.addEventListener?.("click", openCreateGroup);
$("emptyAddFriend")?.addEventListener?.("click", () => $("contactsBtn")?.click());

// Settings overlay → Groups pane → "Create group" CTA. До рефакторинга флоу
// создания группы присутствовал в HTML двумя формами одновременно (Compact-inline gc-* и
// полноценная #createGroupModal). JS обслуживал только cg-* модалку, поэтому клики по
// #gcCreateBtn / #gcCancelBtn ничего не делали → жалобы «buttons work like shit».
// Сейчас в пейне остался только CTA, который открывает ту же модалку, что и #newGroupBtn
// (там и аватар, и поиск, и мультивыбор). На закрытии оверлея настроек он перекрывал бы
// .modal (z-index 1100 > 250) → закрываем его перед open.
$("gcCreateBtn")?.addEventListener?.("click", () => {
  if (settingsOpen) closeSettings();
  openCreateGroup();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("createGroupModal").classList.contains("hidden")) closeCreateGroup();
});
async function openDM(login) {
  login = (login || "").trim().toLowerCase();
  if (!login || !profile || login === profile.login) return;
  const { ok, data } = await api("/api/user/" + login, null, "GET");
  if (!ok) return notify(t("err_user_not_found"));
  openChat({ key: dmKey(login), type: "dm", login, name: data.name || login, last: "", ts: Date.now(), unread: 0, pinned: false });
  persistDMs();
}

// ---------- Профиль (пейн «Profile» в #settingsOverlay) ----------
// Старые #profileModal / #contactsModal / #newChatModal / #groupSettingsModal удалены —
// их кнопки перенаправлены на openSettings(tab) выше; формы живут как пейны в #settingsOverlay.
let pendingAvatar = null;
// Click the avatar itself to change it (the camera overlay hints at it on hover).
$("peAva") && ($("peAva").onclick = () => $("avaFile").click());
$("avaFile") && ($("avaFile").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  if (f.size > 15 * 1024 * 1024) { $("profileError").textContent = t("err_avatar_too_big"); return; }
  // Frame and, above all, RESIZE before upload — a phone photo used to travel as several
  // megabytes of base64 to be shown at 40 px.
  const out = await editImage(f, { shape: "square", sizes: [128, 256, 512], size: 256 });
  if (!out) return;
  pendingAvatar = out;
  const img = $("profileAvaImg"); img.src = out; img.style.display = "block"; $("profileAvaInit").style.display = "none";
});
// Banner: click the banner strip to change it. pendingBanner stays `undefined` while
// unchanged; an explicit "" (Remove banner) or a data URL (new upload) both flag a
// real change so profileSave() knows to send it (an empty string is falsy but still
// a deliberate edit, unlike leaving the field untouched).
let pendingBanner;
$("peBanner") && ($("peBanner").onclick = () => $("bannerFile").click());
$("bannerFile") && ($("bannerFile").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  if (f.size > 15 * 1024 * 1024) { $("profileError").textContent = t("err_avatar_too_big"); return; }
  const out = await editImage(f, { shape: "free", sizes: [512, 1024, 1600], size: 1024 });
  if (!out) return;
  pendingBanner = out;
  $("profileBannerImg").src = out; $("peBanner").classList.add("has-banner"); $("bannerRemoveBtn").classList.remove("hidden");
});
$("bannerRemoveBtn") && ($("bannerRemoveBtn").onclick = (e) => {
  e.stopPropagation(); // don't also fire the banner's "change" click
  pendingBanner = ""; $("profileBannerImg").removeAttribute("src"); $("peBanner").classList.remove("has-banner"); $("bannerRemoveBtn").classList.add("hidden");
});
// Live display-name preview in the profile header.
$("profileName") && ($("profileName").oninput = () => { $("pePreviewName").textContent = ($("profileName").value || "").trim() || myName || "—"; });
$("profileSave") && ($("profileSave").onclick = async () => {
  $("profileError").textContent = "";
  const body = { name: ($("profileName").value || "").trim(), description: $("profileDesc").value || "", activity: ($("profileActivity").value || "").trim() };
  if (pendingAvatar) body.avatar = pendingAvatar;
  if (pendingBanner !== undefined) body.banner = pendingBanner;
  const { ok, data } = await api("/api/profile", body);
  if (!ok) { $("profileError").textContent = data.error || "Failed to save profile"; return; }
  profile = data.profile; myName = profile.name; myDesc = body.description; myActivity = body.activity;
  // Тоже синхронизируем статус — раньше жил в #profileModal.status-opt и сохранялся здесь же.
  // Если статус-пилл в хедере уже поменял myStatus, отдаём его в payload, чтобы /api/profile
  // не «откатил» статус обратно к старому значению.
  if (profile.status && profile.status !== myStatus) { myStatus = profile.status; renderMeStatus(); }
  avaVer = Date.now(); pendingAvatar = null; pendingBanner = undefined;
  $("myName").textContent = myName; setMyAvatar(); renderMeStatus();
  closeSettings(); renderChatList($("searchInput").value);
});
$("logoutBtn") && ($("logoutBtn").onclick = async () => { unregisterFcm(); if (NATIVE && NATIVE.keepAlive) { try { NATIVE.keepAlive(false); } catch (e) {} } await api("/api/logout"); if (IS_NATIVE) { authToken = null; try { localStorage.removeItem("dialog_token"); } catch {} } location.reload(); });

// ---------- Контакты / друзья ----------
$("contactsBtn").onclick = () => openSettings("contacts", true);
// Кнопка отправки заявки работает по тому же #reqInput, который теперь живёт в settingsOverlay → contacts пейн.
$("reqSendBtn").onclick = async () => {
  const inp = $("reqInput"); const target = (inp?.value || "").trim().toLowerCase();
  if (!target) return;
  const { ok, data } = await api("/api/friend", { target, action: "request" });
  if (!ok) { const e = $("reqError"); if (e) e.textContent = (data && data.error) === "req_blocked" ? t("err_req_blocked") : (data.error || t("err_user_not_found")); return; }
  if (inp) inp.value = ""; loadRelations();
};
async function loadRelations() {
  const { ok, data } = await api("/api/relations", null, "GET");
  if (!ok) return;
  Object.assign(relations, data); blocked.clear(); blockedBy.clear(); (data.blocked || []).forEach((l) => blocked.add(l)); (data.blockedBy || []).forEach((l) => blockedBy.add(l));
  renderContacts(); renderChatList($("searchInput").value); syncBlockComposer();
}
// buttons: [label, fn, danger?, iconHTML?] — an icon turns it into a compact
// icon-button (label becomes the tooltip) so rows don't wrap on narrow screens.
function contactRow(login, buttons) {
  const row = document.createElement("div"); row.className = "contact-row";
  const st = presence.get(login) || "offline";
  row.innerHTML =
    `<div class="ava-wrap c-ava-wrap"><div class="avatar" data-login="${login}" data-profile="${login}" role="button" tabindex="0" style="width:34px;height:34px;font-size:13px"><img src="${avaUrl(login)}" data-fallback="remove">${initials(login)}</div>` +
    `<span class="st-dot c-status st-${statusClass(st)}"></span></div>` +
    `<span class="c-name">${escapeHtml(login)}</span>`;
  row.onclick = (e) => { if (e.target.closest("button")) return; openDM(login); };
  const acts = document.createElement("div"); acts.className = "c-actions";
  buttons.forEach(([label, fn, danger, icon]) => {
    const b = document.createElement("button");
    if (icon) { b.innerHTML = icon; b.className = "c-icon-btn"; b.title = label; b.setAttribute("aria-label", label); }
    else b.textContent = label;
    if (danger) b.classList.add("danger");
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    acts.appendChild(b);
  });
  row.appendChild(acts);
  return row;
}
// Бейдж со счётчиком входящих заявок на кнопке «Контакты» в шапке списка чатов.
// setIcons() выставляет innerHTML кнопки один раз на старте, после чего бейдж живёт как
// дочерний элемент — поэтому ищем/создаём его лениво и просто обновляем текст/видимость.
function updateReqBadge() {
  const btn = $("contactsBtn"); if (!btn) return;
  let badge = btn.querySelector(".req-badge");
  if (!badge) { badge = document.createElement("span"); badge.className = "req-badge"; btn.appendChild(badge); }
  const n = (relations.incoming || []).length;
  badge.textContent = n > 99 ? "99+" : String(n);
  badge.classList.toggle("show", n > 0);
}
let contactFilter = "";
let mutualCountCache = {};
function loadMutualCounts() {
  api("/api/mutuals", null, "GET").then(({ ok, data }) => { if (ok) { mutualCountCache = data.counts || {}; renderContacts(); } });
}
let friendFilter = "all";
// What the filter chips actually test. "Same game" compares against MY activity, so it only
// matches when I'm playing something too.
function friendMatchesFilter(l) {
  if (friendFilter === "all") return true;
  const st = presence.get(l) || "offline";
  const act = activities.get(l);
  const dev = devices.get(l);
  switch (friendFilter) {
    case "online": return st === "online" || st === "dnd";
    case "offline": return st === "offline";
    case "ingame": return !!act && act.type === "playing";
    case "samegame": return !!act && act.type === "playing" && !!myRichPresence && myRichPresence.type === "playing" &&
      String(act.name).toLowerCase() === String(myRichPresence.name).toLowerCase();
    case "incall": return inCallLogins.has(l);
    case "mobile": return dev === "mobile";
    case "desktop": return dev === "desktop" || dev === "web";
    default: return true;
  }
}
$("friendFilters") && $("friendFilters").addEventListener("click", (e) => {
  const b = e.target.closest("[data-frf]"); if (!b) return;
  friendFilter = b.dataset.frf;
  $("friendFilters").querySelectorAll("[data-frf]").forEach((x) => x.classList.toggle("active", x === b));
  renderContacts();
});
function renderContacts() {
  updateReqBadge();
  const reqList = $("reqList"); if (!reqList) return;
  const fL = $("friendsListEl"), sL = $("sentList");
  reqList.innerHTML = ""; if (fL) fL.innerHTML = ""; if (sL) sL.innerHTML = "";
  const q = contactFilter.trim().toLowerCase();
  const match = (l) => !q || l.toLowerCase().includes(q);
  const friends = (relations.friends || []).filter(match).filter(friendMatchesFilter);
  const incoming = (relations.incoming || []).filter(match);
  const sent = (relations.sent || []).filter(match);

  incoming.forEach((l) => reqList.appendChild(contactRow(l, [
    [t("accept_request"), async () => { await friend(l, "accept"); await refreshPresence(); openDM(l); }, false, window.ICON.check || "✓"],
    [t("decline"), () => friend(l, "decline"), true, window.ICON.close || "✕"],
  ])));
  if (fL) friends.forEach((l) => {
    const row = contactRow(l, [
      [t("dm_open"), () => openDM(l), false, window.ICON.send],
      [t("remove_friend"), () => friend(l, "remove"), true, window.ICON.trash],
    ]);
    const mc = mutualCountCache[l] || 0;
    if (mc > 0) { const s = row.querySelector(".c-name"); if (s) s.insertAdjacentHTML("afterend", `<span class="c-mutual" title="${t("mutual_friends", { n: mc })}">${window.ICON.users || ""}<span>${mc}</span></span>`); }
    fL.appendChild(row);
  });
  if (sL) sent.forEach((l) => sL.appendChild(contactRow(l, [
    [t("cancel_request"), () => friend(l, "cancel"), true, window.ICON.close || "✕"],
  ])));

  // Counts show the TRUE totals (not the filtered view) so the tabs stay stable.
  const setN = (id, n) => { const e = $(id); if (e) { e.textContent = n; e.classList.toggle("zero", !n); } };
  const botFriends = (relations.friends || []).filter((l) => botLoginCache.has(l)).length;
  setN("cntFriends", (relations.friends || []).length - botFriends);
  setN("cntReq", (relations.incoming || []).length);
  setN("cntSent", (relations.sent || []).length);
  const setEmpty = (id, shown, none) => { const e = $(id); if (e) { e.classList.toggle("hidden", shown > 0); e.textContent = none ? t(id === "friendsEmpty" ? "no_friends" : id === "reqEmpty" ? "no_requests" : "no_sent") : t("contacts_no_match"); } };
  setEmpty("friendsEmpty", friends.length, !(relations.friends || []).length);
  setEmpty("reqEmpty", incoming.length, !(relations.incoming || []).length);
  setEmpty("sentEmpty", sent.length, !(relations.sent || []).length);
}
// Contacts sub-tabs (Friends / Requests / Sent) + search filter.
document.querySelectorAll("#contactsSubtabs .settings-subtab").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll("#contactsSubtabs .settings-subtab").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".cont-subpane").forEach((p) => p.classList.toggle("active", p.dataset.csub === btn.dataset.csub));
  };
});
$("contactSearch") && ($("contactSearch").addEventListener("input", (e) => { contactFilter = e.target.value; renderContacts(); }));
async function friend(target, action) { await api("/api/friend", { target, action }); loadRelations(); }
async function block(target, action) { await api("/api/relations", { target, action }); loadRelations(); }

// ---------- Profile card (Discord-style popout) ----------
// Banner (or a name-seeded gradient), big avatar with a status ring, name/@login/badges, then
// tabs: About · Mutual friends · Mutual groups. Others get "Message @name" right in the card
// (it opens the DM and sends); you get "Edit profile". Opens for ANY login — your own included.
let mpLogin = null, mpSeq = 0;
async function openMiniProfile(login) {
  login = String(login || "").trim().toLowerCase();
  if (!login || !profile) return;
  const seq = ++mpSeq;
  const [{ ok, data }] = await Promise.all([api("/api/profile/" + encodeURIComponent(login), null, "GET"), loadRelations()]);
  if (!ok || seq !== mpSeq) { if (!ok) notify(t("err_user_not_found")); return; }
  mpLogin = login;
  const self = login === profile.login, card = document.querySelector("#mpModal .mp-card");
  card.classList.toggle("is-self", self); card.classList.toggle("is-bot", !!data.isBot);
  $("mpModal").classList.remove("hidden");
  closeMpMore(); mpShowTab("about");
  // Banner: their image, or a gradient seeded by who they are.
  const banner = $("mpBanner"), bannerImg = $("mpBannerImg");
  banner.setAttribute("style", dirGradient((data.name || login) + "b" + login));
  banner.classList.remove("has-img");
  bannerImg.onload = () => banner.classList.add("has-img");
  bannerImg.onerror = () => { banner.classList.remove("has-img"); bannerImg.removeAttribute("src"); };
  bannerImg.src = bannerUrl(login);
  $("mpAva").setAttribute("data-login", login);
  $("mpAva").innerHTML = `<img src="${avaUrl(login)}" data-fallback="remove"><span class="ava-fallback">${initials(data.name)}</span>`;
  const st = self ? (myStatus === "invisible" ? "offline" : myStatus) : (data.status === "offline" ? "offline" : data.status);
  $("mpStDot").className = "mp-st st-" + statusClass(st);
  if (data.isBot) botLoginCache.add(login); else botLoginCache.delete(login);
  $("mpName").innerHTML = escapeHtml(data.name || login) + (data.isBot ? ' <span class="bot-badge">BOT</span>' : "");
  $("mpLogin").textContent = "@" + data.login;
  $("mpStatus").textContent = self ? t("mp_you") : t("status_" + (data.status === "offline" ? "offline" : data.status));
  loadAwards(login, $("mpAwards"));
  const tag = $("mpTag");
  if (tag) {
    const unstable = data.accountStatus === "unstable" && data.reportReason;
    tag.classList.toggle("hidden", !unstable);
    if (unstable) {
      tag.querySelector(".ut-ic").innerHTML = window.ICON.ban || "⛔";
      $("mpTagTip").textContent = t("unstable_tip", { reason: t("dcg_" + data.reportReason) || data.reportReason, time: banTimeLabel(data.reportBanMs) });
    }
  }
  const act = $("mpActivity"); act.textContent = data.activity || ""; act.classList.toggle("hidden", !data.activity);
  $("mpDesc").textContent = data.description || t("mp_no_about");
  $("mpDesc").classList.toggle("empty", !data.description);
  const cmds = Array.isArray(data.commands) ? data.commands : [];
  $("mpCmdSec").classList.toggle("hidden", !cmds.length);
  $("mpCmds").innerHTML = cmds.slice(0, 12).map((c) => `<div class="mp-cmd"><b>/${escapeHtml(c.command || c.cmd || "")}</b><span>${escapeHtml(c.description || c.desc || "")}</span></div>`).join("");
  $("mpJoined").textContent = data.created_at ? new Date(data.created_at).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : "—";
  // Mutual friends / groups (tabs show the counts; hidden for yourself).
  $("mpTabFriends").textContent = t("mp_mutual_friends", { n: "…" }); $("mpTabGroups").textContent = t("mp_mutual_groups", { n: "…" });
  $("mpMutual").innerHTML = ""; $("mpGroups").innerHTML = "";
  if (!self) api("/api/mutual/" + encodeURIComponent(login), null, "GET").then(({ ok: mok, data: md }) => {
    if (seq !== mpSeq) return;
    const fr = (mok && md.mutual) || [], gr = (mok && md.groups) || [];
    $("mpTabFriends").textContent = t("mp_mutual_friends", { n: fr.length });
    $("mpTabGroups").textContent = t("mp_mutual_groups", { n: gr.length });
    $("mpMutual").innerHTML = fr.length ? fr.map((l) => `<button type="button" class="mp-row" data-profile="${escapeHtml(l)}"><span class="avatar mp-row-ava" data-login="${escapeHtml(l)}"><img src="${avaUrl(l)}" data-fallback="remove">${initials(l)}</span><span class="mp-row-name">${escapeHtml((chats.get(dmKey(l)) || {}).name || l)}</span><span class="mp-row-sub">@${escapeHtml(l)}</span></button>`).join("")
      : `<div class="mp-empty">${escapeHtml(t("mp_none_friends"))}</div>`;
    $("mpGroups").innerHTML = gr.length ? gr.map((g) => `<button type="button" class="mp-row" data-room="@grp:${g.id}"><span class="avatar grp mp-row-ava"><img src="/api/group-avatar/${g.id}?v=${avaVer}" data-fallback="group"></span><span class="mp-row-name">${escapeHtml(g.name)}</span><span class="mp-row-sub">${escapeHtml(t(g.channel ? "dsc_channel" : "dsc_group"))}</span></button>`).join("")
      : `<div class="mp-empty">${escapeHtml(t("mp_none_groups"))}</div>`;
  });
  // Actions
  const icon = (k) => (window.ICON && ICON[k]) || "";
  $("mpMessage").innerHTML = icon("messageSquare"); $("mpMore").textContent = "⋯";
  $("mpMessage").onclick = () => { closeMiniProfile(); openDM(login); };
  $("mpCopy").innerHTML = icon("copy") + `<span>${escapeHtml(t("mp_copy"))}</span>`;
  $("mpCopy").onclick = () => { copyToClipboard(login); notify(t("copied")); closeMpMore(); };
  const isB = blocked.has(login);
  $("mpBlock").innerHTML = icon("block") + `<span>${escapeHtml(t(isB ? "mp_unblock" : "mp_block"))}</span>`;
  $("mpBlock").onclick = async () => { closeMpMore(); await block(login, isB ? "unblock" : "block"); openMiniProfile(login); };
  $("mpReport").innerHTML = icon("flag") + `<span>${escapeHtml(t("report_user"))}</span>`;
  $("mpReport").onclick = () => { closeMiniProfile(); openReportModal({ target: login, targetName: data.name }); };
  $("mpEdit").onclick = () => { closeMiniProfile(); openSettings("profile"); };
  $("mpSelf").classList.toggle("hidden", !self);
  const form = $("mpMsgForm"); form.classList.toggle("hidden", self || isB);
  $("mpMsgInput").value = ""; $("mpMsgInput").placeholder = t("mp_msg_ph", { name: data.name || login });
  $("mpMsgSend").innerHTML = icon("send");
  if (!self) renderMpFriendButton(login); else $("mpAddFriend").classList.add("hidden");
}
function closeMiniProfile() { $("mpModal").classList.add("hidden"); closeMpMore(); mpLogin = null; }
function closeMpMore() { const m = $("mpMoreMenu"); if (m) m.classList.add("hidden"); }
function mpShowTab(tab) {
  document.querySelectorAll("#mpTabs .mp-tab").forEach((b) => b.classList.toggle("active", b.dataset.mptab === tab));
  document.querySelectorAll("#mpModal .mp-pane").forEach((p) => p.classList.toggle("hidden", p.dataset.mppane !== tab));
}
$("mpTabs") && $("mpTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-mptab]"); if (b) mpShowTab(b.dataset.mptab); });
$("mpMore") && ($("mpMore").onclick = (e) => { e.stopPropagation(); $("mpMoreMenu").classList.toggle("hidden"); });
$("mpModal") && $("mpModal").addEventListener("click", (e) => {
  if (!e.target.closest("#mpMoreMenu, #mpMore")) closeMpMore();
  if (e.target === $("mpModal")) { closeMiniProfile(); return; }
  const g = e.target.closest(".mp-row[data-room]");
  if (g) { closeMiniProfile(); openRoomByKey(g.dataset.room); }
});
// "Message @name": open the DM, wait until the server has us in that room (its history
// arrives), then send. If that takes too long the text is left in the composer, not lost.
$("mpMsgForm") && ($("mpMsgForm").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("mpMsgInput").value.trim(), login = mpLogin; if (!text || !login) return;
  closeMiniProfile();
  const key = dmKey(login), inp = $("msgInput"); if (!inp) return;
  if (myRoom === key) { inp.value = text; inp.dispatchEvent(new Event("input")); sendText(); return; }
  let onHist;
  const ready = new Promise((res) => {
    const tm = setTimeout(() => { socket.off("history", onHist); res(false); }, 4000);
    onHist = () => { clearTimeout(tm); socket.off("history", onHist); res(true); };
    socket.on("history", onHist);
  });
  await openDM(login);
  if (myRoom !== key) { socket.off("history", onHist); return; }
  inp.value = text; inp.dispatchEvent(new Event("input"));
  if ((await ready) && myRoom === key) setTimeout(() => { if (myRoom === key && inp.value.trim() === text) sendText(); }, 0);
  else inp.focus();
});

// ---------- Open a profile from anywhere ----------
// Anything carrying data-profile="<login>" opens that person's card: names in group messages,
// @mentions, "forwarded from", join/leave lines, member/contact rows, call tiles' names, the
// chat header in a DM, rows inside the card itself… One delegated listener, so new UI just adds
// the attribute.
document.addEventListener("click", (e) => {
  const el = e.target.closest && e.target.closest("[data-profile]");
  if (!el || el.closest(".msg-actions, .chat-item")) return;
  const login = el.getAttribute("data-profile"); if (!login) return;
  e.preventDefault(); e.stopPropagation();
  openMiniProfile(login);
}, true);
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches("[data-profile]:not(button)")) { e.preventDefault(); e.target.click(); }
});
// @mention → login: "@alice" is a login; "@Alice Smith"-style display names resolve through
// the people we know about (group members, DMs).
function mentionLogin(word) {
  const w = String(word || "").toLowerCase(); if (!w || w === "all") return "";
  for (const m of groupMembers || []) if (m.login === w || String(m.name || "").toLowerCase() === w) return m.login;
  for (const c of chats.values()) if (c.type === "dm" && (c.login === w || String(c.name || "").toLowerCase() === w)) return c.login;
  if (profile && (w === profile.login || w === String(profile.name || "").toLowerCase())) return profile.login;
  return /^[a-z0-9_.]{2,24}$/.test(w) ? w : "";
}

// Add-friend button on the mini-profile: hidden once you're friends, "Accept request"
// if they already asked you, disabled "Requested" if you already asked them, otherwise
// a live "Add friend" button.
function renderMpFriendButton(login) {
  const btn = $("mpAddFriend"); if (!btn) return;
  btn.classList.remove("hidden"); btn.disabled = false; btn.onclick = null;
  if (relations.friends.includes(login)) { btn.classList.add("hidden"); return; }
  if (relations.incoming.includes(login)) {
    btn.textContent = t("accept_request");
    btn.onclick = async () => { btn.disabled = true; await friend(login, "accept"); await refreshPresence(); renderMpFriendButton(login); };
    return;
  }
  if (relations.sent.includes(login)) { btn.textContent = t("friend_requested"); btn.disabled = true; return; }
  btn.textContent = t("add_friend");
  btn.onclick = async () => {
    btn.disabled = true;
    const { ok: reqOk, data: reqData } = await api("/api/friend", { target: login, action: "request" });
    if (!reqOk) { btn.disabled = false; notify((reqData && reqData.error) === "req_blocked" ? t("err_req_blocked") : t("err_generic")); return; }
    await loadRelations(); renderMpFriendButton(login);
  };
}
$("mpCancel").onclick = () => closeMiniProfile();
$("chatAva").onclick = () => {
  // DM: открывает мини-профиль собеседника. Группа: открывает settings overlay на пейне «groups»
  // с её составом, инвайтами и pending (как у myName → «Open profile», только это групповая страница).
  if (curKind === "dm") openMiniProfile(myRoom.slice(4).split("~").find((l) => l !== profile.login));
  else if (curKind === "group") openSettings("groups", true);
};
$("chatAva").onkeydown = (e) => {
  // Клавиатурная активация для tabindex=0/role=button; предотвращаем скролл по Space.
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("chatAva").click(); }
};

// ---------- Присутствие ----------
async function refreshPresence() {
  const logins = [...new Set([...chats.values()].filter((c) => c.type === "dm").map((c) => c.login).concat(relations.friends))].filter(Boolean);
  if (!logins.length) { updateDots(); return; }
  const { ok, data } = await api("/api/presence", { logins });
  if (ok) { for (const [l, st] of Object.entries(data)) presence.set(l, st); updateDots(); }
}
function statusClass(s) { return s === "online" ? "online" : s === "dnd" ? "dnd" : "offline"; }
function updateDots() {
  // Точечное обновление: меняем только статус-точку на видимых строках списка чатов,
  // не пересобирая весь список и не перезагружая аватарки (раньше на каждый presence-событие
  // делался полный innerHTML="" + appendChild N <li> с новыми <img src> — это и был главный источник лагов).
  //
  // ВАЖНО: setMyAvatar() тут НЕ вызываем — оно ребилдит #myAvatar (avatar моего аккаунта) на
  // КАЖДЫЙ presence-ивен, что при пустом HTTP-кеше перезапрашивает /api/avatar. Своя ава
  // уже переустанавливается в enterApp() и в profileSave(); статус-точка моя зависит только
  // от локальной переменной myStatus, не от чужого присутствия.
  const ul = $("chatList");
  if (ul) {
    for (const li of ul.children) {
      const key = li._chatKey;
      if (!key) continue;
      const c = chats.get(key);
      if (!c || c.type !== "dm") continue;
      const dot = li.querySelector(".ci-status");
      if (!dot) continue;
      const cls = "st-dot ci-status st-" + statusClass(presence.get(c.login));
      if (dot.className === cls) continue;
      dot.className = cls;
    }
  }
}
socket.on("presence", ({ login, status, activity }) => {
  if (activity) activities.set(login, activity); else activities.delete(login);
  if (curKind === "dm" && myRoom && myRoom.includes(login)) {
    const sub = $("chatSub");
    if (sub) sub.textContent = activity ? activityLine(activity) : (status ? t("status_" + status) : t("room_sub_dm"));
  }
  presence.set(login, status); updateDots();
  if (chatTypeFilter === "online") scheduleChatList();   // the Online tab gains/loses this row
  if (curKind === "dm" && myRoom && login === myRoom.slice(4).split("~").find((l) => l !== profile.login)) {
    $("chatSub").textContent = t("status_" + status);
    const dot = $("chatAva")?.querySelector(".ch-status");
    if (dot) dot.className = "st-dot ch-status st-" + statusClass(status);
  }
});
socket.on("relations-changed", async () => {
  const before = new Set(relations.incoming || []);
  await loadRelations();
  // New incoming friend request → native notification with Accept / Decline actions.
  if (NATIVE && NATIVE.friendRequest) {
    (relations.incoming || []).forEach((l) => { if (!before.has(l)) { try { NATIVE.friendRequest(String(l), String(l)); } catch (e) {} } });
  }
});
// Native friend-request notification actions call back here.
window.__dialogFriend = async (login, action) => {
  try { await friend(login, action); if (action === "accept") { await refreshPresence(); openDM(login); } } catch (e) {}
};
// Native message-notification actions (Reply / Mark read / Silent).
window.__dialogMarkRead = (room) => {
  try { const c = chats.get(room); if (c) { c.unread = 0; renderChatList($("searchInput").value); } if (room === myRoom) markDeliveredSeenUpToLast(); } catch (e) {}
};
window.__dialogSilent = (room) => {
  try { if (!isMuted(room)) toggleMute(room); renderChatList($("searchInput").value); } catch (e) {}
};
window.__dialogReply = (room, text) => {
  try {
    if (!room || !text) return;
    openRoomByKey(room);
    setTimeout(() => { const inp = $("msgInput"); if (inp) { inp.value = text; sendText(); } }, 500);
  } catch (e) {}
};
socket.on("profile-updated", ({ login, name, avatarChanged, bannerChanged }) => {
  if (!login) return;
  if (profile && login === profile.login) {
    if (name && name !== myName) { myName = name; profile.name = name; const pn = $("profileName"); if (pn) pn.value = name; if (settingsOpen) renderChatList($("searchInput").value); }
    if (avatarChanged || bannerChanged) avaVer = Date.now();
    return;
  }
  let changed = false;
  for (const [, c] of chats) {
    if (c.type === "dm" && c.login === login) {
      if (name) c.name = name;
      changed = true;
    }
  }
  if (name) {
    for (const [, p] of peers) { if (p.login === login) p.name = name; }
    for (const m of groupMembers) { if (m.login === login) m.name = name; }
    if (curKind === "dm" && chats.get(myRoom)?.login === login) $("chatTitle").textContent = name;
    if (!$("infoPanel").classList.contains("hidden")) renderMembers();
  }
  if (avatarChanged || bannerChanged) avaVer = Date.now();
  if (changed) { persistDMs(); scheduleChatList(); }
});

// ---------- Участники (инфо-панель) ----------
let groupMembers = []; // [{login,name}] текущей группы (для боковой панели)
// Овнерство текущей группы — кешируем сразу при загрузке списка, чтобы чат-меню и кнопка + под
// участниками могли решать, показывать «Add member» (только овнеру). Сбрасывается в openChat, когда
// переключаемся на другой чат или в DM. disconnect/identify — отдельный путь, см. loadGroupMembers.
let groupOwner = false;
let groupOwnerLogin = "";
let curChannel = false, curChannelHook = null;
// Channel (broadcast) group: members can't post — hide the composer, show a read-only notice + label.
function applyChannelUI() {
  const readOnly = curKind === "group" && curChannel && !groupOwner;
  const comp = $("composer"); if (comp) comp.classList.toggle("hidden", readOnly);
  let notice = $("channelNotice");
  if (!notice) { notice = document.createElement("div"); notice.id = "channelNotice"; notice.className = "channel-notice hidden"; const pane = $("chatPane"); if (pane) pane.appendChild(notice); }
  if (notice) { notice.textContent = "🔒 " + t("channel_readonly"); notice.classList.toggle("hidden", !readOnly); }
  const head = $("chatHead"); if (head) head.classList.toggle("is-channel", curKind === "group" && curChannel);
  // A channel is a broadcast room — calling into it makes no sense, so the button goes away.
  const callBtn = $("startCallBtn"); if (callBtn) callBtn.classList.toggle("hidden", curKind === "group" && curChannel);
  if (curKind === "group" && curChannel) { const sub = $("chatSub"); if (sub) sub.textContent = t("channel_sub"); }
  const hookCard = $("gsHookCard");
  if (hookCard) {
    const showHook = curKind === "group" && curChannel && groupOwner && !!curChannelHook;
    hookCard.classList.toggle("hidden", !showHook);
    if (showHook) { const inp = $("gsHookUrl"); if (inp) inp.value = curChannelHook; }
  }
}
// The listing toggle and the blurb save together — one endpoint, so the checkbox writes the
// current blurb with it and vice versa.
async function saveGroupPublic() {
  if (!gsId || !gsOwner) return;
  await api("/api/groups/" + gsId + "/public", { on: $("gsPublic").checked, about: $("gsAbout").value.trim() });
  notify(t("saved"));
}
$("gsPublic") && ($("gsPublic").addEventListener("change", saveGroupPublic));
$("gsAboutSave") && ($("gsAboutSave").onclick = saveGroupPublic);
$("gsHookCopy") && ($("gsHookCopy").onclick = () => { copyToClipboard(curChannelHook || ($("gsHookUrl") && $("gsHookUrl").value) || ""); notify(t("copied")); });
$("gsHookRegen") && ($("gsHookRegen").onclick = async () => {
  if (!curChannel || !groupOwner) return;
  const { ok, data } = await api("/api/groups/" + myRoom.slice(5) + "/hook/regen", {});
  if (ok && data.hook) { curChannelHook = data.hook; const inp = $("gsHookUrl"); if (inp) inp.value = data.hook; notify(t("saved")); }
});
async function loadGroupMembers() {
  if (curKind !== "group") { groupMembers = []; groupOwner = false; groupOwnerLogin = ""; curChannel = false; curChannelHook = null; syncAddMemberUI(); applyChannelUI(); return; }
  const id = myRoom.slice(5);
  const { ok, data } = await api("/api/groups/" + id, null, "GET");
  if (ok && myRoom === "@grp:" + id) {
    groupMembers = data.members || [];
    groupOwner = data.owner === profile.login;
    groupOwnerLogin = data.owner;
    curChannel = !!data.channel; curChannelHook = data.hook || null;
    renderMembers();
    syncAddMemberUI();
    applyChannelUI();
  }
}
// ---------- Info panel ----------
// Top card (who/what this chat is) → labelled actions → people. Every member action lives in
// one ⋯ menu per row with words, instead of unlabelled ✕ / hover-only flag icons (the report
// flag was invisible until hover, i.e. never on touch screens).
function renderInfoTop() {
  const card = $("infoCard"), acts = $("infoActions"); if (!card || !acts) return;
  const c = chats.get(myRoom) || {};
  const bots = (groupMembers || []).filter((m) => m.is_bot).length;
  const people = Math.max(0, (groupMembers || []).length - bots);
  let ava, name = escapeHtml(c.name || curTitle || ""), sub;
  if (curKind === "group") {
    ava = `<div class="avatar grp info-ava"><img src="/api/group-avatar/${escapeHtml(String(c.id || myRoom.slice(5)))}?v=${avaVer}" data-fallback="group"></div>`;
    sub = (curChannel ? t("channel_sub") + " · " : "") + t("members_count", { n: people }) + (bots ? " · " + t("bots_count", { n: bots }) : "");
  } else {
    const login = c.login || dmPeer(myRoom);
    ava = `<div class="avatar info-ava" data-login="${escapeHtml(login || "")}" data-profile="${escapeHtml(login || "")}" role="button" tabindex="0"><img src="${avaUrl(login)}" data-fallback="remove">${initials(c.name || login)}</div>`;
    const st = presence.get(login); sub = st ? t("status_" + st) : t("room_sub_dm");
  }
  // Banner across the top of the card (group banner, or the person's/bot's profile banner);
  // without one, a gradient seeded by the name so every chat still gets a bit of identity.
  const gid = curKind === "group" ? String(c.id || myRoom.slice(5)) : "";
  const bsrc = gid ? `/api/group-banner/${encodeURIComponent(gid)}?v=${avaVer}` : bannerUrl(c.login || dmPeer(myRoom));
  const seed = gid ? (c.name || "") + "g" + gid : (c.name || "") + "b" + (c.login || dmPeer(myRoom) || "");
  card.innerHTML = `<div class="info-banner" style="${dirGradient(seed)}"><img src="${bsrc}" alt="" data-fallback="remove"></div>${ava}<div class="info-name">${name}</div><div class="info-sub">${escapeHtml(sub)}</div>`;
  acts.innerHTML = "";
  const act = (icon, label, fn, cls) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "info-act" + (cls ? " " + cls : "");
    b.innerHTML = `<span class="ia-ico">${window.ICON[icon] || ""}</span><span class="ia-lbl">${escapeHtml(label)}</span>`;
    b.onclick = fn; acts.appendChild(b);
  };
  const muted = isMuted(myRoom);
  if (curKind === "group") {
    if ($("infoAddBtn") && !$("infoAddBtn").classList.contains("hidden")) act("userPlus", t("info_add"), () => openAddMembers());
    if (groupOwner) act("settings", curChannel ? t("channel_settings") : t("group_settings"), () => openSettings("groups", true));
    act(muted ? "bell" : "bellOff", muted ? t("info_unmute") : t("info_mute"), () => { infoToggleMute(); });
  } else {
    const login = c.login || dmPeer(myRoom);
    act("user", t("info_profile"), () => openMiniProfile(login));
    act(muted ? "bell" : "bellOff", muted ? t("info_unmute") : t("info_mute"), () => { infoToggleMute(); });
    if (login && login !== profile.login) act("flag", t("info_report"), () => openReportModal({ target: login, targetName: c.name || login }), "danger");
  }
}
function infoToggleMute() {
  toggleMute(myRoom);
  const mb = $("muteBtn"); if (mb) mb.innerHTML = isMuted(myRoom) ? window.ICON.bellOff : window.ICON.bell;   // header bell in sync
  scheduleChatList(); renderInfoTop();
}
let _imMenu = null;
function closeMemberMenu() { if (_imMenu) { _imMenu.remove(); _imMenu = null; } }
function openMemberMenu(btn, login, name) {
  closeMemberMenu();
  const m = document.createElement("div"); m.className = "im-menu";
  const item = (icon, label, fn, danger) => {
    const b = document.createElement("button"); b.type = "button"; if (danger) b.className = "danger";
    b.innerHTML = `${window.ICON[icon] || ""}<span>${escapeHtml(label)}</span>`;
    b.onclick = (e) => { e.stopPropagation(); closeMemberMenu(); fn(); }; m.appendChild(b);
  };
  item("user", t("im_view_profile"), () => openMiniProfile(login));
  if (login !== profile.login) item("flag", t("im_report"), () => openReportModal({ target: login, targetName: name }));
  if (groupOwner && curKind === "group" && login !== profile.login) item("trash", t("im_remove"), async () => {
    if (!confirm(t("remove") + " " + name + "?")) return;
    const { ok, data } = await api("/api/groups/" + myRoom.slice(5) + "/members", { remove: login });
    if (!ok) notify((data && data.error) || "Couldn't remove");
  }, true);
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect(), mw = zw(m), mh = zh(m);
  m.style.left = zpos(Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw))) + "px";
  m.style.top = zpos((r.bottom + 4 + mh > innerHeight ? r.top - mh - 4 : r.bottom + 4)) + "px";
  _imMenu = m;
}
document.addEventListener("click", (e) => { if (_imMenu && !_imMenu.contains(e.target) && !e.target.closest(".m-more")) closeMemberMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMemberMenu(); });
function renderMembers() {
  renderInfoTop();
  const ul = $("members"); if (!ul) return; ul.innerHTML = "";
  const sec = $("infoMembersTitle");
  const inCall = new Set((activeCalls.get(myRoom) || {}).logins || []);
  const byLogin = new Map();
  const botLogins = new Set();
  if (curKind === "group") for (const m of groupMembers) { byLogin.set(m.login, m.name); if (m.is_bot) botLogins.add(m.login); } // все участники группы
  for (const [, info] of peers) if (info.login) byLogin.set(info.login, info.name);    // + присутствующие
  inCall.forEach((l) => { if (!byLogin.has(l)) byLogin.set(l, l); });
  if (sec) sec.textContent = curKind === "group" ? t("info_members", { n: byLogin.size }) : (byLogin.size ? t("info_here_now") : "");
  if (byLogin.size === 0) { if (curKind === "group") ul.innerHTML = `<li class="member empty"><span class="m-name">${t("alone")}</span></li>`; return; }
  for (const [login, name] of byLogin) {
    const li = document.createElement("li"); li.className = "member";
    const online = login === profile.login ? (myStatus === "invisible" ? "offline" : myStatus) : (presence.get(login) || "offline");
    const stTxt = inCall.has(login) ? t("in_call") : t("status_" + statusClass(online)) || "";
    const crown = login === groupOwnerLogin ? `<span class="m-crown" title="${escapeHtml(t("owner") || "")}">👑</span>` : "";
    const botTag = botLogins.has(login) ? ` <span class="bot-badge">BOT</span>` : "";
    const you = login === profile.login ? ` <span class="m-you">${escapeHtml(t("you_suffix"))}</span>` : "";
    li.innerHTML = `<div class="avatar m-ava" data-login="${login}"><img src="${avaUrl(login)}" data-fallback="remove">${initials(name)}<span class="st-dot st-${inCall.has(login) ? "online" : statusClass(online)}"></span></div>` +
      `<span class="m-text"><span class="m-name">${crown}${escapeHtml(name)}${botTag}${you}</span><span class="m-st${inCall.has(login) ? " incall" : ""}">${inCall.has(login) ? window.ICON.phone : ""}${escapeHtml(stTxt)}</span></span>` +
      `<button class="m-more" type="button" aria-label="${escapeHtml(t("t_more"))}">⋯</button>`;
    li.querySelector(".m-more").onclick = (e) => { e.stopPropagation(); openMemberMenu(e.currentTarget, login, name); };
    li.tabIndex = 0; li.setAttribute("role", "button");
    li.onkeydown = (e) => { if (e.target === li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openMiniProfile(login); } };
    li.onclick = () => openMiniProfile(login);
    ul.appendChild(li);
  }
}
socket.on("peers", (list) => { peers.clear(); list.forEach((p) => peers.set(p.id, { name: p.name, login: p.login })); if (!$("infoPanel").classList.contains("hidden")) renderMembers(); });
socket.on("peer-joined", (p) => { peers.set(p.id, { name: p.name, login: p.login }); if (!$("infoPanel").classList.contains("hidden")) renderMembers(); });
socket.on("peer-left", (p) => { peers.delete(p.id); if (!$("infoPanel").classList.contains("hidden")) renderMembers(); });

// ---------- Сообщения ----------
const messagesEl = $("messages");
// Skeleton placeholders shown while a chat's history is loading (initial open
// or a scroll-up chunk) — nicer than a blank pane.
function showMsgSkeletons(n = 8) {
  clearMsgSkeletons(); chatEmptyNote(false);
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n; i++) {
    const d = document.createElement("div");
    d.className = "msg-skel" + (i % 3 === 1 ? " me" : "");
    d.innerHTML = `<span class="sk-bubble" style="width:${45 + ((i * 53) % 45)}%"></span>`;
    frag.appendChild(d);
  }
  messagesEl.appendChild(frag);
}
function showTopSkeletons(n = 3) {
  const anchor = messagesEl.querySelector(".hist-sep") || messagesEl.firstChild;
  for (let i = 0; i < n; i++) {
    const d = document.createElement("div"); d.className = "msg-skel top-skel" + (i % 2 ? " me" : "");
    d.innerHTML = `<span class="sk-bubble" style="width:${50 + ((i * 41) % 40)}%"></span>`;
    messagesEl.insertBefore(d, anchor);
  }
}
function clearMsgSkeletons() { messagesEl.querySelectorAll(".msg-skel").forEach((s) => s.remove()); }
// "Chat is empty — send a message" placeholder for a conversation with no history.
function chatEmptyNote(show) {
  let n = messagesEl.querySelector(".chat-empty-note");
  if (show && !messagesEl.querySelector(".msg")) {
    if (!n) { n = document.createElement("div"); n.className = "chat-empty-note"; messagesEl.appendChild(n); }
    n.innerHTML = `<div class="cen-icon">${window.ICON.send || ""}</div><div class="cen-title">${escapeHtml(t("chat_empty_title"))}</div><div class="cen-sub">${escapeHtml(t("chat_empty_sub"))}</div>`;
  } else if (n) { n.remove(); }
}
const CHUNK = 25;            // messages per chunk (initial load + each scroll-up)
const KEEP_CHUNKS = 3;       // max chunks kept in the DOM before older ones are unloaded
let _moreLoading = false;
let _moreHas = true;
let _moreOldest = null;
// When a chat opens we want it pinned to the newest message — exactly where the
// "jump to newest" button lands. But content keeps GROWING after the first scroll
// (images decode, videos get their box, link previews fetch + insert) which used to
// leave the view a bit above the bottom. So we keep re-pinning to the bottom as the
// layout settles: a MutationObserver catches inserted nodes (link previews, etc.),
// media 'load' catches image decode, and a couple of timed passes catch the rest.
// It stops the instant the user scrolls up (the scroll handler calls releaseStick).
let _stickBottom = false, _stickMO = null;
function stickBottomDuringMedia() {
  releaseStick();
  _stickBottom = true;
  const pin = () => { if (_stickBottom) scrollDown(); };
  pin(); requestAnimationFrame(pin);
  [60, 160, 320, 600, 1000].forEach((ms) => setTimeout(pin, ms));
  _stickMO = new MutationObserver(pin);
  _stickMO.observe(messagesEl, { childList: true, subtree: true });
  messagesEl.querySelectorAll(".msg img").forEach((img) => {
    if (!img.complete) img.addEventListener("load", pin, { once: true });
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(pin);   // web fonts reflow the bubbles
  setTimeout(releaseStick, 4000); // safety: never fight the user forever
}
// Photos arriving after the history is drawn used to push the list down in a visible jump.
// Hold the list invisible (still laid out, so the pin keeps working) until the last few images
// have their size, or 300ms at most, then show it already sitting on the newest message.
function settleThenReveal() {
  const imgs = [...messagesEl.querySelectorAll(".msg img")].slice(-6).filter((i) => !i.complete);
  if (!imgs.length) return;
  messagesEl.classList.add("settling");
  const done = () => { if (!messagesEl.classList.contains("settling")) return; scrollDown(); messagesEl.classList.remove("settling"); };
  Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); }))).then(done);
  setTimeout(done, 300);
}
function releaseStick() { _stickBottom = false; if (_stickMO) { _stickMO.disconnect(); _stickMO = null; } }
// Only the user's own hand ends the pin. It used to be ANY scroll event that wasn't at the
// bottom — but our own scrollDown() fires one a frame later, by which time the freshly
// rendered list had grown, so the pin let go of itself, the "near the top" prefetch pulled in
// the older chunk, and the chat opened stuck ~a screen above the newest message.
["wheel", "touchstart", "pointerdown"].forEach((ev) => messagesEl.addEventListener(ev, (e) => {
  if (!_stickBottom) return;
  if (ev === "wheel" && e.deltaY > 0) return;   // scrolling DOWN at the bottom isn't leaving it
  if (ev === "pointerdown" && e.target !== messagesEl) return;   // only a grab of the scrollbar itself
  releaseStick();
}, { passive: true }));
messagesEl.addEventListener("keydown", (e) => { if (_stickBottom && ["PageUp", "ArrowUp", "Home"].includes(e.key)) releaseStick(); });
// Newest message id currently in the DOM — so "jump to newest" knows whether we
// already have the latest chunk or must re-fetch it from the server.
let _newestId = null;

// Chunks load INSTANTLY (no per-message animation). Initial load = 25 messages.
socket.on("history", (list) => {
  messagesEl.innerHTML = "";
  _moreLoading = false;
  const cleared = clearedChats.get(myRoom);
  if (cleared) list = list.filter((m) => m.ts > cleared);
  _moreHas = list.length >= CHUNK;
  _moreOldest = list.length ? list[0].id : null;
  _newestId = list.length ? list[list.length - 1].id : null;
  if (list.length && _moreHas) { const sep = document.createElement("div"); sep.className = "system-msg hist-sep"; sep.textContent = t("prev_messages"); messagesEl.appendChild(sep); }
  list.forEach((m) => renderMessage(m, false, isPingForMe(m), true));
  refreshOutgoingStatuses(); // apply real delivered/read state (watermark may have arrived first)
  chatEmptyNote(true); // "Chat is empty…" when there's genuinely no history
  const last = list[list.length - 1]; const c = chats.get(myRoom);
  if (c && last) { c.last = preview(last); c.ts = last.ts; renderChatList($("searchInput").value); }
  placeUnreadDivider(list.length);
  flushPendingForward();   // a forward waiting on this room's join
  renderDtmNotesFor(myRoom);
  settleThenReveal();
  stickBottomDuringMedia();
  updateJumpBtn();
  setTimeout(markDeliveredSeenUpToLast, 50);
});
// "Unread from here": drop a marker above the messages that arrived while you were away. Uses
// the unread count captured when the chat was opened — the same number the badge showed.
let pendingUnread = 0;
function placeUnreadDivider(loaded) {
  const n = pendingUnread; pendingUnread = 0;
  if (!n || n > loaded) return;                       // none, or they're older than this chunk
  const rows = messagesEl.querySelectorAll(".msg");
  const target = rows[rows.length - n]; if (!target) return;
  const div = document.createElement("div");
  div.className = "unread-sep"; div.textContent = t("unread_from_here");
  messagesEl.insertBefore(div, target);
  // The divider marks where the unread starts; the chat itself still opens on the newest
  // message (stickBottomDuringMedia), as people expect.
}
// A jump landed: replace the list with the returned window and flash the anchor. Paging older
// still works from here — _moreOldest points at the top of the new window.
socket.on("jump-result", ({ msgs, anchorId }) => {
  if (!msgs || !msgs.length) return;
  messagesEl.innerHTML = "";
  _moreLoading = false;
  _moreHas = true;
  _moreOldest = msgs[0].id;
  _newestId = msgs[msgs.length - 1].id;
  const sep = document.createElement("div"); sep.className = "system-msg hist-sep"; sep.textContent = t("prev_messages");
  messagesEl.appendChild(sep);
  msgs.forEach((m) => renderMessage(m, false, false, true));
  refreshOutgoingStatuses();
  const el = messagesEl.querySelector(`.msg[data-id="${anchorId || pendingJumpId}"]`);
  if (el) { el.scrollIntoView({ block: "center" }); flashMessage(el); }
  pendingJumpId = null;
});
// Older chunk prepended on scroll-up — instant, scroll position preserved.
socket.on("more-messages", ({ msgs, before }) => {
  clearMsgSkeletons(); // remove the top loading placeholders
  if (!msgs || !msgs.length) { _moreHas = false; _moreLoading = false; removeHistSep(); return; }
  const cleared = clearedChats.get(myRoom);
  if (cleared) msgs = msgs.filter((m) => m.ts > cleared);
  if (!msgs.length) { _moreHas = false; _moreLoading = false; removeHistSep(); return; }
  const prevH = messagesEl.scrollHeight;
  const prevTop = messagesEl.scrollTop;
  // Keep the "previous messages" marker pinned to the very top; older messages
  // get inserted just below it (before the current oldest message).
  const sep = messagesEl.querySelector(".hist-sep");
  const anchor = sep ? sep.nextSibling : messagesEl.firstChild;
  // renderMessage appends to the bottom; capture what it adds, then move that
  // block to the top *in order* (before a FIXED anchor — no index shifting).
  const startIdx = messagesEl.children.length;
  for (const m of msgs) renderMessage(m, false, isPingForMe(m), true);
  const added = Array.prototype.slice.call(messagesEl.children, startIdx);
  // The first day-separator is computed against the newest message (wrong
  // context for a prepend) — drop that stray one; keep the correct inner ones.
  if (added.length && added[0].classList.contains("day-sep")) { added[0].remove(); added.shift(); }
  for (const node of added) messagesEl.insertBefore(node, anchor);
  // Preserve the viewport: the message the user was looking at stays put.
  // IMPORTANT: do it INSTANTLY — the list has `scroll-behavior: smooth`, which
  // would otherwise animate this restore downward and drag the reader back
  // toward the recent messages every time a chunk loads.
  const _sb = messagesEl.style.scrollBehavior;
  messagesEl.style.scrollBehavior = "auto";
  messagesEl.scrollTop = prevTop + (messagesEl.scrollHeight - prevH);
  messagesEl.style.scrollBehavior = _sb;
  _moreOldest = msgs[0].id;
  _moreHas = msgs.length >= CHUNK;
  _moreLoading = false;
  refreshOutgoingStatuses(); // older "me" messages get their real delivered/read ticks
  if (!_moreHas) removeHistSep();
  updateJumpBtn();
});
function removeHistSep() { const s = messagesEl.querySelector(".hist-sep"); if (s) s.remove(); }

// Unload chunks above the newest KEEP_CHUNKS when we're back near the bottom, so
// the DOM stays small after scrolling up through history.
function pruneOldChunks() {
  const keep = CHUNK * KEEP_CHUNKS;
  const msgs = messagesEl.querySelectorAll(".msg");
  if (msgs.length <= keep) return;
  const firstKeep = msgs[msgs.length - keep];
  while (messagesEl.firstChild && messagesEl.firstChild !== firstKeep) messagesEl.removeChild(messagesEl.firstChild);
  const oid = Number(firstKeep.dataset.id);
  if (oid) { _moreOldest = oid; _moreHas = true; }
}

const atBottom = () => messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
function updateJumpBtn() { const b = $("jumpNewer"); if (b) b.classList.toggle("show", !atBottom()); }

// "Jump to newest": the newest chunk is always in the DOM (pruning only drops
// older/top chunks), so we unload the older chunks and scroll to the bottom.
function jumpToNewest() { pruneOldChunks(); scrollDown(true); updateJumpBtn(); }

messagesEl.addEventListener("scroll", () => {
  // One geometry read per scroll event (atBottom() was evaluated three times per event).
  const bottom = atBottom();
  const jb = $("jumpNewer"); if (jb) jb.classList.toggle("show", !bottom);
  if (bottom) scheduleSeen();
  if (_stickBottom) { if (!bottom) scrollDown(); return; }   // still pinned: content grew → follow it
  if (bottom) pruneOldChunks();
  // Prefetch the next older chunk WELL BEFORE the top (no debounce) so it's
  // already in place by the time the user scrolls up to it — seamless, no
  // visible loading. The _moreLoading guard prevents duplicate requests.
  if (!_moreLoading && _moreHas && _moreOldest && messagesEl.scrollTop < 1000) {
    _moreLoading = true;
    showTopSkeletons(); // only seen if the user scrolls faster than the fetch
    socket.emit("load-more", { before: _moreOldest });
  }
}, { passive: true });
{ const jb = $("jumpNewer"); if (jb) jb.onclick = jumpToNewest; }
socket.on("message", (m) => {
  const ping = isPingForMe(m);
  const mine = profile && m.fromLogin === profile.login;
  if (myRoom === m.room || !m.room) {
    // Своё сообщение пришло round-trip'ом — найдём локальный оптимистичный пузырь,
    // иначе отрендерим как обычно (на случай если локальный был утерян).
    if (mine && m.localId) {
      const localEl = messagesEl.querySelector(`.msg.me[data-localid="${m.localId}"]`);
      if (localEl) {
        // обновим data-id, статус acked и иконки; контент уже отрисован
        localEl.dataset.id = m.id != null ? m.id : "";
        localEl.dataset.acked = "1";
        statusOf(localEl); // пересчитать статус (pending → sent)
      } else {
        renderMessage(m, true, ping);
      }
    } else {
      renderMessage(m, true, ping);
    }
  }
  const c = chats.get(myRoom); if (c) { c.last = preview(m); c.ts = m.ts; if (c.type === "dm") persistDMs(); scheduleChatList(); }
  if (!mine && !isDnd()) { if (ping) sfx.mention(); else if (!isMuted(myRoom) && msgSoundAllowed(true)) msgSfxForTheme()(); }
  // «delivery» путём отправляется в renderMessage (там же и для истории, и для live), дублировать не нужно.
  // «seen» ставим ТОЛЬКО на явных действиях пользователя: открыл чат / сделал его видимым.
});
// Сервер подтвердил сохранение нашего сообщения — снимаем «pending».
socket.on("msg-ack", ({ localId, id, room: ackRoom }) => {
  if (localId != null) fileSent(Number(localId));
  if (!ackRoom || ackRoom !== myRoom) return;
  const el = messagesEl.querySelector(`.msg.me[data-localid="${localId}"]`);
  if (el) { el.dataset.id = id != null ? id : (el.dataset.id || ""); el.dataset.acked = "1"; statusOf(el); }
});
// Сервер отклонил сообщение как спам (флуд/дубль). Обычно клиент режет раньше и сюда
// не доходит, но это бэкстоп: убираем оптимистичный пузырь и показываем подсказку.
socket.on("rate-limited", ({ reason, localId } = {}) => {
  if (localId != null) { const el = messagesEl.querySelector(`.msg.me[data-localid="${localId}"]`); if (el) el.remove(); }
  notify(t(reason === "duplicate" ? "spam_duplicate" : "spam_flood"));
});
// Снимок курсоров для всей комнаты (приходит на join и при каждом обновлении).
socket.on("watermark", ({ updates }) => { applyWatermarkUpdates(updates); });
socket.on("dm-ping", ({ room, fromLogin, fromName, mention, ts, last }) => {
  // Room-type aware: a DM ping resolves to (or creates) the DM chat; a GROUP ping updates the
  // existing group chat — NEVER a DM keyed by the sender (that spawned phantom "named-after-them"
  // contacts on every group message).
  const isDm = !!room && room.startsWith("@dm:");
  const c = isDm
    ? upsertChat({ key: room, type: "dm", login: fromLogin, name: fromName, last: "", ts: Date.now(), unread: 0 })
    : chats.get(room);
  if (c) { c.ts = ts || Date.now(); if (last) c.last = preview(last); }
  if (myRoom !== room) {
    if (c) { c.unread = (c.unread || 0) + 1; if (mention) c.mentioned = true; }
    // Mentions ping through a mute (like Discord); ordinary messages respect it. DnD silences all.
    const kind = mention ? "mention" : isDm ? "dm" : "group";
    if (!isDnd() && (mention || !isMuted(room)) && ntAllows(kind)) {
      ntSound(() => (mention ? sfx.mention() : msgSoundAllowed(false) && msgSfxForTheme()()));
      ntVibrate(mention ? 60 : 25);
      const line = mention ? t("mention_ping", { name: fromName }) : t("dm_ping", { name: fromName });
      const grp = !isDm && c ? (c.name || c.title || "") : "";
      ntToast(line, room, { name: fromName, login: fromLogin, group: grp, body: NT.preview && last ? preview(last) : line });
      ntDesktop(fromName, line, room);
    }
  }
  if (isDm) persistDMs();
  scheduleChatList();
});
// Silent preview refresh for a chat you're not viewing (call started/ended, …).
socket.on("chat-preview", ({ room, ts, last } = {}) => {
  const c = chats.get(room); if (!c || !last || room === myRoom) return;
  c.last = preview(last); if (ts) c.ts = ts;
  scheduleChatList();
});
socket.on("dm-blocked", (d) => { const r = d && d.reason; notify(r === "blocked_by_recipient" ? t("blocked_by_user") : r === "blocked_sender" ? t("blocked_msg_send") : t("dm_need_friend")); if (r) loadRelations(); });
socket.on("channel-readonly", () => notify(t("channel_readonly")));
socket.on("call-refused", ({ reason } = {}) => notify(reason === "channel" ? t("no_calls_in_channel") : t("err_generic")));
function isPingForMe(m) { if (m.type !== "text" || !profile) return false; const x = (m.text || "").toLowerCase(); if (/(^|\s)@all(?![\w-])/.test(x)) return true; return x.includes("@" + profile.login.toLowerCase()) || (profile.name && x.includes("@" + profile.name.toLowerCase())); }
function highlightMentions(html) { return html.replace(/@([\w.Ѐ-ӿ]+)/g, (full, name) => { const n = name.toLowerCase(); const me = n === "all" || (profile && (n === profile.login.toLowerCase() || n === (profile.name || "").toLowerCase())); const lg = mentionLogin(name); return `<span class="mention${me ? " me" : ""}"${lg ? ` data-profile="${lg}" role="button" tabindex="0"` : ""}>${full}</span>`; }); }
// Безопасное форматирование: сначала прячем URL в плейсхолдеры (чтобы упоминания не резали href), потом упоминания, потом возвращаем ссылки
// Inline Markdown (bold / italic / strike / spoiler) applied to ALREADY-escaped text —
// only this fixed set of tags is ever emitted, so no user HTML can slip through.
function mdInline(s) {
  s = s.replace(/\*\*([^\n]+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_\n]+?)__/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^_\w])_([^_\n]+?)_(?!_)/g, "$1<em>$2</em>");
  s = s.replace(/~~([^\n]+?)~~/g, "<del>$1</del>");
  s = s.replace(/\|\|([^\n]+?)\|\|/g, '<span class="spoiler">$1</span>');
  return s;
}
// Safe formatting: markdown + @mentions + auto-links. Code and URLs are stashed in
// control-char placeholders (impossible in the escaped text) so other rules never touch
// their contents, and restored last — code last of all so it is never re-parsed.
function formatMessage(text) {
  let html = escapeHtml(String(text || "").replace(/[-]/g, ""));
  const code = [];
  html = html.replace(/```\n?([\s\S]*?)```/g, (_, c) => "" + (code.push({ b: true, c: c.replace(/\n$/, "") }) - 1) + "");
  html = html.replace(/`([^`\n]+?)`/g, (_, c) => "" + (code.push({ b: false, c }) - 1) + "");
  const links = [];
  html = html.replace(/(https?:\/\/[^\s-]+)/g, (u) => "" + (links.push(u) - 1) + "");
  html = html.replace(/^&gt; ?(.*)$/gm, "<blockquote>$1</blockquote>");
  html = mdInline(html);
  html = highlightMentions(html);
  html = html.replace(/(\d+)/g, (_, i) => `<a href="${links[i]}" target="_blank" rel="noopener noreferrer" style="color:#7dffaf">${links[i]}</a>`);
  html = html.replace(/(\d+)/g, (_, i) => code[i].b ? `<pre class="md-pre"><code>${code[i].c}</code></pre>` : `<code class="md-code">${code[i].c}</code>`);
  return html;
}
function firstUrl(text) { const m = (text || "").match(/https?:\/\/[^\s]+/); return m ? m[0] : null; }
function ytId(url) { const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/); return m ? m[1] : null; }
// Превью ссылки/видео под сообщением
function addLinkExtras(wrap, text) {
  const url = firstUrl(text); if (!url) return;
  const yid = ytId(url);
  // Only keep the view pinned to the bottom if we're ALREADY there — otherwise a
  // preview on an older message (rendered while scrolling up) would yank the user
  // back down to the latest messages.
  if (yid) { const d = document.createElement("div"); d.className = "yt-embed"; d.innerHTML = `<iframe src="https://www.youtube.com/embed/${yid}" allow="autoplay;encrypted-media;picture-in-picture" allowfullscreen></iframe>`; const stick = atBottom(); wrap.appendChild(d); if (stick) scrollDown(); return; }
  fetch("/api/link-preview?url=" + encodeURIComponent(url))
    .then((r) => r.json()).then((d) => {
      if (!d || (!d.title && !d.image)) return;
      const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.className = "link-preview";
      a.innerHTML = (d.image ? `<img class="lp-img" src="${escapeHtml(d.image)}" data-fallback="remove">` : "") +
        `<div class="lp-body"><div class="lp-site">${escapeHtml(d.site || "")}</div><div class="lp-title">${escapeHtml(d.title || "")}</div><div class="lp-desc">${escapeHtml(d.description || "")}</div></div>`;
      const stick = atBottom(); wrap.appendChild(a); if (stick) scrollDown();
    }).catch(() => {});
}

// Inline keyboard under a bot/webhook message. `u` buttons are links (open in a new tab);
// `d` buttons fire a callback query the bot handles. Server validates the shape, but we
// still escape everything — buttons are attacker-controlled content from a bot.
function renderKeyboard(rows, mid) {
  if (!Array.isArray(rows) || !rows.length) return "";
  let h = `<div class="msg-kb" data-mid="${mid != null ? mid : ""}">`;
  for (const row of rows) {
    if (!Array.isArray(row) || !row.length) continue;
    h += `<div class="kb-row">`;
    for (const b of row) {
      const label = escapeHtml(String(b.t || ""));
      if (b.u) h += `<a class="kb-btn" href="${escapeHtml(String(b.u))}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      else h += `<button type="button" class="kb-btn" data-cb="${escapeHtml(String(b.d || ""))}">${label}</button>`;
    }
    h += `</div>`;
  }
  return h + `</div>`;
}
// "Delete for me": hides someone else's message on this device only (nobody is told).
let hiddenMsgs = new Set(); try { hiddenMsgs = new Set(JSON.parse(localStorage.getItem("dialog_hidden_msgs") || "[]")); } catch {}
function hideMsgForMe(id) {
  hiddenMsgs.add(Number(id)); try { localStorage.setItem("dialog_hidden_msgs", JSON.stringify([...hiddenMsgs].slice(-2000))); } catch {}
  const el = messagesEl.querySelector(`.msg[data-id="${id}"]`); if (el) el.remove();
}
function renderMessage(m, scroll = true, ping = false, instant = false) {
  if (m.id != null && hiddenMsgs.has(Number(m.id))) return;
  const mine = profile && m.fromLogin === profile.login;
  const isB = !mine && m.fromLogin && blocked.has(m.fromLogin);
  const wrap = document.createElement("div");
  // `instant` (history / load-more chunks) skips the enter animation so a chunk
  // appears immediately instead of animating in one by one.
  wrap.className = "msg" + (mine ? " me" : "") + (ping ? " ping" : "") + (isB ? " blocked" : "") + (instant ? " no-anim" : "");
  wrap.dataset.id = m.id != null ? m.id : "";
  if (m.fromLogin) wrap.dataset.from = m.fromLogin;
  if (m.name) wrap.dataset.fromname = m.name;
  if (m.ts) wrap.dataset.ts = String(m.ts);
  if (m.localId != null) wrap.dataset.localid = String(m.localId);
  if (m._optimistic) wrap.dataset.acked = ""; // ещё не подтверждено сервером
  else if (m.id != null) wrap.dataset.acked = "1";
  if (isB) wrap.dataset.blocklabel = t("blocked_msg");
  let inner = "";
  const sysType = ["call_started", "call_ended", "call_missed", "join", "leave"].includes(m.type);
  if (sysType) {
    wrap.classList.add("sys");
    const name = escapeHtml(m.name);
    if (m.type === "call_started") inner += `<div class="sys-line call">📞 ${t("call_started_by", { name })}</div>`;
    else if (m.type === "call_ended") inner += `<div class="sys-line call">📞 ${t("call_ended")} — ${escapeHtml(m.text)}</div>`;
    else if (m.type === "call_missed") inner += `<div class="sys-line call missed">📞 ${t("call_missed")} (${escapeHtml(m.text)})</div>`;
    const who = m.fromLogin ? `<span class="sys-who" data-profile="${escapeHtml(m.fromLogin)}" role="button" tabindex="0">${name}</span>` : name;
    if (m.type === "join") inner += `<div class="sys-line join">→ ${who} ${t("joined_chat")}</div>`;
    else if (m.type === "leave") inner += `<div class="sys-line leave">← ${who} ${t("left_chat")}</div>`;
  } else {
    if (!mine && curKind === "group") inner += `<div class="who"><span class="who-name" data-profile="${escapeHtml(m.fromLogin || "")}" role="button" tabindex="0">${escapeHtml(m.name)}</span></div>`;
    // Forward attribution + the quoted line of a reply. The quote is clickable: it scrolls to
    // the parent, fetching a window around it when it's outside what's loaded.
    if (m.fwdFrom) inner += `<div class="fwd-tag">${window.ICON.forward || "↪"} ${t("forwarded_from", { name: `<span class="fwd-who" data-profile="${escapeHtml(m.fwdFrom)}" role="button" tabindex="0">${escapeHtml(m.fwdName || m.fwdFrom)}</span>` })}</div>`;
    if (m.replyTo) {
      const rn = escapeHtml(m.replyName || "");
      const rt = m.replyText ? escapeHtml(m.replyText) : (m.replyType && m.replyType !== "text" ? t("pv_" + (m.replyType === "image" || m.replyType === "gif" ? "photo" : m.replyType === "video" ? "video" : m.replyType === "audio" ? "voice" : m.replyType === "sticker" ? "sticker" : "file")) : t("reply_gone"));
      inner += `<button type="button" class="quote" data-jump="${m.replyTo}"><span class="q-name">${rn}</span><span class="q-text">${rt}</span></button>`;
    }
    if (m.type === "e2e") inner += `<div class="bubble e2e" data-e2e="${escapeHtml(m.text || "")}"><span class="e2e-wait">🔒 ${t("e2e_decrypting")}</span></div>`;
    else if (m.type === "text") inner += `<div class="bubble">${formatMessage(m.text)}</div>`;
    else if (m.type === "once") inner += `<div class="bubble">${escapeHtml(preview(m))}<br><small>${t("once_new")}</small></div>`;
    // Stickers deliberately have no bubble chrome — the art is the message.
    else if (m.type === "sticker") inner += `<div class="bubble sticker"><img src="${m.media}" alt="${escapeHtml(m.mediaName || "")}" loading="lazy" decoding="async"></div>`;
    else if (m.type === "image" || m.type === "gif") inner += `<div class="bubble media${m.text ? " has-cap" : ""}"><img src="${smallPic(m)}" data-full="${m.media}" alt="" loading="lazy" decoding="async"><div class="media-ov"><button class="media-btn media-dl" data-name="${escapeHtml(m.mediaName || "image.png")}" title="${t("download")}">${window.ICON.download || "⬇"}</button></div>${m.text ? `<div class="media-cap">${formatMessage(m.text)}</div>` : ""}</div>`;
    else if (m.type === "video") inner += `<div class="bubble media${m.text ? " has-cap" : ""}"><video src="${m.media}" controls preload="none"></video><div class="media-ov"><button class="media-btn media-expand" data-name="${escapeHtml(m.mediaName || "video.mp4")}" title="${t("fullscreen")}">${window.ICON.maximize || "⛶"}</button><button class="media-btn media-dl" data-name="${escapeHtml(m.mediaName || "video.mp4")}" title="${t("download")}">${window.ICON.download || "⬇"}</button></div>${m.text ? `<div class="media-cap">${formatMessage(m.text)}</div>` : ""}</div>`;
    else if (m.type === "audio") inner += voiceBubbleHTML(m);
    else if (m.type === "file" && String(m.media).startsWith("share:")) {   // comes from a person's device: only the new app can fetch it
      inner += `<div class="bubble file"><span class="file-icon">📎</span><span class="file-meta"><span class="file-name">${escapeHtml(m.mediaName || t("file_untitled"))}</span><span class="file-size">${m.mediaSize ? formatFileSize(m.mediaSize) + " · " : ""}${t("file_new_only")}</span></span></div>`;
    }
    else if (m.type === "file") {
      const safeName = escapeHtml(m.mediaName || t("file_untitled"));
      const sizeBytes = m.mediaSize || mediaBytesFromDataUrl(m.media);
      const sizeStr = sizeBytes ? formatFileSize(sizeBytes) : "";
      inner += `<a class="bubble file" href="${m.media}" download="${escapeHtml(m.mediaName || "file")}" title="${safeName}">` +
        `<span class="file-icon">📎</span>` +
        `<span class="file-meta"><span class="file-name">${safeName}</span>` +
        (sizeStr ? `<span class="file-size">${sizeStr}</span>` : "") +
        `</span><span class="file-dl" aria-hidden="true">⬇</span></a>`;
    }
    if (m.buttons && m.buttons.length) inner += renderKeyboard(m.buttons, m.id);
    const statusSpan = mine ? `<span class="msg-status" data-status="pending" title="${t("status_pending")}">${window.ICON.clock}</span>` : "";
    inner += `<div class="time">${fmtTime(m.ts)}<span class="edited-tag">${m.edited ? " · " + t("edited") : ""}</span>${statusSpan}</div>`;
    inner += `<div class="reactions"></div>`;
    if (m.id != null && !isB) {
      inner += `<div class="msg-actions"><button class="ma-btn ma-reply" title="${t("reply")}">${window.ICON.reply}</button>` +
        `<button class="ma-btn ma-react" title="${t("react")}">${window.ICON.smile}</button>` +
        (mine && m.type === "text" ? `<button class="ma-btn ma-edit" title="${t("edit")}">${window.ICON.edit}</button>` : "") +
        (mine ? `<button class="ma-btn ma-del" title="${t("delete_msg")}">${window.ICON.trash}</button>` : "") + `</div>`;
    }
  }
  // A real message clears the "chat is empty" placeholder / any skeletons.
  const _en = messagesEl.querySelector(".chat-empty-note"); if (_en) _en.remove();
  if (messagesEl.querySelector(".msg-skel")) clearMsgSkeletons();
  // Разделитель дат — перед сообщением сменились сутки относительно последнего видимого.
  const curDay = new Date(m.ts).toDateString();
  const last = messagesEl.lastElementChild;
  if (last && last.dataset && last.dataset.day && last.dataset.day !== curDay) {
    const sep = document.createElement("div");
    sep.className = "day-sep";
    sep.textContent = dayLabel(curDay);
    messagesEl.appendChild(sep);
    sep.dataset.day = curDay;
  }
  wrap.dataset.day = curDay;
  wrap.innerHTML = inner;
  renderReactions(wrap, m.reactions || {});
  messagesEl.appendChild(wrap);
  if (m.type === "e2e") decryptBubble(wrap.querySelector(".bubble.e2e"));   // decrypt locally, in place
  // Link previews are a server-side fetch — never run them for encrypted chats
  // (the server must not see the URL) or for encrypted bubbles.
  if (m.type === "text" && !isB && !isSecret(m.room || myRoom)) addLinkExtras(wrap, m.text);
  // Для входящих сразу же отправляем ACK доставки (на любое сообщение, в т.ч. live broadcast).
  if (!mine && m.id && !sysType) { setTimeout(() => socket.emit("delivery", { maxId: m.id }), 0); if (!instant) scheduleSeen(); }
  if (scroll) scrollDown();
}
// Telegram/WhatsApp-style grouping: a run of messages from the same person, each within
// GROUP_GAP of the one before, sits tight together and only the last one shows the time (and,
// in groups, only the first one the name). A longer pause, another sender, a system line or a
// day/unread separator starts a new group. Recomputed in one pass whenever messages are added.
const GROUP_GAP = 3 * 60 * 1000;
let _groupRaf = 0;
function regroupMessages() {
  _groupRaf = 0;
  let prev = null;
  for (const el of messagesEl.children) {
    const isMsg = el.classList.contains("msg") && !el.classList.contains("sys") && !el.classList.contains("dtm");
    if (!isMsg) { if (prev) prev.classList.remove("g-more"); prev = null; continue; }
    const cont = !!prev && prev.dataset.from && prev.dataset.from === el.dataset.from
      && Math.abs((+el.dataset.ts || 0) - (+prev.dataset.ts || 0)) < GROUP_GAP;
    el.classList.toggle("g-cont", cont);
    if (prev) prev.classList.toggle("g-more", cont);
    prev = el;
  }
  if (prev) prev.classList.remove("g-more");
}
new MutationObserver(() => { if (!_groupRaf) _groupRaf = requestAnimationFrame(regroupMessages); })
  .observe(messagesEl, { childList: true });
// ================== Reply · forward · pin · select · search · drafts ==================
// All of this hangs off the open room (myRoom) and is cleared by openChat, so nothing leaks
// from one chat into the next.
let replyTarget = null;      // { id, name, text } while composing a reply
let pinnedId = null;         // id of this room's pinned message (server is the source of truth)
let selectMode = false;
const selectedIds = new Set();

// ---- Reply ----
function msgSnippet(wrap) {
  const b = wrap.querySelector(".bubble");
  if (b && b.textContent.trim()) return b.textContent.trim().slice(0, 140);
  const f = wrap.querySelector(".file-name");
  if (f) return "📎 " + f.textContent.trim();
  if (wrap.querySelector("img")) return "🖼 " + t("pv_photo");
  if (wrap.querySelector("video")) return "🎬 " + t("pv_video");
  if (wrap.querySelector("audio")) return "🎤 " + t("pv_voice");
  return "";
}
function startReply(wrap) {
  const id = Number(wrap.dataset.id); if (!id) return;
  replyTarget = { id, name: wrap.dataset.fromname || wrap.dataset.from || "", text: msgSnippet(wrap) };
  const bar = $("replyBar"); if (!bar) return;
  $("replyName").textContent = replyTarget.name;
  $("replyText").textContent = replyTarget.text;
  bar.classList.remove("hidden");
  const inp = $("msgInput"); if (inp) inp.focus();
}
function clearReply() { replyTarget = null; const bar = $("replyBar"); if (bar) bar.classList.add("hidden"); }
$("replyCancel") && ($("replyCancel").onclick = clearReply);

// ---- Swipe a message left or right to reply (hold for the menu: forward, copy, …) ----
// Only after the gesture is clearly horizontal, so it never steals a scroll. The bubble
// follows the finger and an icon fades in, so it's obvious what will happen on release.
(function initMessageSwipe() {
  const TRIGGER = 64, SLOP = 12;
  let sw = null;
  messagesEl.addEventListener("touchstart", (e) => {
    if (selectMode || e.touches.length !== 1) return;
    const wrap = e.target.closest(".msg");
    if (!wrap || !wrap.dataset.id) return;
    const p = e.touches[0];
    sw = { wrap, x: p.clientX, y: p.clientY, dx: 0, locked: null };
  }, { passive: true });
  messagesEl.addEventListener("touchmove", (e) => {
    if (!sw) return;
    const p = e.touches[0];
    const dx = p.clientX - sw.x, dy = p.clientY - sw.y;
    if (!sw.locked) {
      if (Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(dx)) { reset(); return; }   // vertical → let it scroll
      if (Math.abs(dx) < SLOP) return;
      sw.locked = "x";
      sw.wrap.classList.add("swiping");
    }
    e.preventDefault();
    // Resist past the trigger so the travel stays small and the intent stays legible.
    sw.dx = Math.abs(dx) > TRIGGER ? Math.sign(dx) * (TRIGGER + (Math.abs(dx) - TRIGGER) * 0.25) : dx;
    sw.wrap.style.transform = `translateX(${sw.dx}px)`;
    sw.wrap.dataset.swipe = sw.dx < 0 ? "reply" : "reply-r";
    sw.wrap.classList.toggle("swipe-armed", Math.abs(sw.dx) >= TRIGGER);
  }, { passive: false });
  const end = () => {
    if (!sw) return;
    const { wrap, dx } = sw;
    if (Math.abs(dx) >= TRIGGER) {
      const id = Number(wrap.dataset.id);
      startReply(wrap);   // either direction replies; Forward lives in the hold menu
      if (navigator.vibrate) try { navigator.vibrate(12); } catch {}
    }
    reset();
  };
  function reset() {
    if (!sw) return;
    sw.wrap.style.transform = "";
    sw.wrap.classList.remove("swiping", "swipe-armed");
    delete sw.wrap.dataset.swipe;
    sw = null;
  }
  messagesEl.addEventListener("touchend", end);
  messagesEl.addEventListener("touchcancel", reset);
})();

// ---- Jump to a message (quote click, search hit, date pick) ----
// In the DOM → scroll + flash it. Otherwise ask the server for a window around it; the
// "jump-result" handler rebuilds the list, after which older chunks still page in normally.
function jumpToMessage(id) {
  if (!id) return;
  const el = messagesEl.querySelector(`.msg[data-id="${id}"]`);
  if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); flashMessage(el); return; }
  pendingJumpId = id;
  socket.emit("jump-to", { id });
}
let pendingJumpId = null;
function flashMessage(el) { el.classList.add("jump-flash"); setTimeout(() => el.classList.remove("jump-flash"), 1400); }

// ---- Pinned message ----
function canPinHere() {
  if (curKind === "dm") return true;              // either side may pin in a DM
  return curKind === "group" && groupOwner;       // groups/channels: owner only
}
async function pinMessageId(id) {
  if (!myRoom) return;
  await api("/api/pin", { room: myRoom, id });    // the server broadcasts "pinned" to the room
}
function renderPinned(p) {
  pinnedId = p && p.id ? p.id : null;
  const bar = $("pinnedBar"); if (!bar) return;
  if (!p) { bar.classList.add("hidden"); return; }
  $("pinnedText").textContent = preview(p) || "";
  bar.classList.remove("hidden");
  bar.onclick = (e) => { if (!e.target.closest("#pinnedUnpin")) jumpToMessage(p.id); };
  const x = $("pinnedUnpin"); if (x) x.classList.toggle("hidden", !canPinHere());
}
$("pinnedUnpin") && ($("pinnedUnpin").onclick = (e) => { e.stopPropagation(); pinMessageId(null); });
socket.on("pinned", ({ room, pinned }) => { if (room === myRoom) renderPinned(pinned); });

// ---- Multi-select ----
function enterSelectMode() {
  if (selectMode) return;
  selectMode = true; selectedIds.clear();
  messagesEl.classList.add("selecting");
  $("selectBar").classList.remove("hidden");
  updateSelectCount();
}
function exitSelectMode() {
  selectMode = false; selectedIds.clear();
  messagesEl.classList.remove("selecting");
  messagesEl.querySelectorAll(".msg.sel").forEach((el) => el.classList.remove("sel"));
  $("selectBar").classList.add("hidden");
}
function toggleSelect(wrap) {
  const id = Number(wrap.dataset.id); if (!id) return;
  if (selectedIds.has(id)) { selectedIds.delete(id); wrap.classList.remove("sel"); }
  else { selectedIds.add(id); wrap.classList.add("sel"); }
  updateSelectCount();
  if (!selectedIds.size) exitSelectMode();
}
function updateSelectCount() { const c = $("selectCount"); if (c) c.textContent = String(selectedIds.size); }
function selectedTexts() {
  const out = [];
  for (const id of [...selectedIds].sort((a, b) => a - b)) {
    const el = messagesEl.querySelector(`.msg[data-id="${id}"]`); if (!el) continue;
    const who = el.dataset.fromname || el.dataset.from || "";
    const txt = msgSnippet(el);
    if (txt) out.push(who ? `${who}: ${txt}` : txt);
  }
  return out.join("\n");
}
$("selCancel") && ($("selCancel").onclick = exitSelectMode);
$("selCopy") && ($("selCopy").onclick = () => { copyToClipboard(selectedTexts()); notify(t("copied")); exitSelectMode(); });
$("selForward") && ($("selForward").onclick = () => { const ids = [...selectedIds]; exitSelectMode(); openForward(ids); });
$("selDelete") && ($("selDelete").onclick = () => {
  if (!confirm(t("confirm_delete"))) return;
  for (const id of selectedIds) socket.emit("msg-delete", { id });
  exitSelectMode();
});

// ---- Forward ----
let fwdIds = [];
function openForward(ids) {
  fwdIds = (ids || []).filter(Boolean);
  if (!fwdIds.length) return;
  $("fwdSearch").value = "";
  renderFwdList("");
  $("forwardModal").classList.remove("hidden");
}
function renderFwdList(filter) {
  const box = $("fwdList"); if (!box) return;
  box.innerHTML = "";
  const q = (filter || "").toLowerCase();
  for (const c of [...chats.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0))) {
    if (q && !(c.name || "").toLowerCase().includes(q)) continue;
    const row = document.createElement("button");
    row.type = "button"; row.className = "fwd-row";
    row.innerHTML = `<div class="avatar" style="width:32px;height:32px;font-size:13px">${initials(c.name)}</div><span>${escapeHtml(c.name)}</span>`;
    row.onclick = () => doForward(c.key);
    box.appendChild(row);
  }
}
$("fwdSearch") && ($("fwdSearch").oninput = (e) => renderFwdList(e.target.value));
$("fwdClose") && ($("fwdClose").onclick = () => $("forwardModal").classList.add("hidden"));
$("forwardModal") && $("forwardModal").addEventListener("click", (e) => { if (e.target === $("forwardModal")) $("forwardModal").classList.add("hidden"); });
// Forwarding re-sends the content into the target room with attribution. Media rides along by
// URL (offloaded attachments) so nothing is re-uploaded.
function doForward(targetKey) {
  const msgs = [];
  for (const id of fwdIds.sort((a, b) => a - b)) {
    const el = messagesEl.querySelector(`.msg[data-id="${id}"]`); if (!el) continue;
    const media = el.querySelector("img, video, audio, a.bubble.file");
    const cap = el.querySelector(".media-cap");
    const plain = el.querySelector(".bubble:not(.media):not(.file)");
    msgs.push({
      // Media keeps its caption (or none); a text message forwards its text.
      text: media ? (cap ? cap.textContent.trim() : "") : (plain ? plain.textContent.trim() : ""),
      fwdId: id,   // the server looks the original up; names sent from here aren't trusted
      media: media ? (media.getAttribute("src") || media.getAttribute("href")) : null,
      type: media ? (media.tagName === "IMG" ? "image" : media.tagName === "VIDEO" ? "video" : media.tagName === "AUDIO" ? "audio" : "file") : "text",
      mediaName: media ? (media.getAttribute("download") || "") : "",
    });
  }
  $("forwardModal").classList.add("hidden");
  if (!msgs.length) return;
  if (targetKey === myRoom) { sendForwarded(msgs); return; }
  const c = chats.get(targetKey);
  if (!c) return;
  // The server routes an emitted message by the socket's CURRENT room, so sending before the
  // join completes would drop the copy into the chat we just left. Queue it and let the
  // history event for the target room release it.
  pendingForward = { key: targetKey, msgs };
  openChat(c);
}
let pendingForward = null;
function sendForwarded(msgs) { for (const m of msgs) socket.emit("message", m); notify(t("forwarded")); }
function flushPendingForward() {
  if (!pendingForward || pendingForward.key !== myRoom) return;
  const { msgs } = pendingForward; pendingForward = null;
  sendForwarded(msgs);
}

// ---- In-chat search ----
let csTimer = null;
function toggleChatSearch() {
  const box = $("chatSearch"); if (!box) return;
  const opening = box.classList.contains("hidden");
  box.classList.toggle("hidden", !opening);
  if (opening) { $("chatSearchInput").value = ""; $("chatSearchResults").innerHTML = ""; $("chatSearchInput").focus(); }
}
$("chatSearchBtn") && ($("chatSearchBtn").onclick = toggleChatSearch);
$("chatSearchClose") && ($("chatSearchClose").onclick = () => $("chatSearch").classList.add("hidden"));
$("chatSearchInput") && ($("chatSearchInput").oninput = (e) => {
  clearTimeout(csTimer);
  const q = e.target.value.trim();
  if (q.length < 2) { $("chatSearchResults").innerHTML = ""; return; }
  csTimer = setTimeout(async () => {
    const { ok, data } = await api("/api/search?room=" + encodeURIComponent(myRoom) + "&q=" + encodeURIComponent(q), null, "GET");
    const box = $("chatSearchResults"); box.innerHTML = "";
    if (!ok || !data.results || !data.results.length) { box.innerHTML = `<div class="cs-empty">${t("no_results")}</div>`; return; }
    for (const r of data.results) {
      const row = document.createElement("button");
      row.type = "button"; row.className = "cs-row";
      row.innerHTML = `<span class="cs-who">${escapeHtml(r.name || "")}</span><span class="cs-txt">${escapeHtml(r.text || "")}</span><span class="cs-date">${fmtTime(r.ts)}</span>`;
      row.onclick = () => { $("chatSearch").classList.add("hidden"); jumpToMessage(r.id); };
      box.appendChild(row);
    }
  }, 220);
});

// ---------- Favourite (starred) messages ----------
// Private per user. favIds is the set for the open room, so the context menu can
// pick the right verb without asking the server per message.
let favIds = new Set();

async function loadFavIds() {
  favIds = new Set();
  if (!myRoom) return;
  const room = myRoom;
  const { ok, data } = await api("/api/fav-message-ids?room=" + encodeURIComponent(room), null, "GET");
  if (ok && Array.isArray(data) && room === myRoom) favIds = new Set(data.map(Number));
}
function isFavMsg(id) { return favIds.has(Number(id)); }

async function toggleFavMsg(id) {
  id = Number(id);
  const on = !favIds.has(id);
  const { ok } = await api("/api/fav-message", { id, room: myRoom, on });
  if (!ok) return notify(t("err_generic"));
  if (on) favIds.add(id); else favIds.delete(id);
  notify(t(on ? "fav_added" : "fav_removed"));
  if (!$("chatFavs").classList.contains("hidden")) loadChatFavs();
}

function toggleChatFavs() {
  const box = $("chatFavs"); if (!box) return;
  const opening = box.classList.contains("hidden");
  $("chatSearch") && $("chatSearch").classList.add("hidden");
  box.classList.toggle("hidden", !opening);
  if (opening) loadChatFavs();
}
$("chatFavsClose") && ($("chatFavsClose").onclick = () => $("chatFavs").classList.add("hidden"));

async function loadChatFavs() {
  const box = $("chatFavsResults"); if (!box) return;
  box.innerHTML = `<div class="cs-empty">${t("loading")}</div>`;
  const room = myRoom;
  const { ok, data } = await api("/api/fav-messages?room=" + encodeURIComponent(room), null, "GET");
  if (room !== myRoom) return;   // chat switched while the request was in flight
  box.innerHTML = "";
  if (!ok || !data.length) { box.innerHTML = `<div class="cs-empty">${t("favs_empty")}</div>`; return; }
  for (const m of data) {
    const row = document.createElement("div");
    row.className = "cs-row cf-row";
    const body = m.type === "text" ? (m.text || "") : preview(m);
    row.innerHTML = `<button type="button" class="cf-jump">
        <span class="cs-who">${escapeHtml(m.name || "")}</span>
        <span class="cs-txt">${escapeHtml(body)}</span>
        <span class="cs-date">${fmtTime(m.ts)}</span>
      </button><button type="button" class="cf-del" title="${escapeHtml(t("fav_remove"))}">✕</button>`;
    row.querySelector(".cf-jump").onclick = () => { $("chatFavs").classList.add("hidden"); jumpToMessage(m.id); };
    row.querySelector(".cf-del").onclick = async () => { await toggleFavMsg(m.id); };
    box.appendChild(row);
  }
}

// ---- Jump to date ----
$("jumpClose") && ($("jumpClose").onclick = () => $("jumpModal").classList.add("hidden"));
$("jumpCancel") && ($("jumpCancel").onclick = () => $("jumpModal").classList.add("hidden"));
$("jumpGo") && ($("jumpGo").onclick = async () => {
  const v = $("jumpDate").value; if (!v || !myRoom) return;
  $("jumpModal").classList.add("hidden");
  // Local midnight of the picked day — the server compares against message ts directly.
  const ts = new Date(v + "T00:00:00").getTime();
  const { ok, data } = await api("/api/jump?room=" + encodeURIComponent(myRoom) + "&ts=" + ts, null, "GET");
  if (ok && data.id) jumpToMessage(data.id);
  else notify(t("no_results"));
});

// ---- Drafts (local only — an unsent line shouldn't need a round trip) ----
const DRAFTS_KEY = "dialog_drafts";
function loadDrafts() { try { return JSON.parse(localStorage.getItem(DRAFTS_KEY) || "{}"); } catch { return {}; } }
function saveDraft(text) {
  if (!myRoom) return;
  const all = loadDrafts();
  if (text && text.trim()) all[myRoom] = text; else delete all[myRoom];
  try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(all)); } catch {}
}
function restoreDraft() {
  const inp = $("msgInput"); if (!inp || !myRoom) return;
  const d = loadDrafts()[myRoom] || "";
  inp.value = d;
  if (d) { inp.style.height = "auto"; inp.style.height = Math.min(inp.scrollHeight, 160) + "px"; }
  updateSendMode();
}

function renderReactions(wrap, reactions) {
  const bar = wrap.querySelector(".reactions"); if (!bar) return; bar.innerHTML = "";
  for (const [emoji, logins] of Object.entries(reactions || {})) {
    if (!logins || !logins.length) continue;
    const mineR = profile && logins.includes(profile.login);
    const chip = document.createElement("button"); chip.className = "reaction" + (mineR ? " mine" : "");
    chip.innerHTML = `<span>${emoji}</span><span class="r-count">${logins.length}</span>`;
    chip.onclick = () => socket.emit("msg-react", { id: Number(wrap.dataset.id), emoji });
    bar.appendChild(chip);
  }
}
const REACT_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🔥", "❤️‍🔥", "🎉", "👎"];
// The first slots are your own most-used reactions; the defaults fill in behind them.
let reactFreq = {}; try { reactFreq = JSON.parse(localStorage.getItem("dialog_react_freq") || "{}") || {}; } catch {}
function reactList() {
  const top = Object.entries(reactFreq).sort((a, b) => b[1] - a[1]).map(([e]) => e).slice(0, 3);
  return [...top, ...REACT_EMOJIS.filter((e) => !top.includes(e))].slice(0, 8);
}
function pickReaction(em) {
  reactFreq[em] = (reactFreq[em] || 0) + 1; try { localStorage.setItem("dialog_react_freq", JSON.stringify(reactFreq)); } catch {}
  socket.emit("msg-react", { id: reactPicker._id, emoji: em }); reactPicker.classList.add("hidden");
}
let reactPicker;
function renderReactPicker(full) {
  reactPicker.innerHTML = ""; reactPicker.classList.toggle("full", !!full);
  if (full) {
    const grid = document.createElement("div"); grid.className = "rp-all";
    for (const cat of Object.keys(window.EMOJI)) window.EMOJI[cat].forEach((em) => { const b = document.createElement("button"); b.textContent = em; b.onclick = () => pickReaction(em); grid.appendChild(b); });
    reactPicker.appendChild(grid); return;
  }
  reactList().forEach((em) => { const b = document.createElement("button"); b.textContent = em; b.onclick = () => pickReaction(em); reactPicker.appendChild(b); });
  const more = document.createElement("button"); more.className = "rp-more"; more.title = t("react_more"); more.innerHTML = window.ICON.plus || "+";
  more.onclick = (e) => { e.stopPropagation(); renderReactPicker(true); positionReactPicker(); }; reactPicker.appendChild(more);
}
function positionReactPicker() {
  const r = reactPicker._btn.getBoundingClientRect();
  reactPicker.style.left = zpos(Math.max(8, Math.min(r.left, innerWidth - zw(reactPicker) - 8))) + "px";
  reactPicker.style.top = zpos(Math.max(8, r.top - zh(reactPicker) - 6)) + "px";
}
function openReactPicker(btn, id) {
  if (!reactPicker) { reactPicker = document.createElement("div"); reactPicker.className = "react-picker hidden"; document.body.appendChild(reactPicker); }
  reactPicker._id = id; reactPicker._btn = btn; renderReactPicker(false); reactPicker.classList.remove("hidden"); positionReactPicker(); return;
}
document.addEventListener("click", (e) => { if (reactPicker && !reactPicker.contains(e.target) && !e.target.closest(".ma-react")) reactPicker.classList.add("hidden"); });
function startEdit(wrap) {
  const bubble = wrap.querySelector(".bubble"); if (!bubble || wrap.querySelector(".edit-box")) return;
  const old = bubble.textContent;
  const box = document.createElement("div"); box.className = "edit-box";
  const ta = document.createElement("textarea"); ta.value = old; ta.rows = 1;
  const hint = document.createElement("div"); hint.className = "edit-hint"; hint.textContent = t("edit_hint");
  box.append(ta, hint); bubble.style.display = "none"; bubble.after(box);
  ta.focus(); ta.setSelectionRange(old.length, old.length); ta.style.height = ta.scrollHeight + "px";
  ta.oninput = () => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; };
  const finish = (save) => { const v = ta.value.trim(); box.remove(); bubble.style.display = ""; if (save && v && v !== old) socket.emit("msg-edit", { id: Number(wrap.dataset.id), text: v }); };
  ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(true); } else if (e.key === "Escape") { e.preventDefault(); finish(false); } };
  ta.onblur = () => finish(true);
}
messagesEl.addEventListener("click", (e) => {
  if (selectMode) {
    const w = e.target.closest(".msg");
    if (w && w.dataset.id) { e.preventDefault(); e.stopPropagation(); toggleSelect(w); return; }
  }
  const qb = e.target.closest(".quote"); if (qb) { e.stopPropagation(); jumpToMessage(Number(qb.dataset.jump)); return; }
  const yb = e.target.closest(".ma-reply"); if (yb) { e.stopPropagation(); startReply(yb.closest(".msg")); return; }
  const rb = e.target.closest(".ma-react"); if (rb) { e.stopPropagation(); openReactPicker(rb, Number(rb.closest(".msg").dataset.id)); return; }
  const eb = e.target.closest(".ma-edit"); if (eb) { startEdit(eb.closest(".msg")); return; }
  const db = e.target.closest(".ma-del"); if (db) { const w = db.closest(".msg"); if (confirm(t("confirm_delete"))) socket.emit("msg-delete", { id: Number(w.dataset.id) }); return; }
  const bl = e.target.closest(".msg.blocked:not(.revealed)"); if (bl) { bl.classList.add("revealed"); return; }
  const sp = e.target.closest(".spoiler:not(.revealed)"); if (sp) { sp.classList.add("revealed"); return; }
  // Inline callback button (bot/webhook) — hand the data to the server; the bot answers back.
  const kb = e.target.closest(".kb-btn[data-cb]");
  if (kb) {
    if (kb.disabled) return;
    const mid = Number(kb.closest(".msg-kb")?.dataset.mid) || Number(kb.closest(".msg")?.dataset.id) || 0;
    if (!mid) return;
    kb.classList.add("kb-loading"); kb.disabled = true;
    socket.emit("callback-query", { id: mid, data: kb.dataset.cb || "" });
    clearTimeout(kb._cbt); kb._cbt = setTimeout(() => { kb.classList.remove("kb-loading"); kb.disabled = false; }, 6000); // fail-safe re-enable
    return;
  }
  // Media overlay buttons (download / fullscreen) — check before the plain image click.
  const dlb = e.target.closest(".media-dl");
  if (dlb) { const mediaEl = dlb.closest(".bubble.media")?.querySelector("img,video"); if (mediaEl) downloadMedia(mediaEl.dataset.full || mediaEl.currentSrc || mediaEl.src, dlb.dataset.name || "file"); return; }
  const exp = e.target.closest(".media-expand");
  if (exp) { const v = exp.closest(".bubble.media")?.querySelector("video"); if (v) openLightbox(v.currentSrc || v.src, exp.dataset.name || "video.mp4", true); return; }
  const img = e.target.closest(".bubble.media img"); if (img) { openLightbox(img.dataset.full || img.src, "image.png", false); return; }
});
function downloadMedia(src, name) {
  const a = document.createElement("a"); a.href = src; a.download = name || "file";
  document.body.appendChild(a); a.click(); a.remove();
}
// ---------- Message right-click menu ----------
let msgMenu;
function openMsgMenu(e, wrap) {
  e.preventDefault();
  const id = Number(wrap.dataset.id);
  const mine = wrap.classList.contains("me");
  const bubble = wrap.querySelector(".bubble");
  const sel = window.getSelection();
  const hasSel = sel && sel.rangeCount && sel.toString().trim() && wrap.contains(sel.anchorNode);
  if (!msgMenu) {
    msgMenu = document.createElement("div"); msgMenu.className = "chat-menu msg-menu hidden";
    document.body.appendChild(msgMenu);
  }
  msgMenu.innerHTML = "";
  const item = (label, icon, fn, danger) => {
    const b = document.createElement("button");
    if (danger) b.className = "danger";
    b.innerHTML = (window.ICON[icon] || "") + "<span>" + label + "</span>";
    b.onclick = () => { msgMenu.classList.add("hidden"); fn(); };
    msgMenu.appendChild(b);
  };
  item(t("react"), "smile", () => { const rb = wrap.querySelector(".ma-react"); if (rb) openReactPicker(rb, id); else { const fake = document.createElement("div"); fake.style.position = "fixed"; fake.style.left = zpos(e.clientX) + "px"; fake.style.top = zpos(e.clientY) + "px"; document.body.appendChild(fake); openReactPicker(fake, id); document.body.removeChild(fake); } });
  item(t("reply"), "reply", () => startReply(wrap));
  item(t("forward"), "forward", () => openForward([id]));
  if (canPinHere()) item(pinnedId === id ? t("unpin_message") : t("pin_message"), "pin", () => pinMessageId(pinnedId === id ? null : id));
  item(t("select"), "check", () => { enterSelectMode(); toggleSelect(wrap); });
  // Star any message — yours or theirs. Private: the sender is never told.
  item(t(isFavMsg(id) ? "fav_remove" : "fav_add"), "bookmark", () => toggleFavMsg(id));
  // Stickers additionally offer the picker's own favourites, which is a different list.
  const stk = wrap.querySelector(".bubble.sticker img");
  if (stk) {
    const media = stk.getAttribute("src") || "";
    item(t(isFavSticker(media) ? "stk_fav_del" : "stk_fav_add"), "bookmark", () => toggleFavSticker(media, stk.getAttribute("alt")));
  }
  if (bubble && bubble.textContent) item(t("copy_message"), "copy", () => copyToClipboard(bubble.textContent.trim()));
  if (hasSel) item(t("copy_selected"), "copy", () => { try { document.execCommand("copy"); } catch { copyToClipboard(sel.toString()); } });
  if (mine) { item(t("edit"), "edit", () => startEdit(wrap)); item(t("delete_msg"), "trash", () => { if (confirm(t("confirm_delete"))) socket.emit("msg-delete", { id }); }, true); }
  if (!mine && id) item(t("delete_for_me"), "trash", () => hideMsgForMe(id));
  // Report someone else's message (a message must be linked to a report).
  if (!mine && wrap.dataset.from) {
    item(t("report_message"), "flag", () => openReportModal({ target: wrap.dataset.from, targetName: wrap.dataset.fromname || wrap.dataset.from, messageId: id, room: myRoom || activeKey, preview: (bubble && bubble.textContent ? bubble.textContent.trim() : "") }), true);
  }
  msgMenu.classList.remove("hidden");
  msgMenu._openedAt = Date.now();
  const mw = zw(msgMenu) || 200, mh = zh(msgMenu) || 180;
  msgMenu.style.left = zpos(Math.max(8, Math.min(e.clientX, innerWidth - mw - 8))) + "px";
  msgMenu.style.top = zpos(Math.max(8, Math.min(e.clientY, innerHeight - mh - 8))) + "px";
}
messagesEl.addEventListener("contextmenu", (e) => {
  const wrap = e.target.closest(".msg");
  if (!wrap) return;
  openMsgMenu(e, wrap);
});

// ---------- Reports ----------
// Dialog Community Guidelines — the report reasons. Codes match the server whitelist.
const DCG = [
  ["harassment", "dcg_harassment", "dcg_harassment_d"],
  ["hate", "dcg_hate", "dcg_hate_d"],
  ["threats", "dcg_threats", "dcg_threats_d"],
  ["nsfw", "dcg_nsfw", "dcg_nsfw_d"],
  ["spam", "dcg_spam", "dcg_spam_d"],
  ["doxxing", "dcg_doxxing", "dcg_doxxing_d"],
  ["illegal", "dcg_illegal", "dcg_illegal_d"],
  ["impersonation", "dcg_impersonation", "dcg_impersonation_d"],
  ["selfharm", "dcg_selfharm", "dcg_selfharm_d"],
  ["other", "dcg_other", "dcg_other_d"],
];
// Find the most recent visible message from `login` in the open chat (to auto-link
// when reporting from a profile / member list).
function latestMessageFrom(login) {
  if (!messagesEl) return null;
  const els = messagesEl.querySelectorAll('.msg[data-from]');
  for (let i = els.length - 1; i >= 0; i--) {
    if (els[i].dataset.from === login) {
      const b = els[i].querySelector(".bubble");
      return { id: Number(els[i].dataset.id) || null, preview: b ? b.textContent.trim() : "" };
    }
  }
  return null;
}
let _report = null;
function openReportModal({ target, targetName, messageId, room, preview }) {
  // If opened without a message (profile/member list), try to attach their latest one.
  if (!messageId) { const found = latestMessageFrom(target); if (found && found.id) { messageId = found.id; preview = found.preview; } }
  _report = { target, messageId: messageId || null, room: room || myRoom || activeKey || "", preview: preview || "" };
  $("reportTarget").textContent = "@" + target;
  const sel = $("reportReason");
  sel.innerHTML = DCG.map(([code, tk]) => `<option value="${code}">${escapeHtml(t(tk))}</option>`).join("");
  const desc = $("reportRuleDesc");
  const showDesc = () => { const found = DCG.find((d) => d[0] === sel.value); desc.textContent = found ? t(found[2]) : ""; };
  sel.onchange = showDesc; showDesc();
  $("reportLinked").innerHTML = messageId
    ? `<span class="rl-tag">${t("report_linked_msg")}</span><span class="rl-body">${escapeHtml((preview || t("pv_media")).slice(0, 160))}</span>`
    : `<span class="rl-tag">${t("report_linked_msg")}</span><span class="rl-body rl-none">${t("report_no_msg")}</span>`;
  $("reportDesc").value = "";
  $("reportMsg").className = "form-error"; $("reportMsg").textContent = "";
  $("reportModal").classList.remove("hidden");
}
$("reportCancel") && ($("reportCancel").onclick = () => $("reportModal").classList.add("hidden"));
$("reportSend") && ($("reportSend").onclick = async () => {
  if (!_report) return;
  const reason = $("reportReason").value;
  const description = $("reportDesc").value.trim();
  const msg = $("reportMsg"); msg.className = "form-error";
  const { ok, data } = await api("/api/report", { target: _report.target, room: _report.room, messageId: _report.messageId, msgPreview: _report.preview, reason, description });
  if (!ok) { msg.textContent = (data && data.error) === "no_message" ? t("report_need_msg") : ((data && data.error) || t("err_generic")); return; }
  msg.className = "form-error ok"; msg.textContent = t("report_sent");
  setTimeout(() => $("reportModal").classList.add("hidden"), 1200);
});
socket.on("msg-deleted", ({ id }) => { const el = messagesEl.querySelector(`.msg[data-id="${id}"]`); if (el) el.remove(); });
socket.on("msg-edited", ({ id, text }) => { const el = messagesEl.querySelector(`.msg[data-id="${id}"]`); if (!el) return; const b = el.querySelector(".bubble"); if (b) b.innerHTML = formatMessage(text); const tag = el.querySelector(".edited-tag"); if (tag && !tag.textContent) tag.textContent = " · " + t("edited"); });
socket.on("msg-reaction", ({ id, reactions }) => { const el = messagesEl.querySelector(`.msg[data-id="${id}"]`); if (el) renderReactions(el, reactions); });
// A bot replaced a message's inline keyboard (editMessageReplyMarkup / editMessageText).
socket.on("msg-markup", ({ id, buttons }) => {
  const el = messagesEl.querySelector(`.msg[data-id="${id}"]`); if (!el) return;
  const old = el.querySelector(".msg-kb"); if (old) old.remove();
  if (buttons && buttons.length) {
    const tmp = document.createElement("div"); tmp.innerHTML = renderKeyboard(buttons, id);
    const kb = tmp.firstElementChild; if (!kb) return;
    const time = el.querySelector(".time");
    if (time) time.insertAdjacentElement("beforebegin", kb); else el.appendChild(kb);
  }
});
// The bot answered our callback-button press: stop the spinner + show its reply (toast/alert).
socket.on("cb-answer", ({ text, alert: asAlert }) => {
  messagesEl.querySelectorAll(".kb-btn.kb-loading").forEach((b) => { b.classList.remove("kb-loading"); b.disabled = false; clearTimeout(b._cbt); });
  const msg = String(text || "").trim(); if (!msg) return;
  if (asAlert) { try { window.alert(msg); } catch {} } else notify(msg);
});

let localIdCounter = 0;
// Снимок курсоров доставки/просмотра по логинам (заполняется сервером и обновляется live).
const watermarks = new Map(); // login -> { delivered, seen }
// watermarkSnapshotApplied сбрасывается на openChat: первый снимок для активной комнаты
// всегда пересчитывает статусы; повторные event'ы без продвижения курсоров — нет.
let watermarkSnapshotApplied = false;
function applyWatermarkUpdates(updates) {
  if (!updates) return;
  let advanced = !watermarkSnapshotApplied;
  for (const u of updates) {
    const cur = watermarks.get(u.login) || { delivered: 0, seen: 0 };
    const nd = Math.max(Number(cur.delivered) || 0, Number(u.delivered) || 0);
    const ns = Math.max(Number(cur.seen) || 0, Number(u.seen) || 0);
    if (nd > cur.delivered || ns > cur.seen) advanced = true;
    cur.delivered = nd; cur.seen = ns;
    watermarks.set(u.login, cur);
  }
  watermarkSnapshotApplied = true;
  // Тяжёлая операция только если хотя бы один курсор реально сдвинулся вперёд.
  if (advanced) refreshOutgoingStatuses();
}
// Анти-спам на клиенте (зеркалит серверные лимиты — мгновенная реакция без round-trip;
// авторитетная проверка всё равно на сервере). Флуд: SPAM.max за SPAM.windowMs. Дубли:
// одинаковый текст подряд ≥ SPAM.dupMax за SPAM.dupWindowMs.
const SPAM = { windowMs: 5000, max: 8, dupWindowMs: 12000, dupMax: 4 };
let _spamTimes = [], _spamLast = "", _spamLastTs = 0, _spamDup = 1;
function spamBlock(text, isMedia) {
  const now = Date.now();
  _spamTimes = _spamTimes.filter((ts) => now - ts < SPAM.windowMs);
  if (_spamTimes.length >= SPAM.max) return "flood";
  const t = isMedia ? "" : (text || "").trim();
  if (t && t === _spamLast && now - _spamLastTs < SPAM.dupWindowMs && _spamDup + 1 >= SPAM.dupMax) return "duplicate";
  _spamTimes.push(now);
  if (t) { _spamDup = (t === _spamLast && now - _spamLastTs < SPAM.dupWindowMs) ? _spamDup + 1 : 1; _spamLast = t; _spamLastTs = now; }
  return null;
}
function spamNotify(reason) { notify(t(reason === "duplicate" ? "spam_duplicate" : "spam_flood")); }
function sendText() {
  const input = $("msgInput"); const text = emojiLib ? emojiLib.swap(input.value.trim()) : input.value.trim();
  if (pendingSend.length) { sendPending(); return; }   // queued media → send it (text becomes the caption)
  if (!text || !myRoom) return;
  const blocked = spamBlock(text, false);
  if (blocked) { spamNotify(blocked); return; } // не рендерим и не шлём — текст остаётся в поле
  const localId = ++localIdCounter;
  const rt = replyTarget;
  // Оптимистичный локальный рендер — мгновенная обратная связь, не ждём round-trip.
  const m = {
    localId, id: null, fromLogin: profile.login, name: myName, ts: Date.now(),
    type: "text", text, media: null, mediaName: "",
    room: myRoom, _optimistic: true,
    replyTo: rt ? rt.id : null, replyName: rt ? rt.name : null, replyText: rt ? rt.text : null,
  };
  const finishSend = () => { clearReply(); input.value = ""; input.style.height = "auto"; socket.emit("typing", false); updateSendMode(); closeMention(); saveDraft(""); };
  if (!isSecret(myRoom) && isMediaLink(text)) { sendMediaLink(text); finishSend(); return; }
  if (isSecret(myRoom)) {
    // Secret DM: encrypt BEFORE anything leaves the device, and FAIL CLOSED — if
    // encryption can't complete, nothing is sent and the text stays in the box.
    // The optimistic bubble is only shown once the envelope is built.
    (async () => {
      try {
        const { devices } = await e2eRecipients(dmPeer(myRoom));
        if (!devices.length) throw new Error("no devices");
        const env = await E2E.encrypt(text, devices);
        renderMessage(m, true, false);   // our own plaintext bubble (we can read it)
        socket.emit("message", { type: "e2e", text: env, localId, replyTo: rt ? rt.id : null });
        finishSend();
      } catch { notify(t("e2e_send_fail")); }   // input keeps the text for a retry
    })();
    return;
  }
  renderMessage(m, true, false);
  socket.emit("message", { type: "text", text, localId, replyTo: rt ? rt.id : null });
  finishSend();
}
// sendBtn click is wired in wireComposerSend() below (text send + voice record).
// ---------- @mention autocomplete (Discord-style) ----------
let mentionState = null;   // { start, items, sel } while the menu is open
function mentionCandidates(query) {
  const q = query.toLowerCase();
  let people = [];
  const cc = chats.get(activeKey);
  if (curKind === "group") people = (groupMembers || []).filter((m) => m.login !== (profile && profile.login));
  else if (curKind === "dm" && cc && cc.login) people = [{ login: cc.login, name: cc.name }];
  const list = [];
  // Group mentions the server can resolve — who's online, playing, or in a call right now.
  const groups = [
    ["all", t("mention_all")], ["online", t("mention_online")], ["ingame", t("mention_ingame")],
    ["incall", t("mention_incall")], ["offline", t("mention_offline")],
  ];
  for (const [key, label] of groups) {
    if (!q || key.startsWith(q) || label.toLowerCase().startsWith(q)) list.push({ login: key, name: label, all: true });
  }
  for (const m of people) if (!q || m.login.toLowerCase().includes(q) || (m.name || "").toLowerCase().includes(q)) list.push(m);
  return list.slice(0, 8);
}
function mentionElm() { let el = document.getElementById("mentionMenu"); if (!el) { el = document.createElement("div"); el.id = "mentionMenu"; el.className = "mention-menu hidden"; document.body.appendChild(el); } return el; }
// ":fire:" and ":fi" → emoji (public/js/emoji-find.js, shared with the new design; loaded at the first colon or when the picker opens).
let emojiLib = null; const loadEmojiLib = async () => { if (!emojiLib) { const m = await import("/js/emoji-find.js"); await m.load(lang === "ru" ? "ru" : "en"); emojiLib = m; } return emojiLib; };
function emojiNames(input) {
  const pos = input.selectionStart, head = input.value.slice(0, pos); if (!head.includes(":")) return false; if (!emojiLib) { loadEmojiLib().catch(() => {}); return false; }
  const whole = /(?:^|[^\w`]):([a-z0-9_+-]{2,40}):$/i.exec(head), e = whole && emojiLib.byName(whole[1]);
  if (e) { const at = pos - whole[1].length - 2; input.value = head.slice(0, at) + e + input.value.slice(pos); input.setSelectionRange(at + e.length, at + e.length); return false; }
  const m = /(?:^|[^\p{L}\d:`])(:[\p{L}\d_+-]{2,30})$/u.exec(head), items = m ? emojiLib.find(m[1].slice(1), 8).map((x) => ({ emoji: x.e, name: `:${x.codes[0]}:` })) : [];
  if (!items.length) return false; mentionState = { start: pos - m[1].length, items, sel: 0 }; renderMentionMenu(); return true;
}
function closeMention() { mentionState = null; const el = document.getElementById("mentionMenu"); if (el) el.classList.add("hidden"); }
function updateMentionMenu() {
  const input = $("msgInput"); if (!input || !myRoom) return closeMention(); if (emojiNames(input)) return;
  const pos = input.selectionStart;
  const m = input.value.slice(0, pos).match(/(?:^|\s)@([\w.Ѐ-ӿ-]*)$/);   // an @token ending at the caret
  if (!m) return closeMention();
  const items = mentionCandidates(m[1]);
  if (!items.length) return closeMention();
  mentionState = { start: pos - m[1].length - 1, items, sel: mentionState ? Math.min(mentionState.sel, items.length - 1) : 0 };
  renderMentionMenu();
}
function renderMentionMenu() {
  if (!mentionState) return;
  const el = mentionElm();
  el.innerHTML = mentionState.items.map((it, i) =>
    `<button type="button" class="mm-item${i === mentionState.sel ? " sel" : ""}" data-i="${i}">` +
    (it.emoji ? `<span class="mm-ava mm-emo">${it.emoji}</span>` : it.all ? `<span class="mm-ava mm-all">@</span>` : `<span class="avatar mm-ava"><img src="${avaUrl(it.login)}" data-fallback="remove">${initials(it.name || it.login)}</span>`) +
    `<span class="mm-name">${escapeHtml(it.name || it.login)}</span>` +
    (it.emoji ? "" : it.all ? `<span class="mm-login">${escapeHtml(t("mention_all_hint"))}</span>` : `<span class="mm-login">@${escapeHtml(it.login)}</span>`) +
    `</button>`).join("");
  el.classList.remove("hidden");
  const r = $("msgInput").getBoundingClientRect();
  el.style.left = zpos(Math.round(r.left)) + "px";
  el.style.width = Math.min(340, Math.round(r.width)) + "px";
  el.style.top = zpos(Math.round(r.top - zh(el) - 8)) + "px";
  el.querySelectorAll(".mm-item").forEach((b) => { b.onmousedown = (ev) => { ev.preventDefault(); acceptMention(Number(b.dataset.i)); }; });
}
function acceptMention(i) {
  if (!mentionState) return;
  const it = mentionState.items[i]; if (!it) return;
  const input = $("msgInput"); const pos = input.selectionStart;
  const ins = (it.emoji || "@" + it.login) + " ";
  input.value = input.value.slice(0, mentionState.start) + ins + input.value.slice(pos);
  const caret = mentionState.start + ins.length;
  closeMention();
  input.focus(); input.setSelectionRange(caret, caret);
  input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 120) + "px";
  updateSendMode();
}
function mentionKeydown(e) {
  if (!mentionState) return false;
  const n = mentionState.items.length;
  if (e.key === "ArrowDown") { mentionState.sel = (mentionState.sel + 1) % n; renderMentionMenu(); e.preventDefault(); return true; }
  if (e.key === "ArrowUp") { mentionState.sel = (mentionState.sel - 1 + n) % n; renderMentionMenu(); e.preventDefault(); return true; }
  if (e.key === "Enter" || e.key === "Tab") { acceptMention(mentionState.sel); e.preventDefault(); return true; }
  if (e.key === "Escape") { closeMention(); e.preventDefault(); return true; }
  return false;
}
$("msgInput").addEventListener("keydown", (e) => { if (mentionKeydown(e)) return; if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendText(); } });
$("msgInput").addEventListener("blur", () => setTimeout(closeMention, 150));   // delay so a click on an item still lands
let typingTimer;
$("msgInput").addEventListener("input", (e) => { e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px"; updateSendMode(); updateMentionMenu(); saveDraft(e.target.value); socket.emit("typing", true); clearTimeout(typingTimer); typingTimer = setTimeout(() => socket.emit("typing", false), 1500); });
// ---------- Input right-click menu ----------
let inputMenu;
$("msgInput").addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const input = $("msgInput");
  const hasSel = input.selectionStart !== input.selectionEnd;
  if (!inputMenu) {
    inputMenu = document.createElement("div"); inputMenu.className = "chat-menu input-menu hidden";
    document.body.appendChild(inputMenu);
  }
  inputMenu.innerHTML = "";
  const item = (label, icon, fn) => {
    const b = document.createElement("button");
    b.innerHTML = (window.ICON[icon] || "") + "<span>" + label + "</span>";
    b.onclick = () => { inputMenu.classList.add("hidden"); fn(); };
    inputMenu.appendChild(b);
  };
  if (hasSel) item(t("copy_selected"), "copy", () => { try { document.execCommand("copy"); } catch { copyToClipboard(input.value.substring(input.selectionStart, input.selectionEnd)); } });
  if (navigator.clipboard?.readText) item(t("paste"), "clipboard", () => { navigator.clipboard.readText().then(text => { input.focus(); document.execCommand("insertText", false, text); }).catch(() => {}); });
  if (hasSel) item(t("cut"), "cut", () => { try { document.execCommand("cut"); } catch { input.focus(); document.execCommand("delete"); } });
  item(t("t_send"), "send", () => sendText());
  inputMenu.classList.remove("hidden");
  inputMenu._openedAt = Date.now();
  const mw = zw(inputMenu) || 180, mh = zh(inputMenu) || 140;
  inputMenu.style.left = zpos(Math.max(8, Math.min(e.clientX, innerWidth - mw - 8))) + "px";
  inputMenu.style.top = zpos(Math.max(8, Math.min(e.clientY, innerHeight - mh - 8))) + "px";
});
// ---- Live activity in the header: typing (bouncing dots), recording a voice note (waves),
// sending a file (a page dropping into a folder, on loop). Keyed by socket id; each entry
// expires on its own after a few seconds of silence, so a lost "stopped" can't leave it stuck.
const typingUsers = new Map();   // id → { name, kind, until }
const ACT_TTL = { text: 6000, voice: 8000, file: 20000 };
let typingSweep = 0;
socket.on("typing", ({ id, name, isTyping, kind }) => {
  const k = id || name;
  if (isTyping) typingUsers.set(k, { name, kind: kind || "text", until: Date.now() + (ACT_TTL[kind] || 6000) });
  else typingUsers.delete(k);
  renderTyping();
});
function clearTyping() { typingUsers.clear(); renderTyping(); }
function renderTyping() {
  const el = $("typingIndicator"); if (!el) return;
  const now = Date.now();
  for (const [k, v] of typingUsers) if (v.until < now) typingUsers.delete(k);
  const list = [...typingUsers.values()];
  clearTimeout(typingSweep);
  if (list.length) typingSweep = setTimeout(renderTyping, 1000);
  el.closest(".ch-info")?.classList.toggle("is-typing", list.length > 0);
  if (!list.length) { el.innerHTML = ""; el.removeAttribute("data-kind"); return; }
  // One kind wins the animation: voice > file > text.
  const kind = list.some((x) => x.kind === "voice") ? "voice" : list.some((x) => x.kind === "file") ? "file" : "text";
  const who = list.filter((x) => x.kind === kind).map((x) => x.name);
  const key = (kind === "voice" ? "act_voice" : kind === "file" ? "act_file" : "typing") + (who.length === 1 ? "_one" : "_many");
  const anim = kind === "voice" ? `<span class="act-waves"><i></i><i></i><i></i><i></i><i></i></span>`
    : kind === "file" ? `<span class="act-file"><svg viewBox="0 0 24 20" aria-hidden="true"><path class="af-back" d="M2 4.5A1.5 1.5 0 0 1 3.5 3h5l2 2.2h10A1.5 1.5 0 0 1 22 6.7v10.8a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 17.5z"/><g class="af-doc"><rect x="8" y="1" width="8" height="10" rx="1.2"/><path d="M10 4.5h4M10 7h3"/></g><path class="af-front" d="M2 9.2h20v8.3a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 17.5z"/></svg></span>`
    : `<span class="act-dots"><i></i><i></i><i></i></span>`;
  el.dataset.kind = kind;
  el.innerHTML = anim + `<span class="act-txt">${escapeHtml(who.length === 1 ? t(key, { name: who[0] }) : t(key, { names: who.join(", ") }))}</span>`;
}
// What I'm doing right now, sent to the room. Voice/file keep re-announcing while they last.
let myAct = "", myActKeep = 0;
function setMyActivity(kind) {
  if (kind === myAct) return;
  myAct = kind; clearInterval(myActKeep);
  socket.emit("typing", kind || false);
  if (kind === "voice" || kind === "file") myActKeep = setInterval(() => socket.emit("typing", kind), 3000);
}

// ---------- Медиа / файлы / прогресс ----------
const MAX_FILE_SIZE_MB = 75;
const MAX_FILE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
// Photos are shrunk before they are sent, so one over the limit is fine as long as the result fits.
const overLimit = (f) => f.size > (COMPRESSIBLE.test(f.type || "") ? 300 * 1024 * 1024 : MAX_FILE_BYTES);
let uploadingCount = 0;

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return t("file_size_b", { n: bytes });
  if (bytes < 1024 * 1024) return t("file_size_kb", { n: (bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0) });
  if (bytes < 1024 * 1024 * 1024) return t("file_size_mb", { n: (bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 2 : 1) });
  return t("file_size_gb", { n: (bytes / (1024 * 1024 * 1024)).toFixed(2) });
}

function mediaBytesFromDataUrl(url) {
  if (!url || typeof url !== "string") return 0;
  // Offloaded attachments are /uploads/<hash> URLs — their size rides along as m.mediaSize,
  // and measuring the URL string would print a nonsense "0.1 KB".
  if (!url.startsWith("data:")) return 0;
  const i = url.indexOf(",");
  const b64 = i >= 0 ? url.slice(i + 1) : url;
  return Math.floor(b64.length * 3 / 4);
}

function pickMediaType(file) {
  if (!file) return "file";
  if (file.type) {
    if (file.type === "image/gif") return "gif";
    if (file.type.startsWith("image/")) return "image";
    if (file.type.startsWith("video/")) return "video";
    if (file.type.startsWith("audio/")) return "audio";
  }
  return "file";
}

function showProgress(file, pct) {
  const bar = $("uploadProgress"); if (!bar) return;
  bar.classList.remove("hidden");
  const fill = $("upFill"); if (fill) fill.style.width = Math.min(100, pct) + "%";
  const txt = $("upText");
  if (txt) {
    const total = formatFileSize(file.size);
    const done = formatFileSize(file.size * pct / 100);
    txt.textContent = Math.round(pct) + "%";
  }
}
function hideProgress() {
  const bar = $("uploadProgress"); if (bar) bar.classList.add("hidden");
  const fill = $("upFill"); if (fill) fill.style.width = "0%";
  const txt = $("upText"); if (txt) txt.textContent = "0%";
}
$("upCancel")?.addEventListener?.("click", () => {
  // Allow user to dismiss progress bar (file still uploads in background)
  uploadingCount = Math.max(0, uploadingCount - 1);
  if (uploadingCount <= 0) hideProgress();
});

// Re-encode a still image as WebP, longest side capped at maxDim. Phone photos are 3–10× smaller
// this way (and lose their EXIF — GPS location included). GIF/SVG pass through untouched (they'd
// lose animation / vectors), as does anything WebP wouldn't actually shrink.
const COMPRESSIBLE = /^image\/(jpeg|png|webp|bmp|avif|heic|heif)$/i;
async function compressImage(file, maxDim = 2560, quality = 0.82) {
  if (!file || !COMPRESSIBLE.test(file.type || "")) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    cv.getContext("2d").drawImage(bmp, 0, 0, w, h); bmp.close && bmp.close();
    const blob = await new Promise((res) => cv.toBlob(res, "image/webp", quality));
    if (!blob || blob.type !== "image/webp" || blob.size >= file.size) return file;
    const name = (file.name || "image").replace(/\.[^.]+$/, "") + ".webp";
    return new File([blob], name, { type: "image/webp", lastModified: file.lastModified });
  } catch { return file; }   // undecodable here (e.g. HEIC on desktop Chrome) → send as-is
}
const readAsDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });

function sendFile(file, caption) {
  if (!file || !file.size || !myRoom) return null;
  const blocked = spamBlock("", true); // файлы — только анти-флуд, без проверки дублей
  if (blocked) { spamNotify(blocked); return "spam"; }
  if (overLimit(file)) {
    notify(t("file_too_big_alert", { mb: MAX_FILE_SIZE_MB }));
    return "too_big";
  }
  const type = pickMediaType(file);
  // Captions only attach to visual media (image/gif/video), Telegram-style; capped at 1024.
  const cap = (type === "image" || type === "gif" || type === "video") ? String(caption || "").trim().slice(0, 1024) : "";
  const localId = ++localIdCounter;
  uploadingCount++; fileSendIds.add(localId); setMyActivity("file");
  (type === "image" ? compressImage(file) : Promise.resolve(file)).then((f) => {
    if (f.size <= MAX_FILE_BYTES) return readFileForSend(f, type, cap, localId);
    fileSent(localId); uploadingCount = Math.max(0, uploadingCount - 1); notify(t("file_too_big_alert", { mb: MAX_FILE_SIZE_MB }));   // couldn't be shrunk
  });
  return null;
}
// "Sending a file…" lasts until the server has the file (its ack), not just until we've read it.
const fileSendIds = new Set();
function fileSent(localId) { if (fileSendIds.delete(localId) && !fileSendIds.size && myAct === "file") setMyActivity(""); }
function readFileForSend(file, type, cap, localId) {
  const reader = new FileReader();
  reader.onprogress = (e) => {
    if (e.lengthComputable) showProgress(file, (e.loaded / e.total) * 100);
  };
  reader.onload = () => {
    uploadingCount = Math.max(0, uploadingCount - 1);
    if (uploadingCount <= 0) hideProgress();
    const optimistic = {
      localId, id: null, fromLogin: profile.login, name: myName, ts: Date.now(),
      type, media: reader.result, mediaName: file.name, mediaSize: file.size, text: cap,
      room: myRoom, _optimistic: true,
    };
    renderMessage(optimistic, true, false);
    socket.emit("message", { type, media: reader.result, mediaName: file.name, text: cap, localId });
    setTimeout(() => fileSent(localId), 90000);   // fallback if the ack never comes
  };
  reader.onerror = () => {
    fileSent(localId);
    uploadingCount = Math.max(0, uploadingCount - 1);
    if (uploadingCount <= 0) hideProgress();
    notify("File read error");
  };
  reader.readAsDataURL(file);
}
// ---------- Clipboard paste preview ----------
let _clipFile = null;
function showClipPreview(file) {
  const modal = $("clipPreview"); if (!modal) return;
  const img = $("clipImg"); if (img) { img.src = URL.createObjectURL(file); }
  const name = $("clipName"); if (name) name.textContent = file.name || t("file_untitled");
  const type = $("clipType"); if (type) type.textContent = file.type || "—";
  const size = $("clipSize"); if (size) size.textContent = formatFileSize(file.size);
  _clipFile = file;
  modal.classList.remove("hidden");
}
function hideClipPreview() {
  const modal = $("clipPreview"); if (!modal) return;
  modal.classList.add("hidden");
  const img = $("clipImg"); if (img && img.src) { URL.revokeObjectURL(img.src); img.src = ""; }
  _clipFile = null;
}
function mimeToExt(mime) {
  const map = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/bmp": "bmp", "image/svg+xml": "svg" };
  return map[mime] || "bin";
}
$("msgInput").addEventListener("paste", (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      e.preventDefault();
      const file = item.getAsFile();
      if (!file) break;
      if (!file.name) Object.defineProperty(file, "name", { value: "clipboard." + mimeToExt(file.type), writable: true });
      if (overLimit(file)) { notify(t("file_too_big_alert", { mb: MAX_FILE_SIZE_MB })); break; }
      showClipPreview(file);
      return;
    }
  }
});
$("clipSend")?.addEventListener("click", () => {
  if (_clipFile && myRoom) sendFile(_clipFile);
  hideClipPreview();
});
$("clipCancel")?.addEventListener("click", hideClipPreview);
$("clipClose")?.addEventListener("click", hideClipPreview);
$("clipPreview")?.addEventListener("click", (e) => { if (e.target === e.currentTarget) hideClipPreview(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("clipPreview")?.classList.contains("hidden")) hideClipPreview(); });

$("attachBtn").onclick = () => {
  // Без accept="image/*,..." теперь можно прикреплять ВСЁ; click() в chrome срабатывает
  // даже после programmatic reset value="".
  const fi = $("fileInput"); if (!fi) return;
  fi.value = "";
  fi.click();
};
$("fileInput").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []); if (!files.length) return;
  if (!myRoom) return; // без активного чата — молча игнорируем (file picker закрывается)
  queueFiles(files); // preview before sending
  e.target.value = "";
});

// ---------- Drag & drop файлов в чат ----------
let _dragCounter = 0;
function isFileDrag(e) {
  const dt = e.dataTransfer;
  if (!dt) return false;
  if (dt.types && Array.from(dt.types).some(t => t === "Files")) return true;
  if (dt.files && dt.files.length > 0) return true;
  return false;
}
function showDropOverlay() {
  const cp = $("chatPane");
  if (cp) cp.classList.add("dragover");
}
function hideDropOverlay() {
  const cp = $("chatPane");
  if (cp) cp.classList.remove("dragover");
}
function handleDragEnter(e) {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  _dragCounter++;
  if (_dragCounter === 1) showDropOverlay();
}
function handleDragLeave(e) {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  _dragCounter = Math.max(0, _dragCounter - 1);
  if (_dragCounter === 0) hideDropOverlay();
}
function handleDragOver(e) {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
}
function handleDrop(e) {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  _dragCounter = 0; hideDropOverlay();
  if (!myRoom) { notify(t("drop_no_room")); return; }
  const files = Array.from(e.dataTransfer.files || []);
  if (!files.length) return;
  let rejected = 0; const ok = [];
  for (const f of files) {
    if (overLimit(f)) { rejected++; continue; }
    ok.push(f);
  }
  if (ok.length) queueFiles(ok); // preview before sending
  if (rejected) notify(t("drop_some_too_big", { n: rejected, mb: MAX_FILE_SIZE_MB }));
}
function wireDragAndDrop() {
  const cp = $("chatPane"); if (!cp) return;
  cp.addEventListener("dragenter", handleDragEnter);
  cp.addEventListener("dragleave", handleDragLeave);
  cp.addEventListener("dragover", handleDragOver);
  cp.addEventListener("drop", handleDrop);
  window.addEventListener("dragover", (e) => { if (isFileDrag(e)) e.preventDefault(); });
  window.addEventListener("drop", (e) => { if (isFileDrag(e) && !e.defaultPrevented) e.preventDefault(); });
}
wireDragAndDrop();
// Сервер отклонил медиа по лимиту — показываем тост только отправившему (он и так уже
// увидит серый файл или отсутствие; здесь — понятная формулировка).
socket.on("file-rejected", ({ reason, maxMb } = {}) => {
  if (reason === "save_failed") notify(t("file_rejected_size", { mb: MAX_FILE_SIZE_MB }));
  else notify(t("file_rejected_size", { mb: maxMb || MAX_FILE_SIZE_MB }));
});
// ---------- Voice message player (Telegram / Discord style) ----------
// A round play button, the clip's real waveform (filled as it plays, tap/drag to seek), the
// length (or position while playing) and a 1× / 1.5× / 2× speed chip. The waveform + duration
// come from decoding the clip once it scrolls into view — MediaRecorder webm has no duration
// header, so the browser's own player couldn't even show the length. One clip plays at a time.
const vpData = new Map();   // src -> Promise<{ peaks: number[], dur }>
let vpAudio = null, vpCur = null, vpRaf = 0;
let vpRate = parseFloat(localStorage.getItem("dialog_vp_rate")) || 1;
// Voice notes (recorded here, mediaName "voice") and audio FILES (an mp3 someone attached) share
// the player but not the look: a file shows a music icon + its name; both can be downloaded.
// Heavy pictures (they can be up to 300 MB) have a smaller copy next to them; older ones don't, those load as they are.
const smallPic = (m) => (m.type === "image" && m.mediaSize > 8 * 1048576 && /^\/uploads\/[a-f0-9]{64}\./.test(m.media) ? m.media.replace(/\.\w+$/, ".thumb") : m.media);
document.addEventListener("error", (e) => { const i = e.target; if (i?.tagName === "IMG" && i.dataset.full && i.getAttribute("src") !== i.dataset.full) i.src = i.dataset.full; }, true);
function voiceBubbleHTML(m) {
  const src = m.media || "", isVoice = !m.mediaName || m.mediaName === "voice";
  const ext = (/^data:audio\/([a-z0-9]+)/i.exec(src) || [])[1] || (src.split(".").pop() || "webm").slice(0, 5);
  const dlName = isVoice ? `voice-${new Date(m.ts || Date.now()).toISOString().slice(0, 16).replace(/[:T]/g, "-")}.${ext === "mpeg" ? "mp3" : ext}` : m.mediaName;
  const dl = `<a class="vp-dl" href="${escapeHtml(src)}" download="${escapeHtml(dlName)}" title="${escapeHtml(t("download"))}" aria-label="${escapeHtml(t("download"))}">${window.ICON.download || "⤓"}</a>`;
  const head = isVoice ? "" : `<div class="vp-file"><span class="vp-file-ico">${window.ICON.music || "♪"}</span><span class="vp-file-name">${escapeHtml(m.mediaName)}</span></div>`;
  return `<div class="bubble voice${isVoice ? "" : " audio-file"}" data-src="${escapeHtml(src)}"><button class="vp-play" type="button" aria-label="${t("vp_play")}">${window.ICON.play || "▶"}</button>` +
    `<div class="vp-body">${head}<canvas class="vp-wave"></canvas><div class="vp-meta"><span class="vp-time">0:00</span><span class="vp-right"><button class="vp-speed" type="button" aria-haspopup="menu">${fmtRate(vpRate)}</button>${dl}</span></div></div></div>`;
}
const vpFmt = (s) => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
function vpLoad(src) {
  if (!vpData.has(src)) vpData.set(src, (async () => {
    // Short clips are stored inline as data: URLs, which the CSP doesn't let fetch() load —
    // decode the base64 ourselves; uploaded files (/uploads/…) are fetched normally.
    let buf;
    if (src.startsWith("data:")) { const b64 = src.slice(src.indexOf(",") + 1), bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); buf = u8.buffer; }
    else buf = await (await fetch(src)).arrayBuffer();
    // Decoded at 8 kHz: 64 waveform peaks don't need more, and a 15-minute note at 44.1 kHz
    // would be ~160 MB of samples (phones choke). Duration is unaffected.
    const ab = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(buf);   // no user gesture needed
    const ch = ab.getChannelData(0), N = 64, step = Math.floor(ch.length / N) || 1, peaks = [];
    for (let i = 0; i < N; i++) { let m = 0; for (let j = i * step; j < (i + 1) * step && j < ch.length; j += 3) m = Math.max(m, Math.abs(ch[j])); peaks.push(m); }
    const top = Math.max(...peaks) || 1;
    return { peaks: peaks.map((p) => Math.max(0.08, p / top)), dur: ab.duration };
  })().catch(() => ({ peaks: Array.from({ length: 64 }, (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i * 1.7))), dur: 0 })));
  return vpData.get(src);
}
function vpDraw(el, progress = 0) {
  const cv = el.querySelector(".vp-wave"), d = el._vp; if (!cv || !d) return;
  const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const cs = getComputedStyle(el), played = cs.getPropertyValue("--vp-played").trim() || "#00ff5a", rest = cs.getPropertyValue("--vp-rest").trim() || "rgba(128,128,128,.45)";
  const bw = 3, gap = 2, n = Math.max(8, Math.floor((w + gap) / (bw + gap)));
  for (let i = 0; i < n; i++) {
    const p = d.peaks[Math.floor(i / n * d.peaks.length)], bh = Math.max(3, p * h);
    g.fillStyle = (i + 0.5) / n <= progress ? played : rest;
    if (g.roundRect) { g.beginPath(); g.roundRect(i * (bw + gap), (h - bh) / 2, bw, bh, 1.5); g.fill(); } else g.fillRect(i * (bw + gap), (h - bh) / 2, bw, bh);
  }
}
const vpObserver = "IntersectionObserver" in window ? new IntersectionObserver((ents) => {
  for (const e of ents) if (e.isIntersecting) { vpObserver.unobserve(e.target); vpPrepare(e.target); }
}, { rootMargin: "200px" }) : null;
// ---- Player engine ----
// The player follows a TRACK (room + message id + sender), not a DOM node: it keeps playing when
// you leave the chat (the chat-list mini player is its remote), re-attaches to the bubble when you
// come back, remembers where you stopped each note, and autoplays only the voice notes that come
// directly after the one you started.
let vpTrack = null, vpQueue = [];
let vpVol = (() => { const v = parseFloat(localStorage.getItem("dialog_vp_vol")); return isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; })();
const VP_POS_KEY = "dialog_vp_pos";
let vpPos = (() => { try { return JSON.parse(localStorage.getItem(VP_POS_KEY) || "{}") || {}; } catch { return {}; } })();
let vpPosSaveT = 0;
function vpSavePos(key, sec) {
  if (!key) return;
  if (sec == null || sec < 0.5) delete vpPos[key]; else vpPos[key] = Math.round(sec * 10) / 10;
  const keys = Object.keys(vpPos); if (keys.length > 300) keys.slice(0, keys.length - 300).forEach((k) => delete vpPos[k]);
  clearTimeout(vpPosSaveT); vpPosSaveT = setTimeout(() => { try { localStorage.setItem(VP_POS_KEY, JSON.stringify(vpPos)); } catch {} }, 400);
}
// Identity of a bubble: its room + message id (falls back to the source for unsent ones).
function vpKeyOf(el) { const m = el.closest(".msg"); const id = m && m.dataset.id; return (el.dataset.room || myRoom || "") + ":" + (id || el.dataset.src.slice(-40)); }
function vpTrackOf(el) {
  const m = el.closest(".msg") || {}; const ds = m.dataset || {};
  return { key: vpKeyOf(el), room: el.dataset.room || myRoom, id: Number(ds.id) || 0, src: el.dataset.src, login: ds.from || "", name: ds.fromname || ds.from || "",
    voice: !el.classList.contains("audio-file"), title: el.querySelector(".vp-file-name")?.textContent || "" };
}
function vpEl() {   // the bubble of the current track, if it's on screen
  if (!vpTrack) return null;
  if (vpCur && vpCur.isConnected) return vpCur;
  vpCur = null;
  for (const el of messagesEl.querySelectorAll(".bubble.voice")) if (vpKeyOf(el) === vpTrack.key) { vpCur = el; break; }
  return vpCur;
}
function vpPaintBubble(el, playing) {
  if (!el) return;
  el.classList.toggle("playing", !!playing);
  el.querySelector(".vp-play").innerHTML = playing ? (window.ICON.pause || "❚❚") : (window.ICON.play || "▶");
}
function vpRestoreBubble(el) {   // saved position (or the live one) on a freshly rendered bubble
  const key = vpKeyOf(el), live = vpTrack && vpTrack.key === key && vpAudio;
  const at = live ? vpAudio.currentTime : vpPos[key];
  if (live) { vpCur = el; vpPaintBubble(el, !vpAudio.paused); }
  if (at && el._vp && el._vp.dur) { vpDraw(el, at / el._vp.dur); el.querySelector(".vp-time").textContent = vpFmt(at); el.classList.add("resume"); }
}
async function vpPrepare(el) {
  if (el._vp) return el._vp;
  el._vp = await vpLoad(el.dataset.src);
  el.querySelector(".vp-time").textContent = vpFmt(el._vp.dur);
  vpDraw(el, 0);
  vpRestoreBubble(el);
  return el._vp;
}
function vpWatch(root) {
  root.querySelectorAll(".bubble.voice:not([data-vpw])").forEach((el) => {
    el.dataset.vpw = "1"; if (!el.dataset.room) el.dataset.room = myRoom || "";
    if (vpTrack && vpKeyOf(el) === vpTrack.key) vpPrepare(el);   // the playing one: attach now
    else if (vpObserver) vpObserver.observe(el); else vpPrepare(el);
  });
}
new MutationObserver(() => vpWatch(messagesEl)).observe(messagesEl, { childList: true, subtree: true });
function vpEnsureAudio() {
  if (vpAudio) return vpAudio;
  vpAudio = new Audio(); vpAudio.preload = "auto";
  vpAudio.addEventListener("timeupdate", () => { if (vpTrack) vpSavePos(vpTrack.key, vpAudio.currentTime); renderClPlayer(); });
  vpAudio.addEventListener("play", () => { vpPaintBubble(vpEl(), true); renderClPlayer(); vpTickStart(); });
  vpAudio.addEventListener("pause", () => { vpPaintBubble(vpEl(), false); renderClPlayer(); });
  vpAudio.addEventListener("ended", vpEnded);
  return vpAudio;
}
function vpTickStart() {
  cancelAnimationFrame(vpRaf);
  const tick = () => {
    if (!vpTrack || !vpAudio || vpAudio.paused) return;
    const el = vpEl();
    if (el && el._vp) { const total = el._vp.dur || vpAudio.duration || 1; vpDraw(el, vpAudio.currentTime / total); el.querySelector(".vp-time").textContent = vpFmt(vpAudio.currentTime); }
    vpRaf = requestAnimationFrame(tick);
  };
  vpRaf = requestAnimationFrame(tick);
}
// Voice notes directly after this one, in order (stops at the first message that isn't one).
function vpBuildQueue(el) {
  const out = []; let m = el.closest(".msg");
  if (el.classList.contains("audio-file")) return out;
  while ((m = m && m.nextElementSibling)) {
    if (!m.classList.contains("msg")) continue;            // day separators / unread line
    const b = m.querySelector(":scope > .bubble.voice:not(.audio-file), .bubble.voice:not(.audio-file)");
    if (!b || m.classList.contains("sys")) break;
    if (!b.dataset.room) b.dataset.room = myRoom || "";
    out.push(vpTrackOf(b));
  }
  return out;
}
function vpStartTrack(tr, at) {
  const a = vpEnsureAudio();
  if (!vpTrack || vpTrack.key !== tr.key) { vpPaintBubble(vpEl(), false); vpTrack = tr; vpCur = null; a.src = tr.src; }
  a.playbackRate = vpRate; a.volume = vpVol;
  const go = () => { if (at != null) { try { a.currentTime = at; } catch {} } a.play().catch(() => {}); };
  if (a.readyState >= 1) go(); else a.addEventListener("loadedmetadata", go, { once: true });
  renderClPlayer();
}
async function vpPlay(el, frac) {
  const d = await vpPrepare(el);
  const tr = vpTrackOf(el);
  const same = vpTrack && vpTrack.key === tr.key;
  if (!same) vpQueue = vpBuildQueue(el);
  vpCur = el;
  const dur = d.dur || 0;
  const at = frac != null && dur ? frac * dur : same ? null : (vpPos[tr.key] && vpPos[tr.key] < dur - 0.3 ? vpPos[tr.key] : 0);
  vpStartTrack(tr, at);
}
function vpPause() { if (vpAudio) vpAudio.pause(); }
function vpEnded() {
  if (vpTrack) vpSavePos(vpTrack.key, null);           // finished → next time it starts over
  const el = vpEl(); if (el && el._vp) { vpDraw(el, 0); el.querySelector(".vp-time").textContent = vpFmt(el._vp.dur); el.classList.remove("resume"); }
  vpPaintBubble(el, false);
  const next = vpQueue.shift();
  if (next) { vpStartTrack(next, 0); const nel = vpEl(); if (nel) nel.closest(".msg")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); return; }
  vpStop();
}
function vpStop() {
  cancelAnimationFrame(vpRaf);
  if (vpAudio) { vpAudio.pause(); }
  const el = vpEl(); vpPaintBubble(el, false);
  vpTrack = null; vpCur = null; vpQueue = [];
  renderClPlayer();
}
function vpSetRate(r) {
  vpRate = r; try { localStorage.setItem("dialog_vp_rate", String(vpRate)); } catch {}
  document.querySelectorAll(".vp-speed, #clpSpeed").forEach((b) => b.textContent = fmtRate(vpRate));
  if (vpAudio) vpAudio.playbackRate = vpRate;
}
function vpSetVol(v) {
  vpVol = Math.min(1, Math.max(0, v)); try { localStorage.setItem("dialog_vp_vol", String(vpVol)); } catch {}
  if (vpAudio) vpAudio.volume = vpVol;
}
const fmtRate = (r) => String(r).replace(/^0\./, ".") + "×";
// Speed + volume dropdown (opened from any bubble's speed button or the mini player).
function openVpMenu(anchor) {
  closeVpMenu();
  const m = document.createElement("div"); m.className = "vp-menu"; m.id = "vpMenu";
  const rates = [0.5, 1, 1.25, 1.5, 1.75, 2];
  m.innerHTML = `<div class="vpm-title">${escapeHtml(t("vp_speed"))}</div><div class="vpm-rates">${rates.map((r) => `<button type="button" data-rate="${r}" class="${r === vpRate ? "on" : ""}">${fmtRate(r)}</button>`).join("")}</div>` +
    `<div class="vpm-title">${escapeHtml(t("volume"))}</div><div class="vpm-vol"><button type="button" class="vpm-mute">${vpVol ? (window.ICON.volume || "🔊") : (window.ICON.volumeMute || "🔇")}</button>` +
    `<input type="range" min="0" max="1" step="0.01" value="${vpVol}" aria-label="${escapeHtml(t("volume"))}"><span class="vpm-pct">${Math.round(vpVol * 100)}%</span></div>`;
  (document.fullscreenElement || document.body).appendChild(m);
  const r = anchor.getBoundingClientRect(), w = zw(m), h = zh(m);
  let top = r.bottom + 6; if (top + h > innerHeight - 8) top = r.top - h - 6;
  const left = r.left + w <= innerWidth - 8 ? r.left : r.right - w;   // open rightwards when it fits
  m.style.left = zpos(Math.max(8, Math.min(innerWidth - w - 8, left))) + "px"; m.style.top = zpos(Math.max(8, top)) + "px";
  const rng = m.querySelector("input"), pct = m.querySelector(".vpm-pct"), mute = m.querySelector(".vpm-mute");
  let before = vpVol || 1;
  const paint = () => { rng.style.setProperty("--p", (vpVol * 100) + "%"); pct.textContent = Math.round(vpVol * 100) + "%"; mute.innerHTML = vpVol ? (window.ICON.volume || "🔊") : (window.ICON.volumeMute || "🔇"); };
  paint();
  rng.oninput = () => { vpSetVol(parseFloat(rng.value)); if (vpVol) before = vpVol; paint(); };
  mute.onclick = () => { vpSetVol(vpVol ? 0 : before); rng.value = vpVol; paint(); };
  m.querySelectorAll("[data-rate]").forEach((b) => b.onclick = () => { vpSetRate(parseFloat(b.dataset.rate)); m.querySelectorAll("[data-rate]").forEach((x) => x.classList.toggle("on", x === b)); });
  setTimeout(() => document.addEventListener("pointerdown", vpMenuOutside, true), 0);
}
function vpMenuOutside(e) { if (!e.target.closest("#vpMenu, .vp-speed, #clpSpeed")) closeVpMenu(); }
function closeVpMenu() { const m = $("vpMenu"); if (m) m.remove(); document.removeEventListener("pointerdown", vpMenuOutside, true); }
messagesEl.addEventListener("click", (e) => {
  const el = e.target.closest(".bubble.voice"); if (!el) return;
  if (e.target.closest(".vp-play")) { (vpTrack && vpTrack.key === vpKeyOf(el) && vpAudio && !vpAudio.paused) ? vpPause() : vpPlay(el); }
  else if (e.target.closest(".vp-speed")) { const b = e.target.closest(".vp-speed"); $("vpMenu") ? closeVpMenu() : openVpMenu(b); }
});
messagesEl.addEventListener("pointerdown", (e) => {
  const cv = e.target.closest(".vp-wave"); if (!cv) return;
  const el = cv.closest(".bubble.voice");
  const frac = (ev) => { const r = cv.getBoundingClientRect(); return Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)); };
  vpPlay(el, frac(e));
  const move = (ev) => { if (vpTrack && vpTrack.key === vpKeyOf(el) && el._vp && vpAudio) { const f = frac(ev); vpAudio.currentTime = f * (el._vp.dur || vpAudio.duration || 0); vpDraw(el, f); } };
  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
});
window.addEventListener("resize", () => messagesEl.querySelectorAll(".bubble.voice").forEach((el) => { if (!el._vp) return; const live = vpTrack && vpTrack.key === vpKeyOf(el) && vpAudio; const at = live ? vpAudio.currentTime : vpPos[vpKeyOf(el)] || 0; vpDraw(el, at / (el._vp.dur || 1)); }));
// ---- Mini player in the chat list: shows while a track is loaded and its chat isn't open ----
function renderClPlayer() {
  const box = $("clPlayer"); if (!box) return;
  // Shown when its chat isn't on screen: another chat is open, or (phones) you're back on the list.
  const show = !!(vpTrack && vpAudio && (vpTrack.room !== myRoom || (isMobileView() && !document.querySelector(".app.in-chat"))));
  box.classList.toggle("hidden", !show);
  document.querySelector(".app")?.classList.toggle("has-clp", show);
  if (!show) return;
  const tr = vpTrack;
  if (box.dataset.key !== tr.key) {
    box.dataset.key = tr.key;
    $("clpAva").innerHTML = tr.login ? `<img src="${avaUrl(tr.login)}" data-fallback="remove">${initials(tr.name)}` : initials(tr.name || "?");
    $("clpWho").textContent = tr.name || "—";
    $("clpKind").textContent = tr.voice ? t("vp_voice") : (tr.title || t("vp_audio"));
    $("clpSpeed").textContent = fmtRate(vpRate);
    $("clpClose").innerHTML = window.ICON.close || "✕";
  }
  const dur = vpAudio.duration && isFinite(vpAudio.duration) ? vpAudio.duration : 0;
  $("clpTime").textContent = vpFmt(vpAudio.currentTime) + (dur ? " / " + vpFmt(dur) : "");
  $("clpBar").style.transform = `scaleX(${dur ? Math.min(1, vpAudio.currentTime / dur) : 0})`;
  const playing = !vpAudio.paused;
  $("clpPlay").innerHTML = playing ? (window.ICON.pause || "❚❚") : (window.ICON.play || "▶");
  $("clpPlay").setAttribute("aria-label", t(playing ? "vp_pause" : "vp_play"));
  box.classList.toggle("playing", playing);
}
{ const appEl = document.querySelector(".app"); if (appEl) new MutationObserver(() => renderClPlayer()).observe(appEl, { attributes: true, attributeFilter: ["class"] }); }
$("clpPlay") && ($("clpPlay").onclick = () => { if (!vpAudio || !vpTrack) return; vpAudio.paused ? vpAudio.play().catch(() => {}) : vpAudio.pause(); });
$("clpSpeed") && ($("clpSpeed").onclick = (e) => { $("vpMenu") ? closeVpMenu() : openVpMenu(e.currentTarget); });
$("clpClose") && ($("clpClose").onclick = () => vpStop());
$("clpOpen") && ($("clpOpen").onclick = () => { if (!vpTrack) return; const tr = vpTrack; if (tr.room !== myRoom) openRoomByKey(tr.room); if (tr.id) setTimeout(() => jumpToMessage(tr.id), 500); });

// ---------- Voice messages (WhatsApp / Telegram logic) ----------
// Empty input ⇒ the round button is a mic.
//   • Hold it: records; release sends. Slide LEFT to cancel, slide UP to lock (hands-free).
//   • Quick tap (or keyboard): starts a locked, hands-free recording; the button becomes Send.
//   • While recording, a circle behind the button breathes with your voice (grows when you talk,
//     settles back to a set size in silence) and a waveform scrolls in the bar.
//   • Locked: 🗑 cancels, the button sends. Esc cancels. Clips under 0.5 s are dropped (a mis-tap).
let mediaRecorder, recChunks = [], recStream, recTimer, recSec = 0, recStartedAt = 0;
let recState = "idle";            // idle | starting | recording
let recCancelled = false, recLocked = false, recAfterStart = null;   // what to do once the mic opens
let recViz = null;                 // { src, an, buf, raf, level, wave[], lastPush }
const REC_CANCEL_DX = -100, REC_LOCK_DY = -80, REC_TAP_MS = 300, REC_MIN_MS = 500, REC_MAX_S = 15 * 60;   // voice notes up to 15 minutes
function isMicMode() { return $("sendBtn").classList.contains("mic-mode"); }
function updateSendMode() {
  if (recState !== "idle") return;
  const b = $("sendBtn"); if (!b) return;
  const has = ((($("msgInput") || {}).value || "").trim().length > 0) || pendingSend.length > 0;
  b.classList.toggle("mic-mode", !has);
  b.innerHTML = has ? window.ICON.send : window.ICON.mic;
}
const fmtRec = (s) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
function updateRecOverlay() { const tm = $("recTime"); if (tm) tm.textContent = fmtRec(recSec); }
function recUI(on) {
  const c = $("composer"), bar = $("recBar");
  c.classList.toggle("rec", on); c.classList.toggle("rec-locked", on && recLocked);
  if (bar) bar.classList.toggle("hidden", !on);
  if (!on) { c.style.removeProperty("--slide-x"); c.style.removeProperty("--lock-y"); c.style.removeProperty("--lvl"); }
}
async function startRec() {
  if (!myRoom || recState !== "idle") return;
  recState = "starting"; recCancelled = false; recAfterStart = null; recChunks = []; recSec = 0;
  ensureAudioCtx();
  recUI(true);   // show the circle/bar at once — the mic permission prompt can take a moment
  try { recStream = await micOpen({ noiseSuppression: true }); }
  catch (e) { recState = "idle"; recLocked = false; recUI(false); updateSendMode(); alert(await micWhy(e)); return; }
  if (recAfterStart === "cancel") { recStream.getTracks().forEach((tr) => tr.stop()); recState = "idle"; recLocked = false; recUI(false); updateSendMode(); return; }
  // 64 kbps Opus is plenty for speech and keeps a full 15-minute note around 7 MB.
  try { mediaRecorder = new MediaRecorder(recStream, { audioBitsPerSecond: 64000 }); } catch { mediaRecorder = new MediaRecorder(recStream); }
  mediaRecorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data); };
  mediaRecorder.onstop = () => {
    clearInterval(recTimer); stopRecViz(); setMyActivity("");
    try { recStream.getTracks().forEach((tr) => tr.stop()); } catch {}
    const cancelled = recCancelled, ms = Date.now() - recStartedAt;
    recState = "idle"; recLocked = false; recUI(false); updateSendMode();
    if (cancelled || ms < REC_MIN_MS) return;
    const blob = new Blob(recChunks, { type: mediaRecorder.mimeType || "audio/webm" });
    if (blob.size < 600 || blob.size > MAX_FILE_BYTES) { if (blob.size > MAX_FILE_BYTES) notify(t("file_too_big_alert", { mb: MAX_FILE_SIZE_MB })); return; }
    sendVoice(blob);
  };
  mediaRecorder.start(); recState = "recording"; recStartedAt = Date.now(); setMyActivity("voice");
  const sb = $("sendBtn"); if (sb) sb.innerHTML = window.ICON.send;
  startRecViz(); updateRecOverlay();
  // Wall-clock, not tick counting: background tabs throttle intervals, which made the timer
  // (and the cap) drift on long notes.
  recTimer = setInterval(() => { recSec = Math.floor((Date.now() - recStartedAt) / 1000); updateRecOverlay(); if (recSec >= REC_MAX_S) stopRec(true); }, 500);
  if (recAfterStart === "send") stopRec(true);
  else if (recAfterStart === "lock") lockRec();
}
function lockRec() {
  if (recState === "starting") { recAfterStart = "lock"; }
  recLocked = true; $("composer").classList.add("rec-locked");
  $("composer").style.removeProperty("--slide-x"); $("composer").style.removeProperty("--lock-y");
}
function stopRec(send) {
  if (recState === "starting") { recAfterStart = send ? "send" : "cancel"; recCancelled = !send; return; }
  if (recState !== "recording" || !mediaRecorder) return;
  recCancelled = !send; try { mediaRecorder.stop(); } catch {}
}
function cancelRec() { stopRec(false); }
// Straight out, like WhatsApp/Telegram — no preview step for voice.
function sendVoice(blob) {
  if (!myRoom) return;
  const r = new FileReader();
  r.onload = () => socket.emit("message", { type: "audio", media: r.result, mediaName: "voice" });
  r.readAsDataURL(blob);
}
// Mic level → the breathing circle (CSS var --lvl, 0..1) and the scrolling waveform.
function startRecViz() {
  stopRecViz();
  const ctx = ensureAudioCtx(); if (!ctx || !recStream) return;
  let src, an;
  try { src = ctx.createMediaStreamSource(recStream); an = ctx.createAnalyser(); an.fftSize = 1024; src.connect(an); } catch { return; }
  const cv = $("recWave");
  const color = getComputedStyle(document.documentElement).getPropertyValue("--accent-400").trim() || "#00ff5a";
  recViz = { src, an, buf: new Float32Array(an.fftSize), raf: 0, level: 0, wave: [], lastPush: 0, color };
  const tick = (now) => {
    if (!recViz) return;
    recViz.raf = requestAnimationFrame(tick);
    an.getFloatTimeDomainData(recViz.buf);
    let sum = 0; for (const v of recViz.buf) sum += v * v;
    const db = 20 * Math.log10(Math.sqrt(sum / recViz.buf.length) + 1e-8);
    const target = Math.min(1, Math.max(0, (db + 52) / 38));          // ≈ −52 dB (silence) … −14 dB (loud)
    // jumps up with the voice, eases back down — that's what makes it feel alive
    recViz.level += (target - recViz.level) * (target > recViz.level ? 0.45 : 0.12);
    $("composer").style.setProperty("--lvl", recViz.level.toFixed(3));
    if (now - recViz.lastPush > 70 && cv) {
      recViz.lastPush = now;
      recViz.wave.push(recViz.level);
      const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = recViz.color;
      const step = 4, n = Math.floor(w / step); if (recViz.wave.length > n) recViz.wave.splice(0, recViz.wave.length - n);
      recViz.wave.forEach((lv, i) => {   // newest on the right, older bars scroll left
        const x = w - (recViz.wave.length - i) * step, bh = Math.max(2, lv * (h - 2));
        g.globalAlpha = 0.35 + 0.65 * (i / recViz.wave.length);
        if (g.roundRect) { g.beginPath(); g.roundRect(x, (h - bh) / 2, 2, bh, 1); g.fill(); } else g.fillRect(x, (h - bh) / 2, 2, bh);
      });
      g.globalAlpha = 1;
    }
  };
  recViz.raf = requestAnimationFrame(tick);
}
function stopRecViz() {
  if (!recViz) return;
  cancelAnimationFrame(recViz.raf);
  try { recViz.src.disconnect(); recViz.an.disconnect(); } catch {}
  const cv = $("recWave"); if (cv) cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
  recViz = null;
}
(function wireComposerSend() {
  const b = $("sendBtn"); if (!b) return;
  const rc = $("recCancel"); if (rc) rc.innerHTML = window.ICON.trash || window.ICON.close;
  const li = $("recLockIco"); if (li) li.innerHTML = window.ICON.lock || "🔒";
  let press = null, lastPointerAt = 0;
  b.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || recState !== "idle" || !isMicMode()) return;
    e.preventDefault();
    try { b.setPointerCapture(e.pointerId); } catch {}
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
    recLocked = false; startRec();
  });
  b.addEventListener("pointermove", (e) => {
    if (!press || e.pointerId !== press.id || recLocked) return;
    const dx = Math.min(0, e.clientX - press.x), dy = Math.min(0, e.clientY - press.y);
    if (dx < REC_CANCEL_DX) { press = null; lastPointerAt = Date.now(); cancelRec(); return; }
    if (dy < REC_LOCK_DY) { lockRec(); return; }
    const c = $("composer"); c.style.setProperty("--slide-x", dx + "px"); c.style.setProperty("--lock-y", dy + "px");
  });
  const release = (e) => {
    if (!press || e.pointerId !== press.id) return;
    const held = performance.now() - press.t; press = null; lastPointerAt = Date.now();
    if (recLocked) return;                       // locked → keep recording; the button now sends
    if (e.type === "pointercancel") { cancelRec(); return; }
    if (held < REC_TAP_MS) lockRec();            // a tap = hands-free recording
    else stopRec(true);                          // hold-and-release = send
  };
  b.addEventListener("pointerup", release);
  b.addEventListener("pointercancel", release);
  b.addEventListener("click", () => {
    if (Date.now() - lastPointerAt < 450) return;   // this click is the tail of a press we handled
    if (recState !== "idle") { stopRec(true); return; }
    if (!isMicMode()) { sendText(); const mi = $("msgInput"); if (mi && matchMedia("(pointer: coarse)").matches) mi.focus(); return; }
    recLocked = true; startRec();                    // keyboard / assistive "click" → hands-free
  });
  b.addEventListener("mousedown", (e) => { if (!isMicMode()) e.preventDefault(); });   // tapping send must not blur the box (keeps the phone keyboard up)
  b.addEventListener("contextmenu", (e) => { if (recState !== "idle" || isMicMode()) e.preventDefault(); });   // long-press menu on phones
  if (rc) rc.onclick = cancelRec;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && recState !== "idle") cancelRec(); });
})();

// ---------- Universal send-preview tray (files + voice) ----------
let pendingSend = [];
function addPending(item) { pendingSend.push(item); renderSendPreview(); }
function queueFiles(files) {
  files.forEach((f) => { if (!f || !f.size) return; addPending({ kind: "file", file: f, type: pickMediaType(f), url: URL.createObjectURL(f), name: f.name }); });
}
function spItemHTML(it, i) {
  let inner;
  if (it.type === "image" || it.type === "gif") inner = `<img src="${it.url}" alt="">`;
  else if (it.type === "video") inner = `<video src="${it.url}" controls></video>`;
  else if (it.type === "audio") inner = `<audio controls src="${it.url}"></audio>`;
  else inner = `<div class="sp-file"><span class="sp-ic">${window.ICON.attach || ""}</span><div class="sp-meta"><div class="sp-name">${escapeHtml(it.name || "file")}</div><div class="sp-size">${it.file ? formatFileSize(it.file.size) : ""}</div></div></div>`;
  return `<div class="sp-item">${inner}<button class="sp-x" data-i="${i}" title="${t("remove") || "Remove"}">✕</button></div>`;
}
function renderSendPreview() {
  const wrap = $("sendPreview"), box = $("spItems"); if (!wrap || !box) return;
  if (!pendingSend.length) { wrap.classList.add("hidden"); box.innerHTML = ""; updateSendMode(); return; }
  wrap.classList.remove("hidden");
  box.innerHTML = pendingSend.map((it, i) => spItemHTML(it, i)).join("");
  applyI18n(wrap);
  box.querySelectorAll(".sp-x").forEach((x) => x.onclick = () => { const it = pendingSend[+x.dataset.i]; if (it && it.url) URL.revokeObjectURL(it.url); pendingSend.splice(+x.dataset.i, 1); renderSendPreview(); });
  // A queued attachment turns the mic button into a send button (Enter/⏎ now sends media + caption).
  updateSendMode();
}
function clearPending() { pendingSend.forEach((it) => it.url && URL.revokeObjectURL(it.url)); pendingSend = []; renderSendPreview(); }
function sendPending() {
  if (!myRoom) { clearPending(); return; }
  // Whatever is typed in the composer becomes the caption of the first visual attachment
  // (Telegram-style). Consume it so it isn't also sent as a separate text message.
  const input = $("msgInput");
  let caption = input ? input.value.trim() : "";
  const firstVisual = pendingSend.findIndex((it) => it.type === "image" || it.type === "gif" || it.type === "video");
  pendingSend.forEach((it, i) => {
    if (it.kind === "voice") { const r = new FileReader(); r.onload = () => socket.emit("message", { type: "audio", media: r.result, mediaName: "voice" }); r.readAsDataURL(it.blob); }
    else sendFile(it.file, i === firstVisual ? caption : "");
    if (it.url) URL.revokeObjectURL(it.url);
  });
  if (firstVisual !== -1 && caption && input) { input.value = ""; input.style.height = "auto"; socket.emit("typing", false); updateSendMode(); closeMention(); }
  pendingSend = []; renderSendPreview();
}
$("spSend") && ($("spSend").onclick = sendPending);
$("spDiscard") && ($("spDiscard").onclick = clearPending);

// Лайтбокс
const lb = $("lightbox"), lbImg = $("lightboxImg"), lbVid = $("lightboxVid");
let lbScale = 1, lbX = 0, lbY = 0, lbDrag = null;
const applyLb = () => { lbImg.style.transform = `translate(${lbX}px,${lbY}px) scale(${lbScale})`; };
// Open an image OR a video in the viewer. `name` sets the download filename.
function openLightbox(src, name, isVideo) {
  lbScale = 1; lbX = lbY = 0; applyLb();
  lbImg.classList.toggle("hidden", !!isVideo);
  lbVid.classList.toggle("hidden", !isVideo);
  if (isVideo) { lbImg.src = ""; lbVid.src = src; } else { lbVid.pause(); lbVid.removeAttribute("src"); lbImg.src = src; }
  const dl = $("lbDownload"); if (dl) { dl.href = src; dl.download = name || (isVideo ? "video" : "image"); }
  const nm = $("lbName"); if (nm) nm.textContent = name || "";
  lb.classList.remove("hidden");
}
function closeLightbox() {
  lb.classList.add("hidden");
  try { lbVid.pause(); } catch {}
  // Drop the media only after the fade-out — clearing it now empties the box instantly.
  setTimeout(() => {
    if (!lb.classList.contains("hidden")) return; // reopened during the dismissal
    lbImg.src = ""; lbVid.removeAttribute("src");
  }, 240);
}
$("lbClose") && ($("lbClose").onclick = closeLightbox);
$("lbDownload") && $("lbDownload").querySelector && ($("lbDownload").innerHTML = window.ICON.download || "⬇");
$("lbClose") && ($("lbClose").innerHTML = window.ICON.close || "✕");
lb.addEventListener("click", (e) => { if (e.target === lb || e.target.classList.contains("lb-bar")) closeLightbox(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !lb.classList.contains("hidden")) closeLightbox(); });
lbImg.addEventListener("wheel", (e) => { e.preventDefault(); lbScale = Math.min(8, Math.max(1, lbScale + (e.deltaY < 0 ? 0.25 : -0.25))); if (lbScale === 1) { lbX = lbY = 0; } applyLb(); }, { passive: false });
// Double-tap / double-click toggles 1x <-> 2.5x zoom.
lbImg.addEventListener("dblclick", () => { lbScale = lbScale > 1 ? 1 : 2.5; if (lbScale === 1) lbX = lbY = 0; applyLb(); });
// Pointer drag (when zoomed) + two-finger pinch-zoom for touch.
const lbPts = new Map(); let lbPinch = null;
lbImg.addEventListener("pointerdown", (e) => {
  lbImg.setPointerCapture(e.pointerId); lbPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (lbPts.size === 2) { const [a, b] = [...lbPts.values()]; lbPinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: lbScale }; }
  else if (lbScale > 1) lbDrag = { x: e.clientX - lbX, y: e.clientY - lbY };
});
lbImg.addEventListener("pointermove", (e) => {
  if (lbPts.has(e.pointerId)) lbPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (lbPinch && lbPts.size === 2) { const [a, b] = [...lbPts.values()]; lbScale = Math.min(8, Math.max(1, lbPinch.s * Math.hypot(a.x - b.x, a.y - b.y) / lbPinch.d)); if (lbScale === 1) lbX = lbY = 0; applyLb(); }
  else if (lbDrag) { lbX = e.clientX - lbDrag.x; lbY = e.clientY - lbDrag.y; applyLb(); }
});
const lbUp = (e) => { lbPts.delete(e.pointerId); if (lbPts.size < 2) lbPinch = null; if (!lbPts.size) lbDrag = null; };
lbImg.addEventListener("pointerup", lbUp); lbImg.addEventListener("pointercancel", lbUp);

// ---------- Эмодзи-пикер ----------
const picker = $("emojiPicker");
let recentEmoji = []; try { recentEmoji = JSON.parse(localStorage.getItem("dialog_recent_emoji") || "[]") || []; } catch {}
const RECENT_DEFAULT = ["❤️‍🔥", "😂", "❤️", "👍", "🔥", "😍", "🥹", "🎉", "😭", "🙏", "😎", "💀"];
function buildEmoji() {
  const tabs = $("emojiTabs"), grid = $("emojiGrid"); tabs.innerHTML = ""; grid.innerHTML = "";
  // "🕒" = recently used (falls back to a few favourites, ❤️‍🔥 first, until you've used some).
  const E = { "🕒": [...recentEmoji, ...RECENT_DEFAULT.filter((e) => !recentEmoji.includes(e))].slice(0, 32), ...window.EMOJI };
  const cats = Object.keys(E);
  const show = (cat) => { grid.innerHTML = ""; E[cat].forEach((em) => { const b = document.createElement("button"); b.textContent = em; b.onclick = () => insertEmoji(em); grid.appendChild(b); }); [...tabs.children].forEach((c) => c.classList.toggle("active", c.dataset.cat === cat)); };
  cats.forEach((cat) => { const b = document.createElement("button"); b.textContent = cat; b.dataset.cat = cat; b.onclick = () => show(cat); tabs.appendChild(b); });
  show(cats[0]);
  const q = $("emojiFind"); q.value = ""; loadEmojiLib().catch(() => {});
  q.oninput = async () => { const s = q.value.trim(); if (!s) return show(cats[0]); const lib = await loadEmojiLib(); if (q.value.trim() !== s) return; grid.innerHTML = ""; lib.find(s, 80).forEach((x) => { const b = document.createElement("button"); b.textContent = x.e; b.title = `:${x.codes[0]}:`; b.onclick = () => insertEmoji(x.e); grid.appendChild(b); }); };
}
function insertEmoji(em) {
  recentEmoji = [em, ...recentEmoji.filter((x) => x !== em)].slice(0, 32); try { localStorage.setItem("dialog_recent_emoji", JSON.stringify(recentEmoji)); } catch {}
  const i = $("msgInput"); const s = i.selectionStart || i.value.length; i.value = i.value.slice(0, s) + em + i.value.slice(i.selectionEnd || s); i.focus(); }

// The picker holds both emoji and stickers behind a switcher at the top, so the
// composer keeps one button for "things you drop into a message that aren't files".
function setPickerMode(mode) {
  pickerMode = mode;
  picker.querySelectorAll(".ep-mode").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  $("epEmoji").classList.toggle("hidden", mode !== "emoji");
  $("epStickers").classList.toggle("hidden", mode !== "stickers");
  if (mode === "stickers") loadStickers();
}
let pickerMode = "emoji";

// mode is optional: the composer button reopens wherever you left off, while the
// picker's own switcher forces a side.
function openPicker(mode) {
  $("gifPanel").classList.add("hidden");
  if (!picker.dataset.built || picker.classList.contains("hidden")) { buildEmoji(); picker.dataset.built = "1"; }   // rebuilt on open so Recent is current
  const wasHidden = picker.classList.contains("hidden");
  if (mode && !wasHidden && mode !== pickerMode) { setPickerMode(mode); return; }  // switch, don't close
  picker.classList.toggle("hidden");
  if (!picker.classList.contains("hidden")) setPickerMode(mode || pickerMode);
}
function toggleEmoji(e) { if (e) e.stopPropagation(); openPicker(); }
$("emojiBtn").onclick = toggleEmoji;
// Keep the phone keyboard up: pressing the emoji button or anything inside the picker must not
// pull focus off the message box.
[$("emojiBtn"), picker].forEach((el) => el && el.addEventListener("mousedown", (e) => { if (!e.target.closest("input, textarea")) e.preventDefault(); }));
picker.querySelectorAll(".ep-mode").forEach((b) => {
  b.onclick = (e) => { e.stopPropagation(); setPickerMode(b.dataset.mode); };
});
document.addEventListener("click", (e) => { if (!picker.contains(e.target) && e.target !== $("emojiBtn") && !e.target.closest("#composerMore")) picker.classList.add("hidden"); });

const gifPanel = $("gifPanel"); let gifTimer;
function toggleGif(e) { e.stopPropagation(); picker.classList.add("hidden"); const show = gifPanel.classList.contains("hidden"); gifPanel.classList.toggle("hidden"); if (show) { loadGifs(""); $("gifSearch").focus(); } }
$("gifBtn").onclick = toggleGif;
$("gifSearch").addEventListener("input", (e) => { clearTimeout(gifTimer); gifTimer = setTimeout(() => loadGifs(e.target.value.trim()), 400); });
// A link to a GIF, picture or film → the thing itself: our server fetches and checks it (same rule as beta/src/lib/links.ts).
const isMediaLink = (s) => { let u; try { u = new URL(s); } catch { return false; } return /^https?:$/.test(u.protocol) && !/\s/.test(s) && (/\.(gif|png|jpe?g|webp|avif|bmp|mp4|webm|mov|mp3|ogg|wav|m4a|opus)$/i.test(u.pathname) || (/^(cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net)$/.test(u.hostname) && /^\/(ephemeral-)?attachments\/|^\/external\//.test(u.pathname)) || /^((www\.)?tenor\.com\/([a-z]{2}(-[a-zA-Z]+)?\/)?view\/|(www\.)?giphy\.com\/(gifs|clips|stickers)\/)/.test(u.hostname + u.pathname) || /^(media\d*|c)\.tenor\.com$|^(media\d*|i)\.giphy\.com$/.test(u.hostname)); };
async function sendMediaLink(url) { const room = myRoom, { ok, data } = await api("/api/v2/fetch-media", { url }); if (myRoom !== room) return; socket.emit("message", ok ? { type: data.type, media: data.media, mediaName: data.name } : { type: "text", text: url }); }
async function loadGifs(q) {
  const grid = $("gifGrid");
  if (isMediaLink(q) && myRoom && !isSecret(myRoom)) { $("gifSearch").value = ""; gifPanel.classList.add("hidden"); return sendMediaLink(q); }
  const res = await fetch("/api/gif?q=" + encodeURIComponent(q));
  const d = await res.json(); $("gifNote").classList.toggle("hidden", !d.nokey); grid.innerHTML = "";
  (d.results || []).forEach((g) => { const img = new Image(); img.src = g.preview; img.className = "gif-item"; img.loading = "lazy"; img.onclick = () => { if (myRoom) socket.emit("message", { type: "gif", media: g.url, mediaName: "gif" }); gifPanel.classList.add("hidden"); }; grid.appendChild(img); });
}
document.addEventListener("click", (e) => { if (!gifPanel.contains(e.target) && e.target !== $("gifBtn") && !e.target.closest("#composerMore")) gifPanel.classList.add("hidden"); });

// ---------- Stickers ----------
// A sticker is an image the user saved under a name. Sending one is an ordinary
// message with type "sticker"; the panel below is just a launcher. Favourites are
// keyed by media URL, so you can star one somebody else sent you.
let stickers = { mine: [], favs: [] };   // cache, refreshed when the tab opens
let stickerTab = "recent";
let recentStk = []; try { recentStk = JSON.parse(localStorage.getItem("dialog_recent_stk") || "[]") || []; } catch {}
function pushRecentSticker(s) {
  recentStk = [{ media: s.media, name: s.name || "" }, ...recentStk.filter((x) => x.media !== s.media)].slice(0, 16);
  try { localStorage.setItem("dialog_recent_stk", JSON.stringify(recentStk)); } catch { recentStk = recentStk.slice(0, 4); try { localStorage.setItem("dialog_recent_stk", JSON.stringify(recentStk)); } catch {} }
}

function isFavSticker(media) { return stickers.favs.some((s) => s.media === media); }

async function loadStickers() {
  const { ok, data } = await api("/api/stickers", null, "GET");
  if (ok) stickers = { mine: data.mine || [], favs: data.favs || [] };
  renderStickers();
}

function renderStickers() {
  const grid = $("stickerGrid"), note = $("stickerNote");
  const list = stickerTab === "mine" ? stickers.mine : stickerTab === "recent" ? recentStk : stickers.favs;
  picker.querySelectorAll(".stk-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === stickerTab));
  grid.innerHTML = "";
  if (!list.length) {
    note.textContent = t(stickerTab === "mine" ? "stk_none_mine" : stickerTab === "recent" ? "stk_none_recent" : "stk_none_favs");
    note.classList.remove("hidden");
    return;
  }
  note.classList.add("hidden");
  for (const s of list) {
    const cell = document.createElement("div");
    cell.className = "stk-cell";
    cell.title = s.name || "";
    const img = new Image();
    img.src = s.media; img.loading = "lazy"; img.alt = s.name || "";
    img.onclick = () => sendSticker(s);
    cell.appendChild(img);
    // In Mine: star it into Favourites, or delete it. In Favourites: un-star.
    if (stickerTab === "mine") {
      const star = document.createElement("button");
      const faved = isFavSticker(s.media);
      star.className = "stk-star" + (faved ? " on" : "");
      star.title = t(faved ? "stk_fav_del" : "stk_fav_add");
      star.textContent = faved ? "★" : "☆";
      star.onclick = async (ev) => {
        ev.stopPropagation();
        await toggleFavSticker(s.media, s.name);
        renderStickers();
      };
      cell.appendChild(star);
    }
    const del = document.createElement("button");
    del.className = "stk-del";
    del.title = t(stickerTab === "mine" ? "stk_delete" : "stk_fav_del");
    del.textContent = "✕";
    del.onclick = async (ev) => {
      ev.stopPropagation();
      if (stickerTab === "mine") await api("/api/stickers/" + s.id, null, "DELETE");
      else await api("/api/stickers/fav", { media: s.media, on: false });
      loadStickers();
    };
    cell.appendChild(del);
    grid.appendChild(cell);
  }
}

function sendSticker(s) {
  if (myRoom) pushRecentSticker(s);
  // Close either way — leaving the panel open on a no-op chat reads as a broken tap.
  if (myRoom) socket.emit("message", { type: "sticker", media: s.media, mediaName: s.name || "sticker" });
  picker.classList.add("hidden");
}

picker.querySelectorAll(".stk-tab").forEach((b) => {
  b.onclick = (e) => { e.stopPropagation(); stickerTab = b.dataset.tab; renderStickers(); };
});
$("stkAdd").onclick = (e) => { e.stopPropagation(); $("stickerFile").click(); };

// Create: reuse the image editor so the sticker is cropped square and downscaled
// before it ever leaves the browser.
$("stickerFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  const dataUrl = await editImage(f, { shape: "square", sizes: [128, 256, 512], size: 256, label: t("stk_create") });
  if (!dataUrl) return;
  const name = (await askText(t("stk_name"), f.name.replace(/\.[^.]+$/, "").slice(0, 40))) || "sticker";
  const { ok, data } = await api("/api/stickers", { media: dataUrl, name });
  if (!ok) return notify(data && data.error === "sticker_limit" ? t("stk_limit", { cap: data.cap }) : t("err_generic"));
  notify(t("stk_created"));
  stickerTab = "mine";
  loadStickers();
});

async function toggleFavSticker(media, name) {
  const on = !isFavSticker(media);
  const { ok } = await api("/api/stickers/fav", { media, name, on });
  if (!ok) return notify(t("err_generic"));
  notify(t(on ? "stk_faved" : "stk_unfaved"));
  if (on) stickers.favs.unshift({ media, name: name || null });
  else stickers.favs = stickers.favs.filter((s) => s.media !== media);
}

// Mobile composer more dropdown
const moreBtn = $("moreBtn");
const moreDropdown = $("composerMore");
if (moreBtn && moreDropdown) {
  moreBtn.onclick = (e) => { e.stopPropagation(); moreDropdown.classList.toggle("hidden"); };
  moreDropdown.querySelectorAll(".cm-item").forEach((item) => {
    item.onclick = () => {
      moreDropdown.classList.add("hidden");
      const action = item.dataset.action;
      if (action === "emoji") $("emojiBtn").click();
      else if (action === "gif") $("gifBtn").click();
      else if (action === "attach") $("fileInput").click();
    };
  });
  document.addEventListener("click", (e) => { if (!moreDropdown.contains(e.target) && e.target !== moreBtn) moreDropdown.classList.add("hidden"); });
}

// ====================== ЗВОНКИ (LiveKit SFU — надёжно через медиа-сервер) ======================
const call = { active: false, room: null, roomKey: null, roomTitle: "", kind: "", minimized: false, micOn: true, camOn: false, sharing: false, ns: true, deaf: false, micWasOn: true, audioInId: null, audioOutId: null, camId: null, peers: null, localStream: null, videoTrack: null };
const audioEls = new Map(); // identity -> <audio> (голос участника / микрофон)
const screenAudioEls = new Map(); // identity -> <audio> (звук демонстрации экрана, отдельно от микрофона)
const activeCalls = new Map(); // roomKey -> {count, logins} — где сейчас идёт звонок
// "Phone" = a narrow viewport OR a short-and-touch one, so a phone rotated to
// landscape (wide but short, coarse pointer) keeps the mobile layout instead of
// snapping to the desktop split. Kept in sync with the CSS breakpoints.
const PHONE_MQ = "(max-width: 720px), (max-height: 500px) and (pointer: coarse)";
const isMobile = () => matchMedia(PHONE_MQ).matches;
const vGrid = $("videoGrid"); // кешируем — выживает при переносе в окно поп-аута

function lkTile(identity) { return "p-" + identity.replace(/[^a-zA-Z0-9_]/g, ""); }
function ensureTile(identity, name, isMe) {
  const id = isMe ? "me" : lkTile(identity);
  let tile = $("tile-" + id);
  if (!tile) {
    tile = document.createElement("div"); tile.id = "tile-" + id; tile.className = "tile show-avatar" + (isMe ? " me" : "");
    tile.dataset.identity = identity;
    tile.innerHTML = `<video autoplay playsinline ${isMe ? "muted" : ""}></video>` +
      `<div class="tile-avatar" data-login="${isMe ? profile.login : identity}"><img src="${avaUrl(identity)}" data-fallback="hide"><span>${initials(name)}</span></div>` +
      `<div class="tile-name"><span class="tile-who" data-profile="${escapeHtml(isMe ? profile.login : identity)}" role="button" tabindex="0">${escapeHtml(name)}</span></div>` +
      `<button class="tile-expand" title="${t("t_window")}" aria-label="${t("t_window")}">${window.ICON.expand}</button>` +
      (isMe ? "" : `<div class="tile-ctrl"><button class="tctrl-mute" title="${t("mute_user")}">${window.ICON.volume}</button><input class="tctrl-vol" type="range" min="0" max="1" step="0.05" value="1" title="${t("volume")}"></div>`);
    vGrid.appendChild(tile);
    if (!isMe) wireTileControls(tile, identity);
    if (vGrid.classList.contains("has-focus")) relocateNewTile(tile);
  }
  applyTileOrder(); updateCallCount(); scheduleFsLayout(); return tile;
}
// Громкость/мут конкретного участника (локально, через LiveKit setVolume).
// Persisted by login → the level/mute you set for someone carries across every future call.
const tileVol = new Map(); // identity -> {vol, muted}
function loadCallVol() { try { return JSON.parse(localStorage.getItem("dialog_call_vol") || "{}") || {}; } catch { return {}; } }
function persistedVolState(identity) { const s = loadCallVol()[identity]; return s && typeof s === "object" ? { vol: typeof s.vol === "number" ? s.vol : 1, muted: !!s.muted } : { vol: 1, muted: false }; }
function saveCallVolFor(identity, st) { try { const all = loadCallVol(); all[identity] = { vol: st.vol, muted: st.muted }; localStorage.setItem("dialog_call_vol", JSON.stringify(all)); } catch {} }
function volStateFor(identity) { let st = tileVol.get(identity); if (!st) { st = persistedVolState(identity); tileVol.set(identity, st); } return st; }
function wireTileControls(tile, identity) {
  const muteBtn = tile.querySelector(".tctrl-mute"), vol = tile.querySelector(".tctrl-vol");
  const st = volStateFor(identity);
  const apply = () => {
    const a = audioEls.get(identity); if (a) a.volume = st.muted ? 0 : Math.min(1, st.vol);   // P2P: element gain
    const p = call.room && (call.room.remoteParticipants?.get?.(identity) || call.room.getParticipantByIdentity?.(identity)); if (p && p.setVolume) try { p.setVolume(st.muted ? 0 : st.vol); } catch {} // legacy
  };
  vol.value = st.vol;
  muteBtn.innerHTML = st.muted ? window.ICON.volumeMute : window.ICON.volume; muteBtn.classList.toggle("muted", st.muted);
  vol.oninput = () => { st.vol = parseFloat(vol.value); if (st.muted) { st.muted = false; muteBtn.innerHTML = window.ICON.volume; muteBtn.classList.remove("muted"); } apply(); saveCallVolFor(identity, st); };
  muteBtn.onclick = () => { st.muted = !st.muted; muteBtn.innerHTML = st.muted ? window.ICON.volumeMute : window.ICON.volume; muteBtn.classList.toggle("muted", st.muted); apply(); saveCallVolFor(identity, st); };
  apply();
}
// ---------- Stream volume popup (right-click / long-press on tile) ----------
let streamVolPopup;
function openStreamVolPopup(tile, identity, e) {
  if (identity === profile.login) return;
  if (!streamVolPopup) {
    streamVolPopup = document.createElement("div");
    streamVolPopup.id = "streamVolPopup";
    streamVolPopup.className = "chat-menu stream-vol-popup hidden";
    streamVolPopup.innerHTML =
      `<button id="svpMute">${window.ICON.volume}</button>` +
      `<input id="svpVol" type="range" min="0" max="1" step="0.05" value="1">` +
      `<span class="svp-label" id="svpName">${escapeHtml(tile.querySelector(".tile-name")?.textContent?.trim() || "")}</span>` +
      `<div class="svp-mod hidden" id="svpMod">` +
        `<button class="svp-mod-btn" id="svpForceMute">🔇 <span data-i18n="mod_force_mute">Mute for all</span></button>` +
        `<button class="svp-mod-btn" id="svpMuteAll">🔕 <span data-i18n="mod_mute_all">Mute everyone</span></button>` +
        `<button class="svp-mod-btn danger" id="svpKick">⛔ <span data-i18n="mod_kick">Remove from call</span></button>` +
      `</div>`;
    document.body.appendChild(streamVolPopup);
    $("svpForceMute").onclick = () => { const id = streamVolPopup._identity; if (id) socket.emit("call-mod", { action: "mute", target: id }); streamVolPopup.classList.add("hidden"); };
    $("svpMuteAll").onclick = () => { socket.emit("call-mod", { action: "mute-all" }); streamVolPopup.classList.add("hidden"); };
    $("svpKick").onclick = () => { const id = streamVolPopup._identity; if (id) socket.emit("call-mod", { action: "kick", target: id }); streamVolPopup.classList.add("hidden"); };
    $("svpMute").onclick = () => {
      const id = streamVolPopup._identity;
      if (!id) return;
      const st = tileVol.get(id);
      if (!st) return;
      st.muted = !st.muted;
      $("svpMute").innerHTML = st.muted ? window.ICON.volumeMute : window.ICON.volume;
      $("svpMute").classList.toggle("muted", st.muted);
      $("svpVol").disabled = st.muted;
      applyTileVol(id); saveCallVolFor(id, st);
    };
    $("svpVol").oninput = () => {
      const id = streamVolPopup._identity;
      if (!id) return;
      const st = tileVol.get(id);
      if (!st) return;
      st.vol = parseFloat($("svpVol").value);
      if (st.muted) {
        st.muted = false;
        $("svpMute").innerHTML = window.ICON.volume;
        $("svpMute").classList.remove("muted");
        $("svpVol").disabled = false;
      }
      applyTileVol(id); saveCallVolFor(id, st);
    };
  }
  const st = volStateFor(identity);
  $("svpMute").innerHTML = st.muted ? window.ICON.volumeMute : window.ICON.volume;
  $("svpMute").classList.toggle("muted", st.muted);
  $("svpVol").value = st.vol;
  $("svpVol").disabled = st.muted;
  $("svpName").textContent = tile.querySelector(".tile-name")?.textContent?.trim() || "";
  streamVolPopup._identity = identity;
  const svpMod = $("svpMod"); if (svpMod) svpMod.classList.toggle("hidden", !(call.active && curKind === "group" && groupOwner));
  streamVolPopup.classList.remove("hidden");
  streamVolPopup._openedAt = Date.now();
  requestAnimationFrame(() => {
    const mw = zw(streamVolPopup) || 180, mh = zh(streamVolPopup) || 80;
    streamVolPopup.style.left = zpos(Math.max(8, Math.min(e.clientX, innerWidth - mw - 8))) + "px";
    streamVolPopup.style.top = zpos(Math.max(8, Math.min(e.clientY - 10, innerHeight - mh - 8))) + "px";
  });
}
function applyTileVol(identity) {
  const st = tileVol.get(identity);
  if (!st) return;
  const a = audioEls.get(identity); if (a) a.volume = st.muted ? 0 : Math.min(1, st.vol);   // P2P: element gain
  const p = call.room && (call.room.remoteParticipants?.get?.(identity) || call.room.getParticipantByIdentity?.(identity));
  if (p && p.setVolume) try { p.setVolume(st.muted ? 0 : st.vol); } catch {}
}

function removeParticipant(identity) {
  const id = lkTile(identity); removeTileCava(id); removeTile(id); removeTile("screen-" + id);
  const a = audioEls.get(identity); if (a) { a.srcObject = null; a.remove(); audioEls.delete(identity); }
  const sa = screenAudioEls.get(identity); if (sa) { sa.srcObject = null; sa.remove(); screenAudioEls.delete(identity); }
  updateCallCount();
}
function removeTile(id) {
  const t = $("tile-" + id); if (!t) return;
  const wasFocused = t.classList.contains("focused");
  // Someone leaving fades and shrinks out instead of blinking away. The id comes off first, so
  // a quick re-join builds a fresh tile rather than finding this one mid-exit. Spotlight and
  // fullscreen relayout around the tile synchronously, so those still remove it on the spot.
  if (!wasFocused && t.animate && !motionOff() && !$("callStage").classList.contains("fs-call")) {
    t.removeAttribute("id"); t.classList.add("tile-leaving");
    const gone = () => t.remove();
    t.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.92)" }],
      { duration: 170, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" }).finished.then(gone, gone);
    return;
  }
  t.remove();
  if (wasFocused) { vzUnbind(); dissolveStrip(); vGrid.classList.remove("has-focus"); }
  scheduleFsLayout();
}
function setTileAvatar(id, show) { const t = $("tile-" + id); if (t) t.classList.toggle("show-avatar", show); }
// Свой self-view: всегда чистим <video>.srcObject перед attach, иначе на повторном
// включении камеры остаётся "мёртвая" дорожка и локально превью не видно (см. detach выше).
function attachLocalCamera(track) {
  const tile = ensureTile(profile.login, myName, true);
  const v = tile.querySelector("video");
  if (v) { v.srcObject = null; try { track.attach(v); } catch {} }
  setTileAvatar("me", false);
}
function addScreenTile(id, name, mediaTrack) {
  let tile = $("tile-screen-" + id);
  if (!tile) {
    const identity = id === "me" ? profile.login : id;
    tile = document.createElement("div"); tile.id = "tile-screen-" + id; tile.className = "tile screen";
    tile.dataset.identity = identity;
    tile.innerHTML =
      `<video autoplay playsinline ${id === "me" ? "muted" : ""}></video>` +
      `<div class="tile-name">🖥 ${escapeHtml(name)}</div>` +
      `<button class="tile-expand" title="${t("t_window")}" aria-label="${t("t_window")}">${window.ICON.expand}</button>` +
      (id === "me" ? "" : `<div class="tile-ctrl"><button class="tctrl-mute" title="${t("mute_user")}">${window.ICON.volume}</button><input class="tctrl-vol" type="range" min="0" max="1" step="0.05" value="1" title="${t("volume")}"></div>`);
    vGrid.appendChild(tile);
    if (id !== "me") wireTileControls(tile, identity);
    // Clicks are handled by the delegated handler on vGrid (zoom / spotlight).
    if (vGrid.classList.contains("has-focus")) relocateNewTile(tile);
  }
  const v = tile.querySelector("video");
  // LiveKit tracks had .attach(); P2P hands us a raw MediaStreamTrack (or a MediaStream).
  if (mediaTrack) {
    if (typeof mediaTrack.attach === "function") mediaTrack.attach(v);
    else v.srcObject = (typeof MediaStream !== "undefined" && mediaTrack instanceof MediaStream) ? mediaTrack : new MediaStream([mediaTrack]);
  }
  v.play().catch(() => {});
  scheduleFsLayout();
}
// Spotlight: show one stream big, everyone else in a strip under it.
// In fullscreen the non-focused tiles are moved into a dedicated .faces-strip
// (so it can be a single centered, horizontally-scrollable row); focusTile(null)
// dissolves the strip and returns to the balanced grid.
function dissolveStrip() {
  const s = vGrid.querySelector(":scope > .faces-strip");
  if (s) { while (s.firstChild) vGrid.appendChild(s.firstChild); s.remove(); }
}
function buildStrip() {
  dissolveStrip();
  const s = document.createElement("div"); s.className = "faces-strip";
  vGrid.appendChild(s);
  vGrid.querySelectorAll(":scope > .tile:not(.focused)").forEach((t) => s.appendChild(t));
}
// A tile that appeared while a stream is spotlighted belongs in the strip.
function relocateNewTile(tile) {
  const s = vGrid.querySelector(":scope > .faces-strip");
  if (s && !tile.classList.contains("focused")) s.appendChild(tile);
}
function focusTile(tile) {
  dissolveStrip();
  vGrid.querySelectorAll(".tile.focused").forEach((t) => t.classList.remove("focused"));
  const fs = vGrid.classList.contains("fs");
  if (tile) {
    tile.classList.add("focused"); vGrid.classList.add("has-focus");
    vzBind(tile);
    if (fs) { buildStrip(); showGridHint(); }
  } else {
    vzUnbind();
    vGrid.classList.remove("has-focus");
  }
  scheduleFsLayout();   // spotlight on → the gallery steps aside; off → it re-forms
}

// ── Pinch / wheel zoom on the spotlighted stream ────────────────────────────
// The #1 phone gripe was that you could spotlight a webcam but not zoom into it.
// While a tile is focused we bind a small zoom controller to its <video>: a
// two-finger pinch (touch) or the mouse wheel (desktop) zooms 1×–5× anchored on
// the focal point, one finger / a mouse drag pans once zoomed, and double-tap or
// the ⟲ chip snaps back to 1×. All state is per-focus and cleared on unbind, so
// leaving the spotlight always returns a clean, untransformed video.
const vZoom = { tile: null, video: null, chip: null, scale: 1, x: 0, y: 0, pts: new Map(), pinch: null, drag: null, moved: 0 };
function vzActive() { return Date.now() - vZoom.moved < 350; }   // a recent pan/pinch, so ignore the click
function vzClamp() {
  const el = vZoom.tile; if (!el) return;
  const mx = Math.max(0, (vZoom.scale - 1) * el.clientWidth / 2);
  const my = Math.max(0, (vZoom.scale - 1) * el.clientHeight / 2);
  vZoom.x = Math.max(-mx, Math.min(mx, vZoom.x));
  vZoom.y = Math.max(-my, Math.min(my, vZoom.y));
}
function vzApply() {
  const v = vZoom.video; if (!v) return;
  vzClamp();
  const mir = vZoom.tile.classList.contains("me") ? " scaleX(-1)" : "";
  const zoomed = vZoom.scale > 1.01;
  v.style.transform = (zoomed || vZoom.x || vZoom.y)
    ? `translate(${vZoom.x.toFixed(1)}px, ${vZoom.y.toFixed(1)}px) scale(${vZoom.scale.toFixed(3)})${mir}`
    : "";   // clean base transform (CSS reapplies the self-view mirror)
  vZoom.tile.classList.toggle("zoomed", zoomed);
  if (vZoom.chip) { vZoom.chip.firstChild.textContent = zoomed ? vZoom.scale.toFixed(1).replace(/\.0$/, "") + "×" : ""; vZoom.chip.classList.toggle("show", zoomed); }
}
// Zoom toward a focal point (client coords) so a pinch feels anchored under the fingers.
function vzSet(scale, cx, cy) {
  const prev = vZoom.scale, next = Math.max(1, Math.min(5, scale));
  if (Math.abs(next - prev) < 0.001) return;
  if (cx != null && vZoom.tile) {
    const r = vZoom.tile.getBoundingClientRect();
    const ox = cx - r.left - r.width / 2 - vZoom.x;
    const oy = cy - r.top - r.height / 2 - vZoom.y;
    vZoom.x -= ox * (next / prev - 1);
    vZoom.y -= oy * (next / prev - 1);
  }
  vZoom.scale = next;
  if (next === 1) { vZoom.x = 0; vZoom.y = 0; }
  vzApply();
}
function vzReset() { vZoom.scale = 1; vZoom.x = 0; vZoom.y = 0; vzApply(); }
function vzDown(e) {
  vZoom.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { vZoom.video.setPointerCapture(e.pointerId); } catch {}
  if (vZoom.pts.size === 2) {
    const [a, b] = [...vZoom.pts.values()];
    vZoom.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: vZoom.scale, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
    vZoom.drag = null;
  } else if (vZoom.scale > 1.01) {
    vZoom.drag = { x: e.clientX - vZoom.x, y: e.clientY - vZoom.y };
  }
}
function vzMove(e) {
  if (!vZoom.pts.has(e.pointerId)) return;
  vZoom.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (vZoom.pinch && vZoom.pts.size === 2) {
    const [a, b] = [...vZoom.pts.values()];
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    vZoom.x += cx - vZoom.pinch.cx; vZoom.y += cy - vZoom.pinch.cy;   // two-finger pan
    vZoom.pinch.cx = cx; vZoom.pinch.cy = cy;
    vZoom.moved = Date.now();
    vzSet(vZoom.pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / vZoom.pinch.d, cx, cy);
  } else if (vZoom.drag) {
    vZoom.x = e.clientX - vZoom.drag.x; vZoom.y = e.clientY - vZoom.drag.y;
    vZoom.moved = Date.now(); vzApply();
  }
}
function vzUp(e) {
  vZoom.pts.delete(e.pointerId);
  if (vZoom.pts.size < 2) vZoom.pinch = null;
  if (!vZoom.pts.size) vZoom.drag = null;
}
function vzWheel(e) { e.preventDefault(); vZoom.moved = Date.now(); vzSet(vZoom.scale * (e.deltaY < 0 ? 1.18 : 1 / 1.18), e.clientX, e.clientY); }
function vzBind(tile) {
  vzUnbind();
  const v = tile && tile.querySelector("video");
  if (!v) return;
  vZoom.tile = tile; vZoom.video = v;
  v.addEventListener("pointerdown", vzDown);
  v.addEventListener("pointermove", vzMove);
  v.addEventListener("pointerup", vzUp);
  v.addEventListener("pointercancel", vzUp);
  v.addEventListener("wheel", vzWheel, { passive: false });
  const chip = document.createElement("button");
  chip.className = "vz-chip"; chip.type = "button"; chip.title = t("reset_zoom") || "Reset zoom";
  chip.appendChild(document.createTextNode(""));   // zoom-level label; the ⟲ glyph is a CSS ::after
  chip.onclick = (ev) => { ev.stopPropagation(); vzReset(); };
  tile.appendChild(chip);
  vZoom.chip = chip;
}
function vzUnbind() {
  const v = vZoom.video;
  if (v) {
    v.removeEventListener("pointerdown", vzDown);
    v.removeEventListener("pointermove", vzMove);
    v.removeEventListener("pointerup", vzUp);
    v.removeEventListener("pointercancel", vzUp);
    v.removeEventListener("wheel", vzWheel);
    v.style.transform = "";   // CSS reapplies the .me mirror (or nothing) for the base state
  }
  if (vZoom.chip) vZoom.chip.remove();
  if (vZoom.tile) vZoom.tile.classList.remove("zoomed");
  vZoom.tile = null; vZoom.video = null; vZoom.chip = null;
  vZoom.scale = 1; vZoom.x = 0; vZoom.y = 0; vZoom.pinch = null; vZoom.drag = null; vZoom.pts.clear();
}

// Balanced, rectangular fullscreen grid (Discord-style): compute the column
// count + tile width that maximises tile size for 16:9 rectangles that fit the
// stage, so tiles are never stretched into tall portrait columns.
// One gallery layout for the docked stage AND fullscreen (phones use their own layouts).
// Every tile is the same 16:9 box whether it shows video or an avatar, sized to the largest
// grid that fits the space — so a camera turning on or off never changes anyone's tile, and
// tiles are never cropped by the stage or hidden under the controls. Recomputed whenever the
// stage resizes (ResizeObserver) or someone joins/leaves.
let fsLayoutRaf = 0;
function scheduleFsLayout() { cancelAnimationFrame(fsLayoutRaf); fsLayoutRaf = requestAnimationFrame(layoutFsTiles); }
function layoutFsTiles() {
  const st = $("callStage");
  const off = !call.active || st.classList.contains("hidden") || st.classList.contains("wa-call")
    || vGrid.classList.contains("pip-grid") || vGrid.classList.contains("has-focus");
  vGrid.classList.toggle("gal", !off);
  syncBarFit();
  if (off) return;
  const tiles = vGrid.querySelectorAll(":scope > .tile:not(.tile-leaving)");
  const n = tiles.length; if (!n) return;
  const cs = getComputedStyle(vGrid);
  const W = vGrid.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const H = vGrid.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  if (W <= 0 || H <= 0) return;
  const gap = parseFloat(cs.columnGap) || 10, ratio = 16 / 9;
  let best = { w: 0, h: 0, cols: 1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cw = (W - gap * (cols - 1)) / cols, ch = (H - gap * (rows - 1)) / rows;
    let w = cw, h = w / ratio;
    if (h > ch) { h = ch; w = h * ratio; }
    if (w > best.w + 0.5) best = { w, h, cols };
  }
  // A lone tile doesn't need to fill a huge monitor edge to edge.
  const cap = n === 1 ? Math.min(best.w, 960) : best.w;
  vGrid.style.setProperty("--fs-cols", best.cols);
  vGrid.style.setProperty("--g-tw", Math.floor(cap) + "px");
  vGrid.style.setProperty("--g-th", Math.floor(cap / ratio) + "px");
  vGrid.style.setProperty("--fs-tw", Math.floor(cap) + "px");
}
// The control row must always fit on one line, whatever the window size. Measured, not guessed:
// first everything inline; if that overflows, the secondary group goes behind ⋮; if it STILL
// overflows (a narrow dock, a small phone), buttons fold into ⋮ one by one, least needed first.
// Mic, ⋮ and hang-up never fold. Each folded button keeps a comment marker for its way home.
const FOLD_ORDER = ["pipBtn", "shareScreen", "expandBtn", "toggleFaces", "toggleCam"];
const foldHome = new Map();   // id -> comment node marking its slot in the bar
function unfoldAll() {
  for (const [id, mark] of foldHome) { const b = $(id); if (b && mark.parentNode) mark.parentNode.insertBefore(b, mark); if (b) b.classList.remove("folded"); }
}
function syncBarFit() {
  const st = $("callStage"), bar = st && st.querySelector(".call-bar"), row = bar && bar.querySelector(".call-actions");
  if (!row || st.classList.contains("hidden")) return;
  if ($("callMore") && $("callMore").classList.contains("open")) setCallMore(false);
  // Sum of what the buttons need vs the room there is. (Not scrollWidth: every button's hover
  // tooltip is an absolutely-positioned pill that pokes out sideways and counts as overflow.)
  const px = (el, k) => parseFloat(getComputedStyle(el)[k]) || 0;
  const fits = () => {
    const items = [];
    for (const c of row.children) {
      if (getComputedStyle(c).display === "contents") items.push(...c.children); else items.push(c);
    }
    const shown = items.filter((e) => getComputedStyle(e).display !== "none" && e.getBoundingClientRect().width > 0);
    const need = shown.reduce((a, e) => a + e.getBoundingClientRect().width, 0) + px(row, "columnGap") * Math.max(0, shown.length - 1) + px(row, "paddingLeft") + px(row, "paddingRight");
    let room = bar.clientWidth - px(bar, "paddingLeft") - px(bar, "paddingRight");
    if (st.classList.contains("fs-call")) {   // floating bar shrink-wraps: its room is the screen
      const meta = bar.querySelector(".call-meta");
      room = st.clientWidth * 0.96 - px(bar, "paddingLeft") - px(bar, "paddingRight") - (meta ? meta.getBoundingClientRect().width + px(bar, "columnGap") : 0);
    }
    return need <= room + 1;
  };
  unfoldAll();
  st.classList.remove("cs-narrow", "cs-folding");
  if (!isMobile() && fits()) { st.style.setProperty("--bar-h", bar.offsetHeight + "px"); return; }
  if (!isMobile()) st.classList.add("cs-narrow");
  const more = $("callMore");
  for (const id of FOLD_ORDER) {
    if (fits()) break;
    const b = $(id); if (!b || !b.offsetParent || !more) continue;   // hidden ones take no room anyway
    if (!foldHome.has(id)) foldHome.set(id, document.createComment(id));
    b.parentNode.insertBefore(foldHome.get(id), b);
    more.insertBefore(b, more.firstChild); b.classList.add("folded");
    st.classList.add("cs-folding");
  }
  st.style.setProperty("--bar-h", bar.offsetHeight + "px");
}
if (window.ResizeObserver) new ResizeObserver(() => syncBarFit()).observe($("callStage"));
if (window.ResizeObserver) new ResizeObserver(() => scheduleFsLayout()).observe(vGrid);
// The list's bottom bar mirrors the composer's height so their top lines form one straight seam.
if (window.ResizeObserver) new ResizeObserver(() => {
  const h = $("composer").offsetHeight; if (h) document.querySelector(".app").style.setProperty("--composer-h", h + "px");
}).observe($("composer"));

// Small, auto-fading hint telling the user how to leave the spotlight.
function showGridHint() {
  const st = callStageEl(); if (!st) return;
  let h = st.querySelector(".fs-hint");
  if (!h) { h = document.createElement("div"); h.className = "fs-hint"; st.appendChild(h); }
  h.textContent = matchMedia("(pointer: coarse)").matches
    ? (t("fs_zoom_hint") || "Pinch to zoom · drag to pan · double-tap to exit")
    : (t("fs_dblclick_hint") || "Double-click the stream to return to the grid");
  h.classList.add("show");
  clearTimeout(h._t); h._t = setTimeout(() => h.classList.remove("show"), 3200);
}
function updateCallCount() { $("callCount").textContent = vGrid.querySelectorAll(".tile:not(.screen):not(.tile-leaving)").length; if (typeof syncWa === "function") syncWa(); }
function updateCallStatus() {
  renderMcBar();
  const el = $("callStatus"); if (!el) return;
  if (!call.active) { el.textContent = ""; el.className = "call-status"; return; }
  let s;
  if (call.peers && call.peers.size) {                 // P2P: derive from peer connection states
    const states = [...call.peers.values()].map((m) => m.pc && m.pc.connectionState);
    const allDead = [...call.peers.values()].every((m) => m.unreachable);
    if (states.some((x) => x === "connected")) s = "connected";
    else if (allDead) s = "unreachable";                // every leg gave up — say so, don't spin
    else if (states.some((x) => x === "failed" || x === "disconnected")) s = "reconnecting";
    else s = "connecting";
  } else if (call.room) { s = call.room.state; }        // legacy LiveKit
  else { s = call.declinedBy !== undefined ? "declined" : "waiting"; }   // alone, waiting (or they said no for now)
  const map = { connecting: "call_connecting", connected: "call_connected", reconnecting: "call_disconnected", disconnected: "call_disconnected", waiting: "call_waiting", unreachable: "call_unreachable", declined: "call_declined_status" };
  el.textContent = t(map[s] || "call_waiting");
  el.className = "call-status " + (s === "connected" ? "ok" : s === "reconnecting" || s === "disconnected" ? "bad" : "");
}

function attachTrack(track, pub, participant) {
  const identity = participant.identity, name = participant.name || identity;
  ensureTile(identity, name, false); // тайл участника есть всегда (даже только с аудио)
  if (track.kind === "video") {
    if (pub.source === "screen_share") { addScreenTile(lkTile(identity), name, track); }
    else { const tile = ensureTile(identity, name, false); track.attach(tile.querySelector("video")); setTileAvatar(lkTile(identity), false); }
  } else if (track.kind === "audio") {
    if (pub.source === "screen_share_audio") {
      // Screen-share audio plays on its OWN element so it never overwrites the
      // participant's microphone audio (both are kind:"audio").
      let sa = screenAudioEls.get(identity);
      if (!sa) { sa = document.createElement("audio"); sa.autoplay = true; document.body.appendChild(sa); screenAudioEls.set(identity, sa); }
      track.attach(sa); applySinkId(sa); sa.muted = call.deaf;
    } else {
      let a = audioEls.get(identity); if (!a) { a = document.createElement("audio"); a.autoplay = true; document.body.appendChild(a); audioEls.set(identity, a); }
      track.attach(a); applySinkId(a); a.muted = call.deaf;
      setMicIndicator(lkTile(identity), pub.isMuted);
      try { addTileCava(lkTile(identity), track.mediaStreamTrack); } catch {}
    }
  }
}
function detachTrack(track, pub, participant) {
  const identity = participant.identity;
  if (track.kind === "video") { if (pub.source === "screen_share") removeTile("screen-" + lkTile(identity)); else { track.detach(); setTileAvatar(lkTile(identity), true); } }
  else if (track.kind === "audio") {
    track.detach();
    if (pub.source === "screen_share_audio") { const sa = screenAudioEls.get(identity); if (sa) { sa.srcObject = null; sa.remove(); screenAudioEls.delete(identity); } }
    else removeTileCava(lkTile(identity));
  }
}
// ---------- Per-tile voice visualizer (Cava-style bars, Batch 6) ----------
// One AnalyserNode per participant's mic track; a single RAF draws bottom-anchored
// frequency bars on each tile's canvas. Toggle in Settings → Appearances.
const cavaNodes = new Map(); // tileId -> { analyser, data, canvas, src }
let cavaLoopRaf = 0;
const callVizOn = () => localStorage.getItem("dialog_ap_callviz") !== "off";
function addTileCava(tileId, mst) {
  if (!mst) return; const ctx = ensureAudioCtx(); if (!ctx) return;
  removeTileCava(tileId);
  let src; try { src = ctx.createMediaStreamSource(new MediaStream([mst])); } catch { return; }
  const analyser = ctx.createAnalyser(); analyser.fftSize = 64; analyser.smoothingTimeConstant = 0.75; src.connect(analyser);
  const tile = $("tile-" + tileId); if (!tile) { try { src.disconnect(); } catch {} return; }
  let canvas = tile.querySelector(".tile-cava");
  if (!canvas) { canvas = document.createElement("canvas"); canvas.className = "tile-cava"; canvas.setAttribute("aria-hidden", "true"); tile.appendChild(canvas); }
  cavaNodes.set(tileId, { analyser, data: new Uint8Array(analyser.frequencyBinCount), canvas, src, quietAt: -1e9, live: false });
  startCavaLoop();
}
function removeTileCava(tileId) {
  const n = cavaNodes.get(tileId); if (!n) return;
  try { n.src.disconnect(); n.analyser.disconnect(); } catch {}
  if (n.canvas) n.canvas.remove();
  cavaNodes.delete(tileId);
}
function clearAllCava() { [...cavaNodes.keys()].forEach(removeTileCava); cancelAnimationFrame(cavaLoopRaf); cavaLoopRaf = 0; }
function startCavaLoop() {
  if (cavaLoopRaf) return;
  let last = 0, sampled = -1e9, accent = "#00ff5a";
  const tick = (now) => {
    if (!call.active || !cavaNodes.size) { cavaLoopRaf = 0; return; }
    cavaLoopRaf = requestAnimationFrame(tick);
    if (document.hidden || now - last < 32) return;   // ~30fps is plenty for level bars
    last = now;
    // Style and layout are sampled about once a second, not every frame: getComputedStyle and
    // clientWidth each force a recalc, and interleaved with the class writes below they turned
    // every frame into a layout thrash for the whole call.
    if (now - sampled > 1000) {
      sampled = now;
      accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-400").trim() || "#00ff5a";
      cavaNodes.forEach((n) => { if (n.canvas) { n.w = n.canvas.clientWidth; n.h = n.canvas.clientHeight; } });
    }
    const show = callVizOn();
    cavaNodes.forEach((n) => {
      const c = n.canvas; if (!c) return;
      n.analyser.getByteFrequencyData(n.data);
      const N = n.data.length; let sum = 0;
      for (let i = 0; i < N; i++) sum += n.data[i];
      if (!show) { if (c.style.display !== "none") c.style.display = "none"; }
      else {
        if (c.style.display === "none") { c.style.display = ""; sampled = -1e9; }
        if (n.w && (c.width !== n.w || c.height !== n.h)) { c.width = n.w; c.height = n.h; }
        const cx = c.getContext("2d"), w = c.width, h = c.height, bw = w / N;
        if (cx) {
          cx.clearRect(0, 0, w, h); cx.fillStyle = accent;
          for (let i = 0; i < N; i++) { const bh = Math.max(2, (n.data[i] / 255) * h * 0.9); cx.fillRect(i * bw + bw * 0.18, h - bh, bw * 0.64, bh); }
        }
      }
      // Speaking ring (drives both .cava-live and .speaking, for every tile incl. your own).
      // A 300ms hold bridges the gaps between syllables, so the ring stays on through a
      // sentence instead of strobing — every flip restarted its pulse animation and repainted
      // the tile's glow.
      const loud = sum / N / 255 > 0.05;
      if (loud) n.quietAt = 0; else if (!n.quietAt) n.quietAt = now;
      const live = loud || now - n.quietAt < 300;
      if (live !== n.live) {
        n.live = live;
        const tile = c.parentElement;
        if (tile) { tile.classList.toggle("cava-live", live); tile.classList.toggle("speaking", live); }
      }
    });
  };
  cavaLoopRaf = requestAnimationFrame(tick);
}

function wireRoom(room, LK) {
  const E = LK.RoomEvent;
  room.on(E.TrackSubscribed, attachTrack);
  room.on(E.TrackUnsubscribed, detachTrack);
  room.on(E.ParticipantConnected, (p) => { ensureTile(p.identity, p.name || p.identity, false); sfx.join(); });
  room.on(E.ParticipantDisconnected, (p) => { removeParticipant(p.identity); sfx.leave(); });
  room.on(E.ActiveSpeakersChanged, (speakers) => {
    const ids = new Set(speakers.map((s) => s.isLocal ? "me" : lkTile(s.identity)));
    vGrid.querySelectorAll(".tile:not(.screen)").forEach((tl) => tl.classList.toggle("speaking", ids.has(tl.id.replace("tile-", ""))));
  });
  room.on(E.LocalTrackPublished, (pub) => {
    if (pub.track.kind === "video") {
      if (pub.source === "screen_share") addScreenTile("me", myName + " " + t("you_suffix"), pub.track);
      else attachLocalCamera(pub.track);
    } else if (pub.track.kind === "audio" && pub.source !== "screen_share_audio") {
      try { addTileCava("me", pub.track.mediaStreamTrack); } catch {}
    }
  });
  room.on(E.LocalTrackUnpublished, (pub) => {
    if (pub.source === "screen_share") removeTile("screen-me");
    else if (pub.track && pub.track.kind === "video") {
      // ВАЖНО: отцепляем дорожку от своего <video>, иначе на нём остаётся "мёртвый"
      // srcObject — и при повторном включении камеры локальный self-view не появляется
      // (приватность: другие видят камеру, а ты — нет). Удалёнными так и делается (detachTrack).
      try { pub.track.detach(); } catch {}
      setTileAvatar("me", true);
    }
  });
  // Индикатор «микрофон выключен» у участников
  room.on(E.TrackMuted, (pub, p) => { if (pub.kind === "audio") setMicIndicator(p.isLocal ? "me" : lkTile(p.identity), true); });
  room.on(E.TrackUnmuted, (pub, p) => { if (pub.kind === "audio") setMicIndicator(p.isLocal ? "me" : lkTile(p.identity), false); });
  room.on(E.ConnectionStateChanged, updateCallStatus);
  room.on(E.ConnectionQualityChanged, (quality, p) => setTileNet(p.isLocal ? "me" : lkTile(p.identity), quality));
  room.on(E.DataReceived, (payload, p) => {
    let d; try { d = JSON.parse(new TextDecoder().decode(payload)); } catch { return; }
    const tileId = p && p.identity ? lkTile(p.identity) : null; if (!tileId) return;
    if (d.t === "rx" && d.e) floatEmoji(tileId, String(d.e).slice(0, 8));
  });
  room.on(E.Disconnected, () => { if (call.active) endCall(); });
}
function setMicIndicator(tileId, muted) {
  const tile = $("tile-" + tileId); if (!tile) return;
  let ind = tile.querySelector(".tile-mic");
  if (muted) { if (!ind) { ind = document.createElement("div"); ind.className = "tile-mic"; ind.innerHTML = window.ICON.micOff; tile.appendChild(ind); } }
  else if (ind) ind.remove();
}
// Per-participant connection-quality dot (green/amber/red) from LiveKit ConnectionQuality.
function setTileNet(tileId, quality) {
  const tile = $("tile-" + tileId); if (!tile) return;
  let ind = tile.querySelector(".tile-net");
  if (!ind) { ind = document.createElement("div"); ind.className = "tile-net"; tile.appendChild(ind); }
  const q = String(quality || "unknown");
  const lvl = q === "excellent" || q === "good" ? "good" : q === "poor" ? "bad" : "unknown";
  ind.className = "tile-net net-" + lvl;
  ind.title = t(lvl === "good" ? "net_good" : lvl === "bad" ? "net_poor" : "net_unknown");
}
// Call keyboard shortcuts (only during a call, never while typing): M mic · V camera · D deafen · S screen.
document.addEventListener("keydown", (e) => {
  if (!call.active || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const el = e.target, tag = (el.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || (el && el.isContentEditable)) return;
  const btn = { m: "toggleMic", v: "toggleCam", d: "toggleDeafen", s: "shareScreen" }[e.key.toLowerCase()];
  if (btn) { e.preventDefault(); const b = $(btn); if (b) b.click(); }
});

// ---------- In-call reactions (broadcast over the LiveKit data channel) ----------
const RXN_EMOJIS = ["👍", "❤️", "😂", "🎉", "😮", "👏", "🔥", "🙏"];
function lkPublish(obj) { try { const lp = call.room && call.room.localParticipant; if (lp && lp.publishData) lp.publishData(new TextEncoder().encode(JSON.stringify(obj)), { reliable: true }); } catch {} }
function floatEmoji(tileId, emoji) {
  const tile = $("tile-" + tileId); if (!tile) return;
  const s = document.createElement("span"); s.className = "tile-reaction"; s.textContent = emoji;
  s.style.left = (12 + Math.random() * 60) + "%";
  tile.appendChild(s); setTimeout(() => s.remove(), 2200);
}
function sendReaction(emoji) { floatEmoji("me", emoji); lkPublish({ t: "rx", e: emoji }); }
let reactPop;
function openCallReactPicker(e) {
  if (!reactPop) {
    reactPop = document.createElement("div"); reactPop.className = "call-react-pop hidden"; document.body.appendChild(reactPop);
    reactPop.innerHTML = RXN_EMOJIS.map((em) => `<button type="button" class="crp-item">${em}</button>`).join("");
    reactPop.querySelectorAll(".crp-item").forEach((b) => { b.onclick = () => { sendReaction(b.textContent); reactPop.classList.add("hidden"); }; });
  }
  reactPop.classList.toggle("hidden");
  if (!reactPop.classList.contains("hidden")) {
    const r = $("reactBtn").getBoundingClientRect();
    reactPop.style.left = zpos(Math.max(8, Math.min(r.left + r.width / 2 - zw(reactPop) / 2, innerWidth - zw(reactPop) - 8))) + "px";
    reactPop.style.top = zpos((r.top - zh(reactPop) - 10)) + "px";
    reactPop._openedAt = Date.now();
  }
}
$("reactBtn") && ($("reactBtn").onclick = (e) => { e.stopPropagation(); openCallReactPicker(e); });
// Mobile call bar: ⋮ collapses the secondary controls into a dropdown.
// The ⋮ menu is authored inside the control pill (so it sits inline on desktop),
// but the pill's backdrop-filter CLIPS the mobile dropdown that overflows above it.
// Hoist it to <body> while open so it's viewport-fixed and unclipped, then put it
// back on close so the desktop inline layout is unchanged.
const callMoreHome = $("callMore") ? $("callMore").parentElement : null;
// Marks the menu's home slot: putting it back with appendChild dropped it AFTER the hang-up
// button, so React/Deafen drifted to the end of the row after the first open.
const callMoreAnchor = document.createComment("callMore");
if (callMoreHome) callMoreHome.insertBefore(callMoreAnchor, $("callMore"));
function setCallMore(open) {
  const m = $("callMore"); if (!m) return;
  // Hoist onto #callStage (not the filtered pill) so it's unclipped and viewport-
  // fixed, while still inheriting the call's button styling. Restore on close.
  if (open) { ($("callStage") || document.body).appendChild(m); m.classList.add("open"); }
  else { m.classList.remove("open"); if (callMoreHome && m.parentElement !== callMoreHome) callMoreHome.insertBefore(m, callMoreAnchor.nextSibling); }
}
$("callMoreBtn") && ($("callMoreBtn").onclick = (e) => { e.stopPropagation(); setCallMore(!$("callMore").classList.contains("open")); });
document.addEventListener("click", (e) => { const m = $("callMore"); if (m && m.classList.contains("open") && !m.contains(e.target) && e.target !== $("callMoreBtn")) setCallMore(false); });
document.addEventListener("click", (e) => { if (reactPop && !reactPop.classList.contains("hidden") && Date.now() - (reactPop._openedAt || 0) > 200 && !reactPop.contains(e.target) && e.target !== $("reactBtn")) reactPop.classList.add("hidden"); });

// Кнопка звонка: в звонке здесь → положить; идёт звонок здесь → войти; иначе начать/войти
$("startCallBtn").onclick = () => {
  if (!myRoom) return;
  if (call.active && call.roomKey === myRoom) { endCall(); return; }
  if (call.active && call.roomKey !== myRoom) endCall(); // выходим из звонка в другой комнате
  joinCall();
};
// Состояние звонка в комнате (для кнопки «войти» и боковой панели)
socket.on("call-state", ({ room, count, logins, locked, muteOnEntry }) => {
  if (count > 0) activeCalls.set(room, { count, logins }); else activeCalls.delete(room);
  // Keep a flat set of "who is in a call" for the friend-list filter.
  inCallLogins.clear();
  for (const c of activeCalls.values()) for (const l of (c.logins || [])) inCallLogins.add(l);
  if (call.active && room === call.roomKey) {   // reflect owner lock / mute-on-entry state on the toggles
    const lt = $("lockToggle"); if (lt) lt.classList.toggle("on", !!locked);
    const mt = $("moeToggle"); if (mt) mt.classList.toggle("on", !!muteOnEntry);
    p2pReconcile(logins);   // open/close P2P peer connections to match who's in the call
  }
  updateCallButton(); if (!$("infoPanel").classList.contains("hidden")) renderMembers();
});
socket.on("call-locked", () => notify(t("call_is_locked")));
function updateCallButton() {
  const btn = $("startCallBtn"); if (!btn) return;
  const inThis = call.active && call.roomKey === myRoom;
  const ongoing = !inThis && activeCalls.has(myRoom);
  btn.classList.toggle("in-call", inThis);
  btn.classList.toggle("join-call", ongoing);
  // «Групповой звонок» только в группах; в DM участников всего двое — просто «Звонок».
  const startLabel = curKind === "group" ? t("t_call") : t("call_dm");
  const tip = inThis ? t("t_hangup") : ongoing ? t("join_call") : startLabel;
  // The visible hover tooltip is the CSS [data-tip] pill (set once in setIcons),
  // so update BOTH it and the native title, else a DM still shows "Group call".
  btn.title = tip; btn.setAttribute("data-tip", tip);
  btn.innerHTML = inThis ? window.ICON.phoneOff : window.ICON.phone;
  const jb = $("callJoinBanner"); if (jb) jb.classList.toggle("hidden", !ongoing);   // in-chat "join the ongoing call" bar
}
$("callJoinBanner") && ($("callJoinBanner").onclick = () => { if (!call.active || call.roomKey !== myRoom) joinCall(); });
// Показ/сворачивание оверлея звонка в зависимости от просматриваемого чата и флага minimized
// Звонок = левая колонка переписки (ПК): сообщения адаптивно справа, не под звонком. Телефон — стек сверху.
function syncCallUI() {
  const stage = $("callStage"), vb = $("voiceBar"), pane = $("chatPane");
  if (!call.active) { stage.classList.add("hidden"); stage.classList.remove("fullscreen"); vb.classList.add("hidden"); pane.classList.remove("has-call"); renderMcBar(); $("hangupModal") && $("hangupModal").classList.add("hidden"); return; }
  const here = myRoom === call.roomKey;
  const showStage = here && !(isMobile() && call.minimized);
  stage.classList.toggle("hidden", !showStage);
  if (!here) { stage.classList.remove("fullscreen"); pane.classList.remove("fullscreen-call"); }
  pane.classList.toggle("has-call", showStage && !isMobile()); // ПК: звонок — колонка/полоса чата
  applyDock();
  // Мобильный «большой экран»: отдельных окон нет (телефоны их не поддерживают) —
  // показываем ту же красивую сетку .pip-grid прямо в полноэкранном стейдже, тап по
  // стриму разворачивает его (focusTile). На ПК в доке — обычная сетка.
  if (vGrid.parentElement === stage) vGrid.classList.toggle("pip-grid", isMobile() && showStage);
  vb.classList.toggle("hidden", showStage);
  updateVoiceBar();
  syncWa();
  renderMcBar();
}
// ---- Phone call bar (see #mcBar) ----
function mcPeerNames() { return call.peers ? [...call.peers.values()].filter((m) => !m.unreachable).map((m) => m.name).filter(Boolean) : []; }
// Android: keep the "on a call" notification current — who's in the call, call timer, mic state.
let _ncKey = "";
function pushNativeCall() {
  if (!(NATIVE && NATIVE.callUpdate)) return;
  if (!call.active) { _ncKey = ""; return; }
  const names = mcPeerNames();
  const title = names.length ? names.join(", ") : (call.roomTitle || t("call_dm"));
  const sub = (call.roomKey || "").startsWith("@grp:") && call.roomTitle ? call.roomTitle : "";
  const key = [title, sub, call.micOn, call.roomKey].join("|");
  if (key === _ncKey) return; _ncKey = key;
  try { NATIVE.callUpdate(title, sub, !!call.micOn, Number(_callStart) || Date.now(), call.roomKey || ""); } catch (e) {}
}
function renderMcBar() {
  pushNativeCall();
  const bar = $("mcBar"); if (!bar) return;
  const show = !!(call.active && isMobile() && $("callStage").classList.contains("hidden"));
  bar.classList.toggle("hidden", !show);
  document.body.classList.toggle("has-mcbar", show);
  if (!show) return;
  const names = mcPeerNames(), title = call.roomTitle || "";
  const group = (call.roomKey || "").startsWith("@grp:");
  $("mcWho").textContent = names.length ? names.join(", ") : title;
  $("mcWhere").textContent = group && names.length && title ? t("mc_in", { name: title }) : "";
  $("mcMic").innerHTML = window.ICON[call.micOn ? "mic" : "micOff"];
  $("mcMic").classList.toggle("off", !call.micOn);
  $("mcMic").setAttribute("aria-label", t(call.micOn ? "mute_mic" : "unmute_mic"));
  $("mcEnd").innerHTML = window.ICON.phoneOff;
  $("mcOpen").setAttribute("aria-label", t("mc_back"));
}
function askHangUp() {
  const names = mcPeerNames();
  $("hangupIco").innerHTML = window.ICON.phoneOff;
  $("hangupSub").textContent = t("hangup_sub", { name: names.length ? names.join(", ") : call.roomTitle || "" });
  $("hangupModal").classList.remove("hidden");
  $("hangupStay").focus();
}
$("mcOpen") && ($("mcOpen").onclick = () => { call.minimized = false; const c = chats.get(call.roomKey); if (c && myRoom !== call.roomKey) openChat(c); else if (myRoom !== call.roomKey && call.roomKey) openRoomByKey(call.roomKey, call.roomTitle); syncCallUI(); });
$("mcMic") && ($("mcMic").onclick = () => setMic(!call.micOn));
window.addEventListener("resize", () => { if (call.active) renderMcBar(); });
$("mcEnd") && ($("mcEnd").onclick = askHangUp);
$("hangupStay") && ($("hangupStay").onclick = () => $("hangupModal").classList.add("hidden"));
$("hangupQuit") && ($("hangupQuit").onclick = () => { $("hangupModal").classList.add("hidden"); endCall(); });
$("hangupModal") && $("hangupModal").addEventListener("click", (e) => { if (e.target === $("hangupModal")) $("hangupModal").classList.add("hidden"); });
function updateVoiceBar() {
  if (!call.active) return;
  $("vbInfo").querySelector(".vb-label").textContent = call.roomTitle || "";
  $("vbMic").innerHTML = window.ICON[call.micOn ? "mic" : "micOff"]; $("vbMic").classList.toggle("off", !call.micOn);
  $("vbDeafen").innerHTML = window.ICON[call.deaf ? "headphonesOff" : "headphones"]; $("vbDeafen").classList.toggle("off", call.deaf);
  $("vbHang").innerHTML = window.ICON.phoneOff;
}
$("vbInfo").onclick = () => { call.minimized = false; const c = chats.get(call.roomKey); if (c) openChat(c); else if (call.roomKey) openRoomByKey(call.roomKey, call.roomTitle); };
$("vbMic").onclick = () => setMic(!call.micOn);
$("vbDeafen").onclick = () => $("toggleDeafen").click();
$("vbHang").onclick = endCall;

// Док звонка: лево / право / верх — перетаскиванием грипа, сохраняется
let callDock = localStorage.getItem("dialog_dock") || "left";
function applyDock() {
  const p = $("chatPane"); p.classList.remove("dock-left", "dock-right", "dock-top"); p.classList.add("dock-" + callDock);
  const w = localStorage.getItem("dialog_callw"), h = localStorage.getItem("dialog_callh");
  if (w) p.style.setProperty("--call-w", w + "%"); if (h) p.style.setProperty("--call-h", h + "%");
}
// Ресайз панели звонка (тянуть внутренний край)
(function () {
  const rz = $("callResizer"), pane = $("chatPane"); let dr = false;
  rz.addEventListener("pointerdown", (e) => {
    dr = true; rz.classList.add("dragging"); document.body.classList.add("call-resizing");
    rz.setPointerCapture(e.pointerId); e.preventDefault();
  });
  rz.addEventListener("pointermove", (e) => {
    if (!dr) return; const r = pane.getBoundingClientRect();
    if (callDock === "top") {
      // Measure from the CALL's own top, not the pane's — the chat header sits
      // above the call in dock-top, so pane.top would overstate the height.
      const cs = $("callStage").getBoundingClientRect();
      let v = Math.max(15, Math.min(75, (e.clientY - cs.top) / r.height * 100));
      pane.style.setProperty("--call-h", v + "%"); localStorage.setItem("dialog_callh", v.toFixed(1));
    }
    else { let v = callDock === "right" ? (r.right - e.clientX) / r.width * 100 : (e.clientX - r.left) / r.width * 100; v = Math.max(22, Math.min(70, v)); pane.style.setProperty("--call-w", v + "%"); localStorage.setItem("dialog_callw", v.toFixed(1)); }
  });
  const stopResize = () => { dr = false; rz.classList.remove("dragging"); document.body.classList.remove("call-resizing"); };
  rz.addEventListener("pointerup", stopResize);
  rz.addEventListener("pointercancel", stopResize);
})();
$("minBtn").onclick = () => { call.minimized = true; syncCallUI(); };
(function () {
  const grip = $("callGrip"), pane = $("chatPane"); let hint = null, dragging = false;
  const zoneAt = (x, y) => { const r = pane.getBoundingClientRect(); if ((y - r.top) / r.height < 0.28) return "top"; return (x - r.left) / r.width < 0.5 ? "left" : "right"; };
  function showHint(zone) {
    if (!hint) { hint = document.createElement("div"); hint.className = "dock-hint"; pane.appendChild(hint); }
    let s = { left: "8px", right: "auto", top: "8px", bottom: "auto", width: "calc(34% - 16px)", height: "calc(100% - 16px)" };
    if (zone === "right") { s.left = "auto"; s.right = "8px"; }
    if (zone === "top") { s = { left: "8px", right: "8px", top: "8px", bottom: "auto", width: "auto", height: "40%" }; }
    Object.assign(hint.style, s); hint.classList.add("show");
  }
  grip.addEventListener("pointerdown", (e) => { dragging = true; grip.setPointerCapture(e.pointerId); showHint(callDock); });
  grip.addEventListener("pointermove", (e) => { if (dragging) showHint(zoneAt(e.clientX, e.clientY)); });
  grip.addEventListener("pointerup", (e) => { if (!dragging) return; dragging = false; if (hint) hint.classList.remove("show"); callDock = zoneAt(e.clientX, e.clientY); localStorage.setItem("dialog_dock", callDock); applyDock(); });
})();
// ============ Custom P2P WebRTC calling (replaces LiveKit Cloud) ============
// No media server: browsers connect directly, signalling (SDP/ICE) is relayed over Socket.IO,
// NAT traversal via /api/ice (STUN + Metered TURN). Peers are keyed by login; mesh for groups.
let p2pIce = null, p2pIceExp = 0;
async function p2pGetIce(force) {
  if (!force && p2pIce && Date.now() < p2pIceExp) return p2pIce;
  try { const { ok, data } = await api("/api/ice", null, "GET"); if (ok && data && Array.isArray(data.iceServers) && data.iceServers.length) { p2pIce = data.iceServers; p2pIceExp = Date.now() + 600e3; return p2pIce; } } catch {}
  return p2pIce || [{ urls: "stun:stun.l.google.com:19302" }];
}
function p2pNameFor(login) {
  const c = chats.get(activeKey); if (c && c.type === "dm" && c.login === login) return c.name;
  const m = (groupMembers || []).find((x) => x.login === login); if (m) return m.name;
  return login;
}
function p2pBroadcast(data) { if (call.peers) for (const login of call.peers.keys()) socket.emit("rtc-signal", { to: login, data }); }
// Synchronous (ICE is pre-warmed in joinCall) so two rapid call-state events can't double-create.
function p2pEnsurePeer(login, name) {
  if (!call.active || !call.peers || login === profile.login) return null;
  let m = call.peers.get(login);
  if (m) { if (name) m.name = name; return m; }
  const pc = new RTCPeerConnection({ iceServers: p2pIce || [{ urls: "stun:stun.l.google.com:19302" }], iceCandidatePoolSize: 4, bundlePolicy: "max-bundle", rtcpMuxPolicy: "require" });
  m = { pc, makingOffer: false, ignoreOffer: false, polite: profile.login > login, name: name || p2pNameFor(login), candQueue: [], restartT: 0 };
  call.peers.set(login, m);
  ensureTile(login, m.name, false);
  stopRingback();
  if (Date.now() - (call.joinedAt || 0) > 1500) sfx.join();
  if (call.localStream) for (const track of call.localStream.getTracks()) { try { pc.addTrack(track, call.localStream); } catch {} }
  // Already sharing when they joined → publish the screen to them as well.
  if (call.screenStream) { p2pAttachScreen(m); socket.emit("rtc-signal", { to: login, data: { screen: call.screenStream.id } }); }
  if (rnnOn && call._rnn && call._rnn.processed) { const s = pc.getSenders().find((x) => x.track && x.track.kind === "audio"); if (s) s.replaceTrack(call._rnn.processed).catch(() => {}); }
  pc.onicecandidate = ({ candidate }) => { if (candidate) socket.emit("rtc-signal", { to: login, data: { candidate } }); };
  pc.onnegotiationneeded = async () => {
    try { m.makingOffer = true; await pc.setLocalDescription(); socket.emit("rtc-signal", { to: login, data: { description: pc.localDescription } }); }
    catch (e) { console.log("nego", e.message); } finally { m.makingOffer = false; }
  };
  pc.oniceconnectionstatechange = () => {
    const s = pc.iceConnectionState;
    if (s === "failed") { m.fails = (m.fails || 0) + 1; p2pRestartPeer(login); p2pCheckStuck(login); }  // hard failure → restart ICE now
    else if (s === "disconnected") p2pScheduleRestart(login);  // transient blip → wait, then restart if it doesn't recover
    else if (s === "connected" || s === "completed") { clearTimeout(m.restartT); m.restartT = 0; m.fails = 0; p2pClearStuck(login); }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") { m.fails = (m.fails || 0) + 1; p2pRestartPeer(login); p2pCheckStuck(login); }
    else if (pc.connectionState === "connected") { clearTimeout(m.restartT); m.restartT = 0; m.fails = 0; p2pClearStuck(login); }
    updateCallStatus();   // "connecting" → "Connected" once media is flowing
  };
  // A peer that never connects used to sit on "Connecting…" forever. Give the ICE restarts a
  // fair run, then say plainly that this leg isn't coming up (TURN refused, both sides behind
  // symmetric NAT, network blocking UDP) instead of pretending we're still trying.
  m.stuckT = setTimeout(() => {
    const st = pc.connectionState;
    if (call.active && st !== "connected" && st !== "closed") p2pMarkUnreachable(login);
  }, 25000);
  pc.ontrack = (e) => p2pOnTrack(login, m, e);
  return m;
}
// Three failed ICE restarts on one leg means this pair can't reach each other — stop spinning.
function p2pCheckStuck(login) {
  const m = call.peers && call.peers.get(login);
  if (m && (m.fails || 0) >= 3) p2pMarkUnreachable(login);
}
function p2pMarkUnreachable(login) {
  const m = call.peers && call.peers.get(login); if (!m || m.unreachable) return;
  m.unreachable = true;
  const tile = $("tile-" + lkTile(login));
  if (tile) tile.classList.add("peer-failed");
  notify(t("call_peer_unreachable", { name: m.name || login }));
  updateCallStatus();
}
function p2pClearStuck(login) {
  const m = call.peers && call.peers.get(login); if (!m) return;
  clearTimeout(m.stuckT); m.stuckT = 0;
  if (m.unreachable) { m.unreachable = false; const tile = $("tile-" + lkTile(login)); if (tile) tile.classList.remove("peer-failed"); updateCallStatus(); }
}
// Transient "disconnected" is often momentary — give it 3s to recover on its own before restarting.
function p2pScheduleRestart(login) {
  const m = call.peers && call.peers.get(login); if (!m || m.restartT) return;
  m.restartT = setTimeout(() => { m.restartT = 0; const s = m.pc.iceConnectionState; if (s !== "connected" && s !== "completed" && s !== "closed") p2pRestartPeer(login); }, 3000);
}
// Re-fetch fresh TURN credentials and restart ICE (re-gathers candidates + a fresh offer). Both
// peers may fire this on a drop; perfect-negotiation resolves the resulting offer glare.
async function p2pRestartPeer(login) {
  const m = call.peers && call.peers.get(login); if (!m || !call.active) return;
  clearTimeout(m.restartT); m.restartT = 0;
  const pc = m.pc, s = pc.iceConnectionState;
  if (s === "connected" || s === "completed" || s === "closed") return;
  try {
    const ice = await p2pGetIce(true);
    try { pc.setConfiguration({ iceServers: ice, iceCandidatePoolSize: 4, bundlePolicy: "max-bundle", rtcpMuxPolicy: "require" }); } catch {}
    if (pc.restartIce) pc.restartIce();
    else if (pc.signalingState === "stable") { m.makingOffer = true; await pc.setLocalDescription(await pc.createOffer({ iceRestart: true })); socket.emit("rtc-signal", { to: login, data: { description: pc.localDescription } }); m.makingOffer = false; }
  } catch (e) { console.log("ice-restart", e.message); }
}
function p2pOnTrack(login, m, e) {
  const stream = e.streams[0]; if (!stream) return;
  // Remember what came from which stream: the "this one is a screen" signal may land after
  // the track itself, and then we promote it (see p2pOnScreenSignal).
  if (e.track.kind === "video") { (m.videoByStream = m.videoByStream || new Map()).set(stream.id, e.track); }
  else { (m.audioByStream = m.audioByStream || new Map()).set(stream.id, e.track); }
  if (m.screenStreamId && stream.id === m.screenStreamId) {
    if (e.track.kind === "video") {
      addScreenTile(login, m.name, e.track);
      e.track.onended = () => removeTile("screen-" + lkTile(login));
    } else p2pPlayScreenAudio(login, e.track);
    return;
  }
  if (e.track.kind === "video") {
    const tile = ensureTile(login, m.name, false);
    const v = tile.querySelector("video"); if (v) v.srcObject = stream;
    const showVid = () => setTileAvatar(lkTile(login), false);
    const showAva = () => setTileAvatar(lkTile(login), true);   // peer turned camera off → their track mutes
    e.track.muted ? showAva() : showVid();
    e.track.onunmute = showVid; e.track.onmute = showAva; e.track.onended = showAva;
  } else {
    let a = audioEls.get(login);
    if (!a) { a = document.createElement("audio"); a.autoplay = true; document.body.appendChild(a); audioEls.set(login, a); }
    a.srcObject = stream; applySinkId(a); a.muted = call.deaf;
    const st = volStateFor(login); try { a.volume = st.muted ? 0 : Math.min(1, st.vol); } catch {}
    try { addTileCava(lkTile(login), e.track); } catch {}
  }
}
async function p2pOnSignal({ from, fromName, data }) {
  if (!call.active || !from || !data) return;
  if (call.iceWait) { await call.iceWait; if (!call.active) return; }   // build peers with TURN available
  const m = p2pEnsurePeer(from, fromName); if (!m) return;
  if (data.mic !== undefined) { setMicIndicator(lkTile(from), !data.mic); return; }  // remote mute indicator
  if (data.screen) { p2pOnScreenSignal(from, data.screen); return; }
  if (data.screenOff) { p2pOnScreenOff(from); return; }
  const pc = m.pc;
  try {
    if (data.description) {
      const desc = data.description;
      const collision = desc.type === "offer" && (m.makingOffer || pc.signalingState !== "stable");
      m.ignoreOffer = !m.polite && collision;
      if (m.ignoreOffer) return;
      await pc.setRemoteDescription(desc);
      // Flush candidates that arrived before the remote description was ready (else they're lost).
      if (m.candQueue && m.candQueue.length) { const q = m.candQueue.splice(0); for (const c of q) { try { await pc.addIceCandidate(c); } catch {} } }
      if (desc.type === "offer") { await pc.setLocalDescription(); socket.emit("rtc-signal", { to: from, data: { description: pc.localDescription } }); }
    } else if (data.candidate) {
      if (!pc.remoteDescription || !pc.remoteDescription.type) { (m.candQueue = m.candQueue || []).push(data.candidate); }   // queue until remote desc is set
      else { try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!m.ignoreOffer) console.log("ice", e.message); } }
    }
  } catch (e) { console.log("rtc-signal", e.message); }
}
socket.on("rtc-signal", p2pOnSignal);
function p2pClosePeer(login) {
  const _m = call.peers && call.peers.get(login); if (_m) clearTimeout(_m.stuckT);
  p2pOnScreenOff(login);
  const m = call.peers && call.peers.get(login); if (!m) return;
  clearTimeout(m.restartT);
  try { m.pc.close(); } catch {}
  call.peers.delete(login); removeParticipant(login); updateCallStatus();
  if (call.active) sfx.leave();
}
function p2pLeaveAll() {
  micUnwatch(); micAsk++;
  if (call.peers) { for (const m of call.peers.values()) { clearTimeout(m.restartT); try { m.pc.close(); } catch {} } call.peers.clear(); }
  if (call._rnn) { try { call._rnn.node.disconnect(); } catch {} try { call._rnn.src.disconnect(); } catch {} call._rnn = null; }
  call._rawMic = null;
  if (call.localStream) { for (const tk of call.localStream.getTracks()) { tk.onended = null; try { tk.stop(); } catch {} } call.localStream = null; }
}
// Establish/tear down peer connections to match who's in the call room (from call-state).
function p2pReconcile(logins) {
  if (!call.active || !call.peers) return;
  if (call.iceWait) { call.iceWait.then(() => p2pReconcile(logins)); return; }
  const want = new Set((logins || []).filter((l) => l !== profile.login));
  for (const l of want) p2pEnsurePeer(l, p2pNameFor(l));
  for (const l of [...call.peers.keys()]) if (!want.has(l)) p2pClosePeer(l);
}

// ---- The microphone (js/mic.js, shared with the new design): opens one that really hears, follows
// unplugged and changed devices, and says what's wrong. If the file can't load, the plain way stays.
const micLib = import("/js/mic.js").then((m) => m.microphones({ audioCtx: ensureAudioCtx, desktop: !!window.dialogDesktop, android: !!window.Android })).catch(() => null);
const micId = () => (call.audioInId && call.audioInId !== "default" ? call.audioInId : "");
let micUnwatch = () => {}, micGroup, micAsk = 0, micDevT = 0;
async function micOpen(extra) {
  const lib = await micLib; if (lib) return lib.openMic(micId(), extra);
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true, ...extra, ...(micId() ? { deviceId: { ideal: micId() } } : {}) } });
}
async function micWhy(e) { const lib = await micLib; return lib ? t(lib.micError(e)) : t("err_media") + (e.message || ""); }
async function micMind(track) {
  micUnwatch(); micGroup = track.getSettings().groupId; track.onended = () => setTimeout(micFollow, 600);
  const lib = await micLib; if (!lib || !call.active || !call.localStream || call.localStream.getAudioTracks()[0] !== track) return;
  micUnwatch(); micUnwatch = lib.watchMic(track, micId(), {
    found(st, id, other) { if (other) notify(t("mic_switched", { name: lib.micName(st.getAudioTracks()[0]) })); micSwap(st); },
    others: () => !!document.querySelector("#callStage .tile.speaking:not(#tile-me)"),
    silent() { notify(t("mic_silent", { name: lib.micName(track) || t("mic_device") })); },
  });
}
async function micSwap(stream) {
  const tr = stream.getAudioTracks()[0], old = call.localStream.getAudioTracks()[0], senders = audioSenders(); tr.enabled = call.micOn;
  if (call._rnn) { try { call._rnn.node.disconnect(); } catch {} try { call._rnn.src.disconnect(); } catch {} call._rnn = null; }
  call._rawMic = null;
  if (old) { old.onended = null; call.localStream.removeTrack(old); old.stop(); }
  call.localStream.addTrack(tr); try { addTileCava("me", tr); } catch {}
  micMind(tr); populateDevices();
  await Promise.all(senders.map((s) => s.replaceTrack(tr).catch(() => {})));
  if (rnnOn) await applyRnnoise(true);
}
async function micRenew() {
  if (!call.active || !call.localStream) return;
  const n = ++micAsk; let st; try { st = await micOpen(); } catch (e) { const why = await micWhy(e); if (n === micAsk && call.active) notify(why); return; }
  if (n !== micAsk || !call.active || !call.localStream) { st.getTracks().forEach((x) => x.stop()); return; }
  await micSwap(st);
}
async function micFollow() {
  const lib = await micLib, tr = call.localStream && call.localStream.getAudioTracks()[0]; if (!lib || !call.active || !tr) return;
  const d = await lib.wanted(micId()); if (tr.readyState === "ended" || (d && d.groupId && micGroup && d.groupId !== micGroup)) await micRenew();
}
if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener("devicechange", () => { clearTimeout(micDevT); micDevT = setTimeout(micFollow, 900); });
async function micPick(id) { call.audioInId = id; saveDevicePrefs(); const lib = await micLib; if (lib) await lib.picked(micId()); await micRenew(); }

async function joinCall() {
  if (call.active || call.joining) return;
  ensureAudioCtx();
  // Pin the room now: the mic prompt can take a while, and the user may open another chat
  // meanwhile — the call must still go to the chat it was started from.
  const room = myRoom, title = curTitle, kind = curKind;
  if (!room) return;
  call.joining = true;
  let stream;
  // TURN credentials load in the background. The ring no longer waits for them (that fetch
  // goes out to Metered and could hold the ring back by a second); instead, building a peer
  // connection waits for them (call.iceWait — see p2pReconcile / p2pOnSignal), which in
  // practice is long done by the time a human has tapped Accept.
  call.iceWait = p2pGetIce().catch(() => {}).then(() => { call.iceWait = null; });
  try { stream = await micOpen(); }
  catch (e) { call.joining = false; alert(await micWhy(e)); return; }
  call.joining = false;
  call.localStream = stream; call.peers = new Map();
  call.active = true; call.room = null; call.roomKey = room; call.roomTitle = title; call.minimized = false; call.kind = kind;
  delete call.declinedBy;
  // Ring first — everything below is local UI. The room is named explicitly: the server's
  // idea of "the chat you're in" can lag a quick chat switch, and a call-join against the
  // wrong (or no) room was silently dropped — nobody rang.
  socket.emit("call-join", { title, room });
  startCallMatrix(); startPing();
  $("startCallBtn").classList.add("in-call"); hideToast(); syncCallUI(); updateCallStatus(); sfx.start(); startCallTimer();
  applySpeaker(); // restore the saved loudspeaker/earpiece route (native mobile only)
  if (NATIVE && NATIVE.callStarted) { try { NATIVE.callStarted(kind === "group" ? t("t_call") : t("call_dm"), title || ""); } catch (e) {} }
  ensureTile(profile.login, myName + " " + t("you_suffix"), true); setTileAvatar("me", true);
  // Your own mic feeds the same visualiser as everyone else's.
  try { const mt = stream.getAudioTracks()[0]; if (mt) addTileCava("me", mt); } catch {}
  call.micOn = true; call.camOn = false; call.sharing = false; call.ns = true;
  $("toggleMic").classList.remove("off"); $("toggleCam").classList.add("off"); $("shareScreen").classList.remove("active"); 
  $("toggleMic").innerHTML = window.ICON.mic; $("toggleCam").innerHTML = window.ICON.cameraOff;
  $("flipCam") && $("flipCam").classList.add("hidden"); // camera starts off
  populateDevices(); startKeepAlive(); updateCallStatus(); updateCallButton();
  $("toggleDeafen").classList.remove("off"); $("toggleDeafen").innerHTML = window.ICON.headphones;
  dismissNotif(room);
  if (pttOn) setMic(false);   // push-to-talk: start muted, hold Space to talk
  micMind(stream.getAudioTracks()[0]);
  syncCallOwnerUI();
  if (rnnOn) applyRnnoise(true);   // opt-in strong noise cancel
  call.joinedAt = Date.now(); scheduleRingback();
  // A call-state may have landed while the stage was being built — connect to whoever's there.
  const known = activeCalls.get(room); if (known) p2pReconcile(known.logins);
}
function endCall() {
  hideToast(); stopRingtone(); stopRingback();
  exitPipIfAny(); // close the OS picture-in-picture window if one is open
  if (isCallFullscreen()) exitCallFullscreen(); // tear down native/overlay fullscreen
  const wasActive = call.active;
  if (call.active) socket.emit("call-leave");
  reactPop && reactPop.classList.add("hidden");
  p2pLeaveAll();   // close all P2P peer connections + stop local media
  if (call.room) { try { call.room.disconnect(); } catch {} call.room = null; }
  clearAllCava();
  for (const a of audioEls.values()) { try { a.srcObject = null; a.remove(); } catch {} } audioEls.clear();
  for (const a of screenAudioEls.values()) { try { a.srcObject = null; a.remove(); } catch {} } screenAudioEls.clear();
  vGrid.innerHTML = ""; vGrid.classList.remove("pip-grid", "has-focus"); // сброс мобильного большого экрана
  // Slide the call stage back out of bounds before hiding it (see .call-closing).
  // The grid column is dropped only after the animation so it doesn't snap away.
  (function () {
    const st = $("callStage");
    if (st.classList.contains("hidden") || st.classList.contains("fs-call")) {
      st.classList.add("hidden"); $("chatPane").classList.remove("has-call", "fullscreen-call"); return;
    }
    st.classList.add("call-closing");
    setTimeout(() => {
      st.classList.remove("call-closing"); st.classList.add("hidden");
      $("chatPane").classList.remove("has-call", "fullscreen-call");
    }, 260);
  })();
  $("callStage").classList.remove("fullscreen"); $("voiceBar").classList.add("hidden"); $("hangupModal") && $("hangupModal").classList.add("hidden");
  $("startCallBtn").classList.remove("in-call");
  Object.assign(call, { active: false, sharing: false, micOn: true, camOn: false, ns: true, deaf: false, micWasOn: true, roomKey: null, minimized: false });
  tileOrder.length = 0; waSwapped = false; renderMcBar();   // after call.active = false
  delete call.declinedBy;
  if (call.screenStream) { for (const tr of call.screenStream.getTracks()) { try { tr.stop(); } catch {} } call.screenStream = null; }
  screenTrack = null; screenAudioTrack = null; closeScreenModal(); // демонстрация экрана: сброс при выходе из звонка
  krispNode = null; stopCallMatrix();
  $("toggleMic").classList.remove("off"); $("toggleCam").classList.remove("off"); $("toggleDeafen").classList.remove("off"); $("shareScreen").classList.remove("active");  $("micDropdown").classList.remove("open");
  $("toggleMic").innerHTML = window.ICON.mic; $("toggleCam").innerHTML = window.ICON.camera; $("toggleDeafen").innerHTML = window.ICON.headphones; $("callStatus").textContent = "";
  stopKeepAlive(); updateCallButton(); stopCallTimer();
  if (NATIVE && NATIVE.callEnded) { try { NATIVE.callEnded(); } catch (e) {} }
  if (wasActive) sfx.end();
  try { window.dispatchEvent(new CustomEvent("dialog-call-ended")); } catch {}
  stopPing();
}
// ---- In-app update prompt (Android app) ----
// On launch (and every 3 hours while the app stays open) compare the installed version with the
// latest release. "Not now" just closes it — it comes back next time, so it keeps reminding.
const verParts = (v) => String(v || "0").split(".").map((n) => parseInt(n, 10) || 0);
const verNewer = (a, b) => { const x = verParts(a), y = verParts(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
let updInfo = null, updBusy = false;
async function checkForUpdate() {
  if (!(NATIVE && NATIVE.appVersion && NATIVE.installUpdate) || updBusy || !token) return;
  let cur = ""; try { if (NATIVE.autoUpdates && NATIVE.autoUpdates()) return; cur = String(NATIVE.appVersion()); } catch { return; }
  try {
    const r = await fetch("/api/app-version", { cache: "no-store" }); const j = await r.json();
    if (!j.version || !j.apk || !verNewer(j.version, cur)) return;
    updInfo = { ...j, cur }; showUpdatePrompt();
  } catch {}
}
function showUpdatePrompt() {
  if (!updInfo) return;
  $("updIco").innerHTML = window.ICON.download || "⤓";
  $("updSub").textContent = t("upd_sub", { v: updInfo.version, cur: updInfo.cur });
  $("updBar").classList.add("hidden"); $("updYes").disabled = false;
}
window.__dialogUpdate = function (state, pct) {
  const sub = $("updSub"), bar = $("updBar");
  if (state === "downloading") { updBusy = true; $("updYes").disabled = true; bar.classList.remove("hidden"); $("updFill").style.width = pct + "%"; sub.textContent = t("upd_downloading", { p: pct }); }
  else if (state === "installing") { sub.textContent = t("upd_installing"); setTimeout(() => { updBusy = false; $("updYes").disabled = false; }, 4000); }
  else if (state === "needperm") { updBusy = false; sub.textContent = t("upd_perm"); }
  else { updBusy = false; $("updYes").disabled = false; bar.classList.add("hidden"); sub.textContent = t("upd_error"); }
};
$("updYes") && ($("updYes").onclick = () => { if (updInfo && !updBusy) { try { NATIVE.installUpdate(updInfo.apk); } catch { window.__dialogUpdate("error", 0); } } });
$("updNo") && ($("updNo").onclick = () => { if (!updBusy) $("updateModal").classList.add("hidden"); });
setInterval(() => { if ($("updateModal").classList.contains("hidden")) checkForUpdate(); }, 3 * 3600000);
// ---- Picture-in-Picture (Android) ----
// A tiny window can't hold the chat UI, so the page swaps to #pipOverlay: the other person's
// video (or their avatar when the camera is off), their name and the call time. No buttons.
let _pipT = 0;
window.__dialogPip = function (on) {
  const ov = $("pipOverlay"); if (!ov) return;
  clearInterval(_pipT);
  if (!on || !call.active) { ov.classList.add("hidden"); document.body.classList.remove("pip-mode"); const v = $("pipVideo"); if (v) v.srcObject = null; return; }
  const tiles = [...vGrid.querySelectorAll(".tile:not(.me):not(.tile-leaving)")];
  const tile = tiles.find((x) => x.classList.contains("screen")) || tiles.find((x) => !x.classList.contains("show-avatar")) || tiles[0];
  const vid = $("pipVideo"), src = tile && tile.querySelector("video");
  const hasVideo = !!(tile && !tile.classList.contains("show-avatar") && src && src.srcObject);
  vid.srcObject = hasVideo ? src.srcObject : null; if (hasVideo) vid.play().catch(() => {});
  vid.style.display = hasVideo ? "block" : "none";
  const login = tile ? (tile.dataset.identity || "") : "", name = (tile && tile.querySelector(".tile-name")?.textContent.trim()) || call.roomTitle || "";
  $("pipAva").style.display = hasVideo ? "none" : "grid";
  $("pipAva").innerHTML = (login ? `<img src="${avaUrl(login)}" data-fallback="remove">` : "") + `<span>${escapeHtml(initials(name))}</span>`;
  $("pipName").textContent = name;
  const tick = () => { const s = Math.floor((Date.now() - (_callStart || Date.now())) / 1000); $("pipTime").textContent = String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); };
  tick(); _pipT = setInterval(tick, 1000);
  document.body.classList.add("pip-mode"); ov.classList.remove("hidden");
};
// ---- Mobile call header: live duration timer ----
let _callTimer = null, _callStart = 0;
function startCallTimer() {
  _callStart = Date.now();
  const title = $("cmhTitle"); if (title) title.textContent = call.roomTitle || curTitle || (curKind === "group" ? t("t_call") : t("call_dm"));
  const tick = () => {
    const s = Math.floor((Date.now() - _callStart) / 1000);
    const mm = String(Math.floor(s / 60)).padStart(2, "0"), ss = String(s % 60).padStart(2, "0");
    const el = $("callTimer"); if (el) el.textContent = mm + ":" + ss;
    const mt = $("mcTime"); if (mt) mt.textContent = mm + ":" + ss;
  };
  tick(); clearInterval(_callTimer); _callTimer = setInterval(tick, 1000);
}
function stopCallTimer() { clearInterval(_callTimer); _callTimer = null; const el = $("callTimer"); if (el) el.textContent = "00:00"; }
$("cmhBack") && ($("cmhBack").onclick = () => { call.minimized = true; syncCallUI(); });
$("cmhFlip") && ($("cmhFlip").onclick = () => { const f = $("flipCam"); if (f && !f.classList.contains("hidden")) f.click(); else { const c = $("toggleCam"); if (c) c.click(); } });
$("hangUp").onclick = endCall;

// Ringing (через Socket.IO + push) — медиа поднимает LiveKit
socket.on("call-ring", (p) => {
  if (call.active) return;
  ensureAudioCtx();
  if (!isMuted(p.room) && !isDnd()) {
    notify(t("call_in", { title: p.title }), p.room);
  }
  const kind = p.room.startsWith("@grp:") ? "group" : "dm";
  showToast(p.from, p.name, { room: p.room, title: p.title, kind });
});
// Server ended the call for us: nobody answered, everyone else left, or it ended while we were
// reconnecting. Only if it's the call we're in.
socket.on("call-auto-end", ({ room, reason } = {}) => {
  if (!call.active || (room && room !== call.roomKey)) return;
  const r = call.roomKey;
  endCall();
  if (reason === "alone") addDtmNote(r, t("dtm_alone"));
  else if (reason === "ended") notify(t("call_ended_alone"));
});
// ---------- DTM — DialogTrafficManager ----------
// Local, dismissible notes dropped into a chat (only you see them, like Discord's Clyde). Kept on
// this device until dismissed with ✕.
const DTM_KEY = "dialog_dtm";
const dtmNotes = () => { try { return JSON.parse(localStorage.getItem(DTM_KEY) || "[]"); } catch { return []; } };
const dtmSave = (a) => { try { localStorage.setItem(DTM_KEY, JSON.stringify(a.slice(-30))); } catch {} };
function addDtmNote(room, text) {
  const n = { id: String(Date.now()), room, text, ts: Date.now() };
  const a = dtmNotes(); a.push(n); dtmSave(a);
  if (myRoom === room) { renderDtmNote(n); scrollDown(); }
}
function renderDtmNote(n) {
  const el = document.createElement("div"); el.className = "msg dtm"; el.dataset.dtm = n.id;
  el.innerHTML = `<div class="dtm-card"><div class="dtm-ava">DTM</div><div class="dtm-body">` +
    `<div class="dtm-head"><b>DTM</b><span class="dtm-full">DialogTrafficManager</span><span class="dtm-tag">${escapeHtml(t("dtm_only_you"))}</span>` +
    `<span class="dtm-time">${new Date(n.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></div>` +
    `<div class="dtm-text">${escapeHtml(n.text)}</div></div><button class="dtm-x" type="button" aria-label="${escapeHtml(t("dtm_dismiss"))}">✕</button></div>`;
  el.querySelector(".dtm-x").onclick = () => { dtmSave(dtmNotes().filter((x) => x.id !== n.id)); el.remove(); };
  messagesEl.appendChild(el);
}
function renderDtmNotesFor(room) { dtmNotes().filter((n) => n.room === room).forEach(renderDtmNote); }
// Owner moderation, target side (cooperative).
socket.on("call-forced", ({ action, by } = {}) => {
  if (action === "mute" && call.active && call.micOn) { setMic(false); notify(t("mod_muted_by", { name: by || "" })); }
});
socket.on("call-kicked", ({ by } = {}) => {
  if (call.active) { notify(t("mod_kicked_by", { name: by || "" })); endCall(); }
});
// Caller cancelled before we answered → stop ringing + dismiss the popup.
socket.on("call-cancelled", ({ room } = {}) => {
  if (pendingCall && (!room || pendingCall.room === room)) hideToast();
  if (room) dismissNotif(room);
});
socket.on("call-replaced", () => {
  if (call.active) { dismissNotif(call.roomKey || myRoom); endCall(); }
  showDeviceTakeover();
});
// Red notice (same style as the reconnecting banner) shown when another device
// of yours joins a call and takes it over from this one.
let takeoverEl = null;
function showDeviceTakeover() {
  if (!takeoverEl) { takeoverEl = document.createElement("div"); takeoverEl.className = "conn-status device-takeover"; document.body.appendChild(takeoverEl); }
  takeoverEl.textContent = t("call_other_device") || "A different device connected to a call";
  takeoverEl.classList.add("show");
  clearTimeout(takeoverEl._t); takeoverEl._t = setTimeout(() => takeoverEl.classList.remove("show"), 6000);
}

// Контролы
// A quick press-and-settle on a control whose state just flipped, so the change registers even
// when the icon swap is subtle. Web Animations: no class juggling, no forced reflow.
function bumpBtn(el) {
  if (!el || !el.animate || motionOff()) return;
  el.animate([{ transform: "scale(0.86)" }, { transform: "scale(1.07)", offset: 0.55 }, { transform: "scale(1)" }],
    { duration: 280, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
}
async function setMic(on, quiet) {
  call.micOn = on;
  if (call.localStream) call.localStream.getAudioTracks().forEach((tk) => { tk.enabled = on; });   // P2P
  if (call._rnn && call._rnn.processed) call._rnn.processed.enabled = on;   // keep the RNNoise-processed track in sync
  else if (call.room) { try { await call.room.localParticipant.setMicrophoneEnabled(on); } catch {} } // legacy
  p2pBroadcast({ mic: on });   // tell peers so their mic indicator on my tile updates
  $("toggleMic").classList.toggle("off", !on); $("toggleMic").innerHTML = window.ICON[on ? "mic" : "micOff"];
  setMicIndicator("me", !on); bumpBtn($("toggleMic")); renderMcBar();
  if (!quiet) (on ? sfx.unmute : sfx.mute)();
}
$("toggleMic").onclick = () => { if (!call.active) return; setMic(!call.micOn); };
// Заглушить наушники (deafen) — глушим входящий звук; по-дискордовски выключаем и свой микрофон
$("toggleDeafen").onclick = () => {
  if (!call.active) return;
  call.deaf = !call.deaf;
  audioEls.forEach((a) => (a.muted = call.deaf));
  screenAudioEls.forEach((a) => (a.muted = call.deaf));
  $("toggleDeafen").classList.toggle("off", call.deaf);
  $("toggleDeafen").innerHTML = window.ICON[call.deaf ? "headphonesOff" : "headphones"];
  if (call.deaf) { call.micWasOn = call.micOn; if (call.micOn) setMic(false, true); }
  else if (call.micWasOn) setMic(true, true);
  bumpBtn($("toggleDeafen")); (call.deaf ? sfx.deafen : sfx.undeafen)();
};
// Лимит одновременных видеопотоков в групповом звонке (камеры + демонстрации экрана).
// В DM участников максимум двое, поэтому ограничение касается только групп.
const STREAM_LIMIT = 3;
const isGroupCall = () => (call.roomKey || "").startsWith("@grp:");
function videoStreamCount() {
  return vGrid.querySelectorAll(".tile.screen:not(.tile-leaving)").length
       + vGrid.querySelectorAll(".tile:not(.screen):not(.show-avatar):not(.tile-leaving)").length;
}
// true → можно включать свой поток; false → достигнут лимит (показываем уведомление)
function canStartStream() {
  if (isGroupCall() && videoStreamCount() >= STREAM_LIMIT) { notify(t("stream_limit", { n: STREAM_LIMIT })); return false; }
  return true;
}
$("toggleCam").onclick = async () => {
  if (!call.active) return;
  if (!call.camOn && !canStartStream()) return;
  if (!call.camOn) {
    // Turn camera ON: capture video, add the track to every peer (→ renegotiation), show self-view.
    const vcon = { width: { ideal: 640 }, height: { ideal: 360 } };
    if (call.camId) vcon.deviceId = { ideal: call.camId };
    let vstream;
    try { vstream = await navigator.mediaDevices.getUserMedia({ video: vcon }); }
    catch (e) { return; }
    const vtrack = vstream.getVideoTracks()[0]; if (!vtrack) return;
    call.videoTrack = vtrack; call.camOn = true;
    try { call.localStream.addTrack(vtrack); } catch {}
    for (const m of call.peers.values()) { try { m.pc.addTrack(vtrack, call.localStream); } catch {} }
    const meTile = ensureTile(profile.login, myName, true);
    const v = meTile.querySelector("video"); if (v) { v.srcObject = new MediaStream([vtrack]); v.muted = true; }
    setTileAvatar("me", false);
    vtrack.onended = () => { if (call.camOn) $("toggleCam").click(); };  // device unplugged → flip UI off
  } else {
    // Turn camera OFF: remove the track from every peer (→ renegotiation), stop it, back to avatar.
    const vtrack = call.videoTrack;
    if (vtrack) {
      for (const m of call.peers.values()) { const s = m.pc.getSenders().find((x) => x.track === vtrack); if (s) { try { m.pc.removeTrack(s); } catch {} } }
      try { call.localStream.removeTrack(vtrack); } catch {}
      try { vtrack.stop(); } catch {}
      call.videoTrack = null;
    }
    call.camOn = false;
    const meTile = $("tile-me"); const v = meTile && meTile.querySelector("video"); if (v) v.srcObject = null;
    setTileAvatar("me", true);
  }
  $("toggleCam").classList.toggle("off", !call.camOn);
  $("toggleCam").innerHTML = window.ICON[call.camOn ? "camera" : "cameraOff"];
  bumpBtn($("toggleCam")); (call.camOn ? sfx.camOn : sfx.camOff)();
  updateFlipCamBtn();
};
// Flip between the phone's front/back cameras (cycles video inputs). The button
// only shows with the camera on and more than one camera present.
let _hasMultiCam = false;
async function updateFlipCamBtn() {
  const btn = $("flipCam"); if (!btn) return;
  if (call.camOn) {
    try { _hasMultiCam = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput").length > 1; } catch { _hasMultiCam = false; }
  }
  btn.classList.toggle("hidden", !(call.camOn && _hasMultiCam));
}
async function flipCamera() {
  if (!call.active || !call.camOn) return;
  let cams = [];
  try { cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"); } catch {}
  if (cams.length < 2) return;
  const cur = Math.max(0, cams.findIndex((d) => d.deviceId === call.camId));
  const next = cams[(cur + 1) % cams.length];
  // P2P: capture the other camera and hot-swap the outgoing track (replaceTrack — no renegotiation).
  let vstream;
  try { vstream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: next.deviceId }, width: { ideal: 640 }, height: { ideal: 360 } } }); }
  catch (e) { return; }
  const newTrack = vstream.getVideoTracks()[0]; if (!newTrack) return;
  const old = call.videoTrack;
  for (const m of call.peers.values()) { const s = m.pc.getSenders().find((x) => x.track === old); if (s) { try { await s.replaceTrack(newTrack); } catch {} } }
  if (old) { try { call.localStream.removeTrack(old); } catch {} try { old.stop(); } catch {} }
  try { call.localStream.addTrack(newTrack); } catch {}
  call.videoTrack = newTrack; call.camId = next.deviceId;
  const meTile = $("tile-me"); const v = meTile && meTile.querySelector("video"); if (v) v.srcObject = new MediaStream([newTrack]);
  newTrack.onended = () => { if (call.camOn) $("toggleCam").click(); };
  saveDevicePrefs();
  if (call.room) { try { await call.room.switchActiveDevice("videoinput", next.deviceId); } catch {} }  // legacy
}
$("flipCam") && ($("flipCam").onclick = flipCamera);
// ── Демонстрация экрана (Discord-стиль): сначала выбор качества, потом нативный
// выбор окна/экрана. Захватываем ВИДЕО + ЗВУК через getDisplayMedia и публикуем
// обе дорожки в комнату LiveKit (ScreenShare + ScreenShareAudio).
//
// Чтобы НЕ ловить эхо со звуком самого Dialog (голоса других участников):
//   • selfBrowserSurface:"exclude" — вкладку dialogmsg.xyz нельзя выбрать как
//     источник, поэтому её звук физически не попадёт в захват при шаринге вкладки;
//   • restrictOwnAudio:true — при захвате звука всего компьютера звук самого Dialog
//     вырезается (на Linux это делает desktop/src/sound.js).
let screenTrack = null, screenAudioTrack = null;
let screenQuality = { w: 1920, h: 1080, fps: 30 };
// A natively-fullscreened element paints on top of everything, so a body-level
// modal would be hidden BEHIND the call. While fullscreen, reparent the screen
// dialog INTO the stage so its quality/options sit on top of the stream.
function fsReparent(el) {
  const st = callStageEl();
  if (isCallFullscreen() && st && el.parentElement !== st) { el._homeParent = el._homeParent || el.parentElement; st.appendChild(el); }
}
function fsRestore(el) { if (el && el._homeParent && el.parentElement !== el._homeParent) { el._homeParent.appendChild(el); } }
function openScreenModal() { const m = $("screenModal"); if (!m) return; $("ssError").textContent = ""; fsReparent(m); m.classList.remove("hidden"); }
function closeScreenModal() { const m = $("screenModal"); if (m) { m.classList.add("hidden"); fsRestore(m); const cb = $("ssIncludeAudio"); if (cb) cb.checked = false; } }
function setShareActive(on) { if (call.sharing !== on) bumpBtn($("shareScreen")); call.sharing = on; $("shareScreen").classList.toggle("active", on); }
// ---------- Screen share over P2P ----------
// The screen travels as its own MediaStream (separate from the mic/camera stream), and a tiny
// `{screen: <streamId>}` signal tells peers which arriving stream is a screen rather than a
// webcam. Track and signal can arrive in either order, so both paths re-check the other.
async function startScreenShare() {
  if (!call.active || !call.peers) return;
  const q = screenQuality;
  const includeAudio = $("ssIncludeAudio") && $("ssIncludeAudio").checked;
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps } },
      audio: includeAudio ? {
        // capture the shared audio raw (music/game quality) — no voice processing
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        // the computer's sound without ours: the others must not hear themselves back
        restrictOwnAudio: true,
      } : false,
      // don't offer the Dialog tab itself as a source (so its audio — other participants'
      // voices — can never be captured/echoed back)
      selfBrowserSurface: "exclude",
      systemAudio: includeAudio ? "include" : "exclude",
    });
  } catch { closeScreenModal(); setShareActive(false); return; } // user cancelled the picker
  const vTrack = stream.getVideoTracks()[0];
  if (!vTrack) { stream.getTracks().forEach((tr) => { try { tr.stop(); } catch {} }); closeScreenModal(); setShareActive(false); return; }
  const aTrack = stream.getAudioTracks()[0] || null;
  call.screenStream = stream; screenTrack = vTrack; screenAudioTrack = aTrack;
  for (const m of call.peers.values()) p2pAttachScreen(m);
  p2pBroadcast({ screen: stream.id });
  addScreenTile("me", myName + " " + t("you_suffix"), vTrack);
  setShareActive(true); sfx.screenOn();
  vTrack.addEventListener("ended", () => stopScreenShare());   // browser's own "Stop sharing"
  closeScreenModal();
}
// Publish the current screen to one peer (used on start and for anyone who joins mid-share).
function p2pAttachScreen(m) {
  if (!call.screenStream || !m || !m.pc) return;
  try { if (!m.scrSender && screenTrack) m.scrSender = m.pc.addTrack(screenTrack, call.screenStream); } catch {}
  try { if (!m.scrASender && screenAudioTrack) m.scrASender = m.pc.addTrack(screenAudioTrack, call.screenStream); } catch {}
}
async function stopScreenShare() {
  const wasSharing = !!call.screenStream;
  if (call.peers) {
    for (const m of call.peers.values()) {
      if (m.scrSender) { try { m.pc.removeTrack(m.scrSender); } catch {} m.scrSender = null; }
      if (m.scrASender) { try { m.pc.removeTrack(m.scrASender); } catch {} m.scrASender = null; }
    }
    p2pBroadcast({ screenOff: true });
  }
  if (call.screenStream) for (const tr of call.screenStream.getTracks()) { try { tr.stop(); } catch {} }
  call.screenStream = null; screenTrack = null; screenAudioTrack = null;
  removeTile("screen-me");
  if (call.active && wasSharing) sfx.screenOff();
  setShareActive(false);
}
// A peer told us which of their streams is a screen — promote any video we already have from
// it, and remember the id for tracks that arrive later.
function p2pOnScreenSignal(login, streamId) {
  const m = call.peers && call.peers.get(login); if (!m) return;
  m.screenStreamId = streamId;
  const pending = m.videoByStream && m.videoByStream.get(streamId);
  if (pending) { addScreenTile(login, m.name, pending); scheduleFsLayout(); }
  const pendingAudio = m.audioByStream && m.audioByStream.get(streamId);
  if (pendingAudio) p2pPlayScreenAudio(login, pendingAudio);
}
function p2pOnScreenOff(login) {
  const m = call.peers && call.peers.get(login); if (m) m.screenStreamId = null;
  removeTile("screen-" + lkTile(login));
  const a = screenAudioEls.get(login); if (a) { try { a.srcObject = null; a.remove(); } catch {} screenAudioEls.delete(login); }
}
// Shared-screen audio plays through its own element so the tile's volume control and the
// deafen toggle can treat it separately from the person's voice.
function p2pPlayScreenAudio(login, track) {
  let a = screenAudioEls.get(login);
  if (!a) { a = document.createElement("audio"); a.autoplay = true; document.body.appendChild(a); screenAudioEls.set(login, a); }
  a.srcObject = new MediaStream([track]); applySinkId(a); a.muted = call.deaf;
}
$("shareScreen").onclick = () => {
  if (!call.active) return;
  if (call.sharing) { stopScreenShare(); return; }
  if (!canStartStream()) return;
  openScreenModal();
};
$("ssQuality").addEventListener("click", (e) => {
  const b = e.target.closest(".ss-opt"); if (!b) return;
  $("ssQuality").querySelectorAll(".ss-opt").forEach((o) => o.classList.remove("active"));
  b.classList.add("active");
  screenQuality = { w: +b.dataset.w, h: +b.dataset.h, fps: +b.dataset.fps };
});
$("ssConfirm").onclick = startScreenShare;
$("ssCancel").onclick = closeScreenModal;
$("ssCancelBtn").onclick = closeScreenModal;
$("screenModal").addEventListener("click", (e) => { if (e.target === $("screenModal")) closeScreenModal(); });

// Дропдаун микрофона + устройства
$("micDrop").onclick = (e) => { e.stopPropagation(); $("micDropdown").classList.toggle("open"); if ($("micDropdown").classList.contains("open")) { populateDevices(); syncCallOwnerUI(); } };

// ---------- Push-to-talk · background blur · owner call-lock / mute-on-entry ----------
let pttOn = localStorage.getItem("dialog_ptt") === "1";
let blurOn = localStorage.getItem("dialog_blur") === "1";
let blurMod = null, blurProc = null;
function syncCallOwnerUI() {
  const show = call.active && curKind === "group" && groupOwner;
  document.querySelectorAll(".owner-only-call").forEach((el) => el.classList.toggle("hidden", !show));
  $("pttToggle") && $("pttToggle").classList.toggle("on", pttOn);
  $("blurToggle") && $("blurToggle").classList.toggle("on", blurOn);
  $("rnnToggle") && $("rnnToggle").classList.toggle("on", rnnOn);
  $("settingsNoiseToggle") && $("settingsNoiseToggle").classList.toggle("on", rnnOn);
}
$("togglePtt") && ($("togglePtt").onclick = (e) => {
  e.stopPropagation(); pttOn = !pttOn; $("pttToggle").classList.toggle("on", pttOn);
  localStorage.setItem("dialog_ptt", pttOn ? "1" : "0");
  if (call.active && pttOn && call.micOn) setMic(false);   // muted until you hold Space
});
// Hold Space to talk while push-to-talk is on (ignored while typing).
document.addEventListener("keydown", (e) => {
  if (!call.active || !pttOn || e.repeat || e.code !== "Space") return;
  const tag = (e.target.tagName || "").toLowerCase(); if (tag === "input" || tag === "textarea" || (e.target && e.target.isContentEditable)) return;
  e.preventDefault(); if (!call.micOn) setMic(true);
});
document.addEventListener("keyup", (e) => {
  if (!call.active || !pttOn || e.code !== "Space") return;
  const tag = (e.target.tagName || "").toLowerCase(); if (tag === "input" || tag === "textarea") return;
  e.preventDefault(); if (call.micOn) setMic(false);
});
// Background blur — camera-track processor via the same esm.sh pattern as Krisp; camera-only,
// can never affect audio. Falls back silently (toggle off) if the browser can't run it.
async function applyBlur(on) {
  if (!call.room || !window.LivekitClient) return;
  const pub = call.room.localParticipant.getTrackPublication(window.LivekitClient.Track.Source.Camera);
  const track = pub && pub.track;
  try {
    if (on) {
      if (!track) return;   // camera off → applied when it turns on (see toggleCam)
      if (!blurMod) blurMod = await import("https://esm.sh/@livekit/track-processors");
      if (!blurProc) blurProc = blurMod.BackgroundBlur ? blurMod.BackgroundBlur(12) : null;
      if (blurProc) await track.setProcessor(blurProc);
    } else if (track && track.stopProcessor) { await track.stopProcessor().catch(() => {}); }
  } catch (err) { console.log("blur:", err.message); blurOn = false; $("blurToggle") && $("blurToggle").classList.remove("on"); }
}
$("toggleBlur") && ($("toggleBlur").onclick = async (e) => {
  e.stopPropagation(); blurOn = !blurOn; $("blurToggle").classList.toggle("on", blurOn);
  localStorage.setItem("dialog_blur", blurOn ? "1" : "0"); await applyBlur(blurOn);
});
// ---------- Strong noise suppression (RNNoise WASM, self-hosted, opt-in beta) ----------
// Routes the mic through an RNNoise AudioWorklet and swaps the SENT track (replaceTrack).
// Fully guarded: any failure reverts to the raw mic so you're never left silent.
let rnnMod = null, rnnWasm = null, rnnWorkletAdded = false;
let rnnOn = localStorage.getItem("dialog_rnn") === "1";
function audioSenders() { const out = []; if (call.peers) for (const m of call.peers.values()) { const s = m.pc.getSenders().find((x) => x.track && x.track.kind === "audio"); if (s) out.push(s); } return out; }
async function revertRnnoise() {
  const raw = call._rawMic || (call.localStream && call.localStream.getAudioTracks()[0]); if (raw) { raw.enabled = call.micOn; try { addTileCava("me", raw); } catch {} for (const s of audioSenders()) { try { await s.replaceTrack(raw); } catch {} } }
  if (call._rnn) { try { call._rnn.node.disconnect(); } catch {} try { call._rnn.src.disconnect(); } catch {} call._rnn = null; }
}
async function applyRnnoise(on) {
  if (!call.active || !call.localStream) return;
  if (!on) { await revertRnnoise(); return; }
  try {
    const ctx = ensureAudioCtx();
    if (!call._rawMic) call._rawMic = call.localStream.getAudioTracks()[0];
    if (!call._rawMic) throw new Error("no mic");
    if (!rnnMod) rnnMod = await import("https://esm.sh/@sapphi-red/web-noise-suppressor@0.3.5");
    if (!rnnWasm) rnnWasm = await rnnMod.loadRnnoise({ url: "/vendor/rnnoise/rnnoise.wasm", simdUrl: "/vendor/rnnoise/rnnoise_simd.wasm" });
    if (!rnnWorkletAdded) { await ctx.audioWorklet.addModule("/vendor/rnnoise/workletProcessor.js"); rnnWorkletAdded = true; }
    const src = ctx.createMediaStreamSource(new MediaStream([call._rawMic]));
    const node = new rnnMod.RnnoiseWorkletNode(ctx, { wasmBinary: rnnWasm, maxChannels: 1 });
    const dest = ctx.createMediaStreamDestination();
    src.connect(node); node.connect(dest);
    const processed = dest.stream.getAudioTracks()[0]; if (!processed) throw new Error("no processed track");
    processed.enabled = call.micOn;
    call._rnn = { src, node, dest, processed };
    try { addTileCava("me", processed); } catch {}   // keep the meter on the track actually sent
    for (const s of audioSenders()) { try { await s.replaceTrack(processed); } catch {} }
  } catch (err) {
    console.warn("rnnoise failed:", err.message);
    rnnOn = false; localStorage.setItem("dialog_rnn", "0"); $("rnnToggle") && $("rnnToggle").classList.remove("on");
    notify(t("strong_ns_failed"));
    await revertRnnoise();
  }
}
$("toggleRnn") && ($("toggleRnn").onclick = async (e) => {
  e.stopPropagation(); rnnOn = !rnnOn; $("rnnToggle").classList.toggle("on", rnnOn);
  localStorage.setItem("dialog_rnn", rnnOn ? "1" : "0"); await applyRnnoise(rnnOn);
});
// Owner: lock the call / mute new joiners on entry — enforced server-side (call-mod).
$("toggleLock") && ($("toggleLock").onclick = (e) => { e.stopPropagation(); const on = !$("lockToggle").classList.contains("on"); $("lockToggle").classList.toggle("on", on); socket.emit("call-mod", { action: on ? "lock" : "unlock" }); });
$("toggleMoe") && ($("toggleMoe").onclick = (e) => { e.stopPropagation(); const on = !$("moeToggle").classList.contains("on"); $("moeToggle").classList.toggle("on", on); socket.emit("call-mod", { action: on ? "moe-on" : "moe-off" }); });
document.addEventListener("click", (e) => { if (!e.target.closest(".call-btn-group")) $("micDropdown").classList.remove("open"); });
// (The browser's own suppression no longer has a switch — see the mic constraints in
// joinCall. RNNoise is the single toggle, and it starts off.)
// Усиленный шумодав Krisp (LiveKit Cloud). Грузим по требованию; при неудаче остаётся браузерный NS.
let krispMod = null, krispNode = null;
async function applyNoiseFilter(on) {
  if (!call.room || !window.LivekitClient) return;
  const pub = call.room.localParticipant.getTrackPublication(window.LivekitClient.Track.Source.Microphone);
  const track = pub && pub.track; if (!track) return;
  try {
    if (on) {
      if (!krispMod) krispMod = await import("https://esm.sh/@livekit/krisp-noise-filter");
      if (krispMod.isKrispNoiseFilterSupported && !krispMod.isKrispNoiseFilterSupported()) { console.log("krisp unsupported — браузерный NS"); return; }
      if (!krispNode) krispNode = krispMod.KrispNoiseFilter();
      await track.setProcessor(krispNode);
      console.log("Krisp шумодав включён");
    } else if (track.stopProcessor) { await track.stopProcessor().catch(() => {}); }
  } catch (e) { console.log("krisp:", e.message); }
}
function applySinkId(el) { if (call.audioOutId && el.setSinkId) el.setSinkId(call.audioOutId).catch(() => {}); }

// ================== Session self-destruct ==================
// A deadline for THIS device. The server enforces it (the token stops resolving and the row is
// deleted); the client wipes everything local at the same moment so nothing is left on disk.
const SE_OPTS = [[0, "se_never"], [3600e3, "se_1h"], [8 * 3600e3, "se_8h"], [86400e3, "se_1d"], [7 * 86400e3, "se_7d"], [30 * 86400e3, "se_30d"]];
let seAt = 0, seTimer = null;
async function refreshSessionExpiry() {
  const { ok, data } = await api("/api/session/expiry", null, "GET");
  seAt = ok ? Number(data.at) || 0 : 0;
  renderSessionExpiry();
  armSessionExpiry();
}
function renderSessionExpiry() {
  const box = $("seOpts"); if (!box) return;
  box.innerHTML = "";
  for (const [ms, key] of SE_OPTS) {
    const b = document.createElement("button");
    b.type = "button";
    // "Never" is the only one that can be identified exactly; the presets just set a new time.
    b.className = "se-opt" + ((!ms && !seAt) ? " on" : "");
    b.textContent = t(key);
    b.onclick = () => setSessionExpiry(ms ? Date.now() + ms : 0);
    box.appendChild(b);
  }
  const st = $("seState");
  if (st) st.textContent = seAt ? t("se_state", { when: new Date(seAt).toLocaleString() }) : t("se_state_off");
}
async function setSessionExpiry(at) {
  const { ok } = await api("/api/session/expiry", { at });
  if (!ok) return;
  seAt = at || 0;
  renderSessionExpiry(); armSessionExpiry();
  notify(at ? t("se_state", { when: new Date(at).toLocaleString() }) : t("se_state_off"));
}
$("seCustomSet") && ($("seCustomSet").onclick = () => {
  const v = $("seCustom").value; if (!v) return;
  const at = new Date(v).getTime();
  if (!at || at < Date.now()) { notify(t("se_past")); return; }
  setSessionExpiry(at);
});
function armSessionExpiry() {
  clearTimeout(seTimer);
  if (!seAt) return;
  const left = seAt - Date.now();
  if (left <= 0) { selfDestruct(); return; }
  // setTimeout caps out around 24.8 days, so re-arm in chunks.
  seTimer = setTimeout(armSessionExpiry, Math.min(left, 60000));
}
// Sign out and leave nothing behind: storage, caches, IndexedDB and the service worker.
async function wipeLocalTraces() {
  try { localStorage.clear(); } catch {}
  try { sessionStorage.clear(); } catch {}
  try { if (window.caches) for (const k of await caches.keys()) await caches.delete(k); } catch {}
  try {
    if (indexedDB && indexedDB.databases) {
      for (const db of await indexedDB.databases()) if (db.name && db.name !== "dialog-key") indexedDB.deleteDatabase(db.name);
    }
  } catch {}
  try {
    if (navigator.serviceWorker) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const r of regs) await r.unregister();
    }
  } catch {}
}
async function selfDestruct(manual) {
  clearTimeout(seTimer);
  try { await api("/api/logout", {}); } catch {}
  await wipeLocalTraces();
  location.replace("/login");
}
window.dialogSelfDestruct = selfDestruct;
// A tab that was asleep past the deadline must not come back to a live session.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && seAt && Date.now() >= seAt) selfDestruct(); });

// ================== Notification settings ==================
// One place that decides whether a given event is allowed to make noise, flash a banner, or
// raise a system notification — instead of the rules being scattered across each socket
// handler. Everything defaults ON except quiet hours, so behaviour is unchanged until touched.
const NT_KEY = "dialog_notif";
const NT_DEFAULTS = {
  dm: true, group: true, mention: true, call: true, friend: true, invite: true,
  sound: true, toast: true, desktop: true, preview: true, vibrate: true,
  quiet: false, quietFrom: "23:00", quietTo: "08:00",
  // per-type sound volume (0..1) and sound behaviour — Settings → Notifications → Sounds
  volMsg: 0.25, volMention: 0.35, volRing: 0.5, volRingback: 0.25, volCall: 0.4,
  sndOpenChat: true, sndQuietInCall: false,
};
let NT = { ...NT_DEFAULTS };
try { NT = { ...NT_DEFAULTS, ...JSON.parse(localStorage.getItem(NT_KEY) || "{}") }; } catch {}
function ntSave() { try { localStorage.setItem(NT_KEY, JSON.stringify(NT)); } catch {} syncPushPrefs(); }
// Inside quiet hours? Handles windows that cross midnight.
function ntQuietNow() {
  if (!NT.quiet) return false;
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  const parse = (v) => { const [h, m] = String(v || "0:00").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
  const a = parse(NT.quietFrom), b = parse(NT.quietTo);
  return a <= b ? mins >= a && mins < b : mins >= a || mins < b;
}
// `kind` is what happened; the caller says what it wants and this decides what it gets.
function ntAllows(kind) { return NT[kind] !== false && !ntQuietNow(); }
function ntSound(fn) { if (NT.sound && !ntQuietNow()) try { fn(); } catch {} }
function ntVibrate(ms) { if (NT.vibrate && !ntQuietNow() && navigator.vibrate) try { navigator.vibrate(ms); } catch {} }
function ntToast(text, room, o) { if (NT.toast && !ntQuietNow()) notify(text, room, o); }
// System notification, only when Dialog isn't the window being looked at.
function ntDesktop(title, body, room) {
  if (window.dialogDesktop && window.dialogDesktop.notify) { if (!room) window.dialogDesktop.test(); return; }   // the app shows its own, from the server's pushes
  if (!NT.desktop || ntQuietNow() || document.visibilityState === "visible") return;
  try {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const n = new Notification(title, { body: NT.preview ? body : t("nt_hidden_body"), tag: "msg:" + (room || ""), silent: true, data: { chatId: room || "", room: room || "" } });
    n.onclick = () => { window.focus(); n.close(); if (room) openRoomByKey(room); };
  } catch {}
}
// Play one sound at a given volume (Settings preview). Loops get a 3 s taste.
let _sndPrev = null;
function sndPreview(slot, vol) {
  ensureAudioCtx(); preloadSounds();
  if (_sndPrev) { try { _sndPrev.pause(); } catch {} _sndPrev = null; }
  if (slot === "ringtone" || slot === "ringback") {
    const url = soundUrls.get(slot) || (slot === "ringtone" ? "/ringtone.mp3" : null);
    if (!url) { beep(440, 0.6, 0.03 * vol * 4); return; }
    const a = new Audio(url); a.volume = vol; a.play().catch(() => {}); _sndPrev = a;
    setTimeout(() => { if (_sndPrev === a) { a.pause(); _sndPrev = null; } }, 3000);
    return;
  }
  _soundLast.delete(slot);
  soundsDecoding && soundsDecoding.then(() => playSound(slot, () => beep(660, 0.12), vol));
}
function ntRender() {
  document.querySelectorAll("[data-nt]").forEach((el) => {
    el.checked = NT[el.dataset.nt] !== false;
    el.onchange = () => {
      NT[el.dataset.nt] = el.checked; ntSave();
      // Asking for permission at the moment they switch it on is the only honest time to ask.
      if (el.dataset.nt === "desktop" && el.checked && "Notification" in window && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
    };
  });
  const f = $("ntQuietFrom"), tt = $("ntQuietTo");
  if (f) { f.value = NT.quietFrom; f.onchange = () => { NT.quietFrom = f.value; ntSave(); }; }
  // Per-type volumes: slider + live % + ▶ preview at that volume.
  document.querySelectorAll(".snd-row").forEach((row) => {
    const k = row.dataset.snd, r = row.querySelector("input"), val = row.querySelector(".snd-val"), btn = row.querySelector(".snd-play");
    const show = () => { val.textContent = Math.round(sndVol(k) * 100) + "%"; };
    r.value = sndVol(k); show();
    r.oninput = () => { NT[k] = +r.value; show(); };
    r.onchange = () => ntSave();
    btn.innerHTML = window.ICON.play || "▶";
    btn.onclick = () => sndPreview(row.dataset.prev, sndVol(k));
  });
  if (tt) { tt.value = NT.quietTo; tt.onchange = () => { NT.quietTo = tt.value; ntSave(); }; }
}
$("ntTest") && ($("ntTest").onclick = () => {
  ntSound(() => msgSfxForTheme()());
  ntVibrate(40);
  ntToast(t("nt_test_body"));
  ntDesktop("Dialog", t("nt_test_body"));
});

// ---------- Settings: microphone test + camera preview ----------
// A three-second round trip: record, then play it back. Cheaper to reason about than a live
// monitor, and it can't turn into a feedback loop through the speakers.
let mtStream = null, mtRec = null, mtRaf = 0;
$("micTestBtn") && ($("micTestBtn").onclick = async () => {
  const btn = $("micTestBtn"), bar = $("micTestBar"), au = $("micTestAudio");
  if (mtRec) return;
  try {
    mtStream = await micOpen();
  } catch (e) { $("micTestHint").textContent = await micWhy(e); return; }
  $("micTestHint").textContent = t("mic_test_hint"); let heard = false;
  // Live level meter while it records, so a dead mic is obvious immediately.
  const ctx = ensureAudioCtx();
  const src = ctx.createMediaStreamSource(mtStream);
  const an = ctx.createAnalyser(); an.fftSize = 512; src.connect(an);
  const data = new Uint8Array(an.frequencyBinCount);
  const tick = () => {
    an.getByteFrequencyData(data);
    const avg = data.reduce((a, b) => a + b, 0) / data.length;
    if (avg > 0) heard = true;
    if (bar) bar.style.width = Math.min(100, avg * 1.6) + "%";
    mtRaf = requestAnimationFrame(tick);
  };
  tick();
  const chunks = [];
  mtRec = new MediaRecorder(mtStream);
  mtRec.ondataavailable = (e) => chunks.push(e.data);
  mtRec.onstop = () => {
    cancelAnimationFrame(mtRaf); if (bar) bar.style.width = "0%";
    const label = mtStream && mtStream.getAudioTracks()[0].label; if (!heard) $("micTestHint").textContent = t("mic_silent", { name: label || t("mic_device") });
    try { mtStream.getTracks().forEach((tr) => tr.stop()); } catch {}
    mtStream = null; mtRec = null;
    btn.textContent = t("mic_test_start"); btn.disabled = false;
    const blob = new Blob(chunks, { type: chunks[0] ? chunks[0].type : "audio/webm" });
    au.src = URL.createObjectURL(blob);
    au.classList.remove("hidden");
    au.play().catch(() => {});
  };
  btn.disabled = true; btn.textContent = t("mic_test_rec");
  mtRec.start();
  setTimeout(() => { try { mtRec && mtRec.stop(); } catch {} }, 3000);
});
// Camera preview — check framing and lighting without dialling anyone.
let cpStream = null;
$("camPrevBtn") && ($("camPrevBtn").onclick = async () => {
  const v = $("camPrevVideo"), btn = $("camPrevBtn");
  if (cpStream) {
    try { cpStream.getTracks().forEach((tr) => tr.stop()); } catch {}
    cpStream = null; v.srcObject = null; v.classList.add("hidden");
    btn.textContent = t("cam_preview_start");
    return;
  }
  try {
    const con = { width: { ideal: 640 }, height: { ideal: 360 } };
    if (call.camId) con.deviceId = { ideal: call.camId };
    cpStream = await navigator.mediaDevices.getUserMedia({ video: con });
  } catch { return; }
  v.srcObject = cpStream; v.classList.remove("hidden");
  btn.textContent = t("cam_preview_stop");
});
// Closing settings must not leave the camera light on.
function stopSettingsMedia() {
  if (cpStream) { try { cpStream.getTracks().forEach((tr) => tr.stop()); } catch {} cpStream = null;
    const v = $("camPrevVideo"); if (v) { v.srcObject = null; v.classList.add("hidden"); }
    const b = $("camPrevBtn"); if (b) b.textContent = t("cam_preview_start"); }
  if (mtStream) { try { mtStream.getTracks().forEach((tr) => tr.stop()); } catch {} mtStream = null; }
  cancelAnimationFrame(mtRaf);
}

// ---------- Mobile audio route: loudspeaker <-> earpiece ----------
// Mobile browsers don't implement setSinkId, so routing is only actually possible
// through the native Android bridge. We show the button when that bridge exposes
// setSpeaker(); otherwise (desktop) the mic dropdown's speaker picker already covers it.
// Default EARPIECE (like a phone call) — the loudspeaker is opt-in via the dropdown.
let speakerOn = localStorage.getItem("dialog_speaker") === "1";
const nativeAudio = () => { try { return window.Android && typeof window.Android.setSpeaker === "function" ? window.Android : null; } catch (e) { return null; } };
function applySpeaker() {
  const btn = $("toggleSpeaker"); if (!btn) return;
  const na = nativeAudio();
  btn.classList.toggle("hidden", !na);           // no native routing → no button (desktop uses the mic dropdown)
  if (!na) return;
  btn.classList.toggle("off", !speakerOn);       // "off" look = earpiece
  btn.innerHTML = speakerOn ? window.ICON.speaker : window.ICON.earpiece;
  const tip = t("audio_output");
  btn.title = tip; btn.setAttribute("data-tip", tip);
  try { na.setSpeaker(speakerOn); } catch (e) {}
}
function setAudioOut(on) {
  speakerOn = on; localStorage.setItem("dialog_speaker", on ? "1" : "0"); applySpeaker();
  const m = $("speakerMenu"); if (m) m.classList.add("hidden");
}
// Tap the output button → a small "choose output" menu (earpiece / speaker), highlighting
// the current one. Clearer than a blind toggle.
$("toggleSpeaker") && ($("toggleSpeaker").onclick = (e) => {
  e.stopPropagation();
  let menu = $("speakerMenu");
  if (!menu) { menu = document.createElement("div"); menu.id = "speakerMenu"; menu.className = "audio-menu hidden"; document.body.appendChild(menu); }
  menu.innerHTML =
    `<button data-spk="0" class="${!speakerOn ? "sel" : ""}">${window.ICON.earpiece}<span>${t("out_earpiece")}</span></button>` +
    `<button data-spk="1" class="${speakerOn ? "sel" : ""}">${window.ICON.speaker}<span>${t("out_speaker")}</span></button>`;
  menu.querySelectorAll("button").forEach((b) => (b.onclick = () => setAudioOut(b.dataset.spk === "1")));
  const r = $("toggleSpeaker").getBoundingClientRect();
  menu.classList.remove("hidden");
  menu.style.left = zpos(Math.max(8, Math.min(r.left - 40, innerWidth - 180))) + "px";
  menu.style.bottom = zpos((innerHeight - r.top + 10)) + "px";
});
document.addEventListener("click", (e) => { const m = $("speakerMenu"); const b = $("toggleSpeaker"); if (m && !m.contains(e.target) && b && !b.contains(e.target)) m.classList.add("hidden"); });
async function populateDevices() {
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const fill = (sel, kind, cur, label) => { sel.innerHTML = ""; devs.filter((d) => d.kind === kind).forEach((d, i) => { const o = document.createElement("option"); o.value = d.deviceId; o.textContent = d.label || label + " " + (i + 1); if (d.deviceId === cur) o.selected = true; sel.appendChild(o); }); };
    fill($("micSelect"), "audioinput", call.audioInId, "Mic");
    const spk = $("spkSelect"); fill(spk, "audiooutput", call.audioOutId, "Speaker");
    if (!("setSinkId" in HTMLMediaElement.prototype)) { spk.style.display = "none"; if (spk.previousElementSibling) spk.previousElementSibling.style.display = "none"; }
  } catch {}
}
$("micSelect").onchange = () => micPick($("micSelect").value);
$("spkSelect").onchange = () => { call.audioOutId = $("spkSelect").value; audioEls.forEach(applySinkId); if (call.room) call.room.switchActiveDevice("audiooutput", call.audioOutId).catch(() => {}); saveDevicePrefs(); };

// Устройства — сохранение и загрузка из localStorage
const DEVICE_KEY = "dialog_devices";
function loadDevicePrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(DEVICE_KEY));
    if (saved) {
      if (saved.audioInId) call.audioInId = saved.audioInId;
      if (saved.audioOutId) call.audioOutId = saved.audioOutId;
      if (saved.camId) call.camId = saved.camId;
      if (saved.ns !== undefined) call.ns = saved.ns;
    }
  } catch {}
}
function saveDevicePrefs() {
  try { localStorage.setItem(DEVICE_KEY, JSON.stringify({ audioInId: call.audioInId, audioOutId: call.audioOutId, camId: call.camId, ns: call.ns })); } catch {}
}
async function populateDeviceSettings() {
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const fill = (sel, kind, cur, label) => { sel.innerHTML = ""; devs.filter((d) => d.kind === kind).forEach((d, i) => { const o = document.createElement("option"); o.value = d.deviceId; o.textContent = d.label || label + " " + (i + 1); if (d.deviceId === cur) o.selected = true; sel.appendChild(o); }); };
    fill($("settingsMicSelect"), "audioinput", call.audioInId, "Mic");
    const spk = $("settingsSpkSelect"); fill(spk, "audiooutput", call.audioOutId, "Speaker");
    if (!("setSinkId" in HTMLMediaElement.prototype)) spk.style.display = "none";
    fill($("settingsCamSelect"), "videoinput", call.camId, "Camera");
    const snt = $("settingsNoiseToggle"); if (snt) snt.classList.toggle("on", call.ns);
  } catch {}
}
$("settingsMicSelect").onchange = () => micPick($("settingsMicSelect").value);
$("settingsSpkSelect").onchange = () => { call.audioOutId = $("settingsSpkSelect").value; audioEls.forEach(applySinkId); if (call.room) call.room.switchActiveDevice("audiooutput", call.audioOutId).catch(() => {}); saveDevicePrefs(); };
$("settingsCamSelect").onchange = async () => { call.camId = $("settingsCamSelect").value; if (call.room) { try { await call.room.switchActiveDevice("videoinput", call.camId); } catch {} } saveDevicePrefs(); };
$("settingsNoiseToggle") && ($("settingsNoiseToggle").onclick = async () => {
  rnnOn = !rnnOn;
  $("settingsNoiseToggle").classList.toggle("on", rnnOn);
  const nt = $("rnnToggle"); if (nt) nt.classList.toggle("on", rnnOn);
  localStorage.setItem("dialog_rnn", rnnOn ? "1" : "0");
  await applyRnnoise(rnnOn);
});

// ⛶ Большой экран: звонок открывается в отдельном окне и разворачивается на весь экран.
// Это заменяет и старый in-page фуллскрин, и кнопку поп-аута — теперь одна кнопка.
// Call-control icons now come from the Lucide set (see public/js/icons.js):
// window.ICON.monitor (screen-share) and window.ICON.expand (maximize).

// ---- Big screen: fullscreen the whole call view in-place (robust, works in
// the browser and the desktop app — no popup window). Toggle with the button
// or Esc. Uses the native Fullscreen API, same as clicking a stream tile.
// ── Big screen / fullscreen call (Discord-style) ──────────────────────────
// Fullscreen the call stage; a clicked stream is spotlighted big (not opened
// in the browser's native video player); the controls auto-hide.
const callStageEl = () => $("callStage");
// iOS Safari has no element-level Fullscreen API, so fall back to a fixed
// overlay (.manual-fs). manualFs tracks that mode; both paths run applyFsState.
let manualFs = false;
function nativeFsSupported() { const st = callStageEl(); return !!st && !!(st.requestFullscreen || st.webkitRequestFullscreen); }
function isCallFullscreen() { const st = callStageEl(); return manualFs || (!!st && (document.fullscreenElement === st || document.webkitFullscreenElement === st)); }
function enterCallFullscreen() {
  const st = callStageEl(); if (!st) return;
  if (nativeFsSupported()) { (st.requestFullscreen || st.webkitRequestFullscreen).call(st); }
  else { manualFs = true; applyFsState(true); }
}
function exitCallFullscreen() {
  if (manualFs) { manualFs = false; applyFsState(false); return; }
  (document.exitFullscreen || document.webkitExitFullscreen || (() => {})).call(document);
}
// Spotlight a tile. If not already fullscreen, go fullscreen first and apply the
// focus once the fullscreenchange lands (so the strip is built in fs context).
let pendingFocusId = null;
function watchStream(tile) {
  if (isCallFullscreen()) focusTile(tile);
  else { pendingFocusId = tile.id; enterCallFullscreen(); }
}
function toggleFsBar() {
  const st = callStageEl(); if (!st) return;
  if (st.classList.contains("controls-on")) fsHideControls(); else fsShowControls();
}
// Click/double-click behaviour on tiles (delegated so it covers webcams, screen
// shares and dynamically-added tiles):
//   • grid tile  → single click zooms/spotlights it
//   • focused    → single click toggles the control bar, double-click → grid
// ════════════════════════════════════════════════════════════════════════════
// WhatsApp-style phone call + native Picture-in-Picture
// ════════════════════════════════════════════════════════════════════════════
// On a phone, a 1-to-1 call opens like WhatsApp: the other person fills the
// screen and your own camera rides in a small rounded thumbnail you can drag to
// any corner. Group calls keep the grid. Independently, a real OS picture-in-
// picture pops the active video out of the page so the call keeps playing while
// you use another app (a proper "phone call" that survives leaving Dialog).

// ── Native OS Picture-in-Picture ────────────────────────────────────────────
const PIP_OK = (() => {
  try { const v = document.createElement("video"); return document.pictureInPictureEnabled === true || typeof v.webkitSetPresentationMode === "function"; }
  catch { return false; }
})();
// The video most worth popping out: the spotlighted stream, else the remote
// (DM peer / a screen share), else your self-view — whichever actually has media.
function pipVideo() {
  const vid = (el) => el && el.querySelector("video");
  const live = (v) => v && v.srcObject;
  let v = vid(vGrid.querySelector(".tile.focused"));
  if (!live(v)) v = vid(vGrid.querySelector(".tile.screen")) || v;
  if (!live(v)) v = vid(vGrid.querySelector(".tile:not(.me):not(.screen)")) || v;
  if (!live(v)) v = vid($("tile-me")) || v;
  return live(v) ? v : null;
}
async function requestPip(v) {
  if (!v) return false;
  try {
    if (v.requestPictureInPicture) { await v.requestPictureInPicture(); return true; }
    if (v.webkitSetPresentationMode) { v.webkitSetPresentationMode("picture-in-picture"); return true; }
  } catch (e) {}
  return false;
}
async function togglePip() {
  if (document.pictureInPictureElement) { try { await document.exitPictureInPicture(); } catch {} return; }
  await requestPip(pipVideo());
}
function exitPipIfAny() { try { if (document.pictureInPictureElement) document.exitPictureInPicture(); } catch {} }
(function initPip() {
  const btn = $("pipBtn"); if (!btn || !PIP_OK) return;
  btn.onclick = (e) => { e.stopPropagation(); togglePip(); };
  document.addEventListener("enterpictureinpicture", () => btn.classList.add("active"));
  document.addEventListener("leavepictureinpicture", () => btn.classList.remove("active"));
  // Best-effort auto-PiP: when you leave the app mid-call, pop the video out so
  // the call stays visible. Browsers may block this without activation — hence
  // the button as the reliable path; failures are silently ignored.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && call.active && !document.pictureInPictureElement) {
      const v = pipVideo(); if (v && v.requestPictureInPicture) v.requestPictureInPicture().catch(() => {});
    }
  });
})();

// ── WhatsApp 1-to-1 layout + draggable self-view thumbnail ──────────────────
function waEligible() {
  const st = $("callStage");
  return isMobile() && call.active && call.kind === "dm"
    && !st.classList.contains("hidden") && !st.classList.contains("fs-call")
    && vGrid.querySelectorAll(".tile.screen:not(.tile-leaving)").length === 0
    && vGrid.querySelectorAll(".tile:not(.screen):not(.tile-leaving)").length === 2;   // you + one peer
}
let waCorner = (() => { try { return localStorage.getItem("dialog_wa_corner") || "tr"; } catch { return "tr"; } })();
// Who's big and who's the thumbnail. Tap the thumbnail to swap (WhatsApp/Telegram) — you can
// look at yourself full screen and your friend small, and back.
let waSwapped = false, waSwapAt = 0;
function waRoles() {
  const me = $("tile-me"), other = vGrid.querySelector(".tile:not(.me):not(.screen):not(.tile-leaving)");
  return waSwapped ? { big: me, pip: other } : { big: other, pip: me };
}
function applyWaCorner() {
  vGrid.querySelectorAll(".tile").forEach((t) => { t.classList.remove("wa-tl", "wa-tr", "wa-bl", "wa-br"); });
  const { pip } = waRoles(); if (!pip) return;
  pip.classList.add("wa-" + waCorner);
  pip.style.left = pip.style.top = pip.style.right = pip.style.bottom = "";   // let the corner class position it
}
function syncWa() {
  const st = $("callStage"), on = waEligible();
  st.classList.toggle("wa-call", on);
  vGrid.querySelectorAll(".tile").forEach((t) => t.classList.remove("wa-big", "wa-pip"));
  if (on) { const { big, pip } = waRoles(); if (big) big.classList.add("wa-big"); if (pip) pip.classList.add("wa-pip"); applyWaCorner(); }
  else st.classList.remove("wa-hide");
  if ($("pipBtn")) $("pipBtn").classList.toggle("hidden", !(call.active && PIP_OK));
}
// Drag the self-view PiP and snap it to the nearest corner (remembered).
let waDrag = null;
vGrid.addEventListener("pointerdown", (e) => {
  const st = $("callStage"); if (!st.classList.contains("wa-call")) return;
  const me = e.target.closest(".tile.wa-pip"); if (!me) return;   // the thumbnail (you, or them when swapped)
  e.preventDefault();
  const r = me.getBoundingClientRect();
  waDrag = { id: e.pointerId, me, dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height, x0: e.clientX, y0: e.clientY, moved: false };
  try { me.setPointerCapture(e.pointerId); } catch {}
  me.classList.add("dragging");
});
vGrid.addEventListener("pointermove", (e) => {
  if (!waDrag || e.pointerId !== waDrag.id) return;
  if (!waDrag.moved && Math.hypot(e.clientX - waDrag.x0, e.clientY - waDrag.y0) < 6) return;   // still a tap
  waDrag.moved = true;
  const sr = $("callStage").getBoundingClientRect();
  let x = e.clientX - waDrag.dx - sr.left, y = e.clientY - waDrag.dy - sr.top;
  x = Math.max(6, Math.min(sr.width - waDrag.w - 6, x));
  y = Math.max(6, Math.min(sr.height - waDrag.h - 6, y));
  Object.assign(waDrag.me.style, { left: zpos(x) + "px", top: zpos(y) + "px", right: "auto", bottom: "auto" });
});
function waDragEnd(e) {
  if (!waDrag || e.pointerId !== waDrag.id) return;
  const me = waDrag.me, sr = $("callStage").getBoundingClientRect();
  me.classList.remove("dragging");
  if (!waDrag.moved) { waDrag = null; waSwapped = !waSwapped; waSwapAt = Date.now(); syncWa(); return; }   // a tap swaps big ↔ small
  const cx = (parseFloat(me.style.left) || 0) * uiZoom + waDrag.w / 2;   // style px are zoomed-page px
  const cy = (parseFloat(me.style.top) || 0) * uiZoom + waDrag.h / 2;
  waCorner = (cy < sr.height / 2 ? "t" : "b") + (cx < sr.width / 2 ? "l" : "r");
  try { localStorage.setItem("dialog_wa_corner", waCorner); } catch {}
  applyWaCorner();
  waDrag = null;
}
vGrid.addEventListener("pointerup", waDragEnd);
vGrid.addEventListener("pointercancel", waDragEnd);
// Rotating a phone stays "mobile" (portrait and landscape both match PHONE_MQ),
// so no matchMedia change fires — re-sync the call layout on resize/rotate so
// pip-grid / wa-call recompute for the new orientation instead of going stale.
let _callRelayoutRaf = 0;
function relayoutCall() { cancelAnimationFrame(_callRelayoutRaf); _callRelayoutRaf = requestAnimationFrame(() => { if (call.active) syncCallUI(); else syncWa(); }); }
window.addEventListener("resize", relayoutCall);
window.addEventListener("orientationchange", () => setTimeout(relayoutCall, 250));

// ── Drag to rearrange (desktop gallery) ─────────────────────────────────────
// Grab a tile, drag it, drop it where you want it: it follows the pointer, the others slide
// aside (FLIP animation) and the order sticks for this call (people who join later go at the
// end and don't reshuffle anyone). A press that doesn't travel 6 px stays a normal click.
let tileDrag = null, tileDragJustEnded = 0;
const tileOrder = [];   // tile ids in the user's order, for this call
function flipTiles(mutate) {
  const tiles = [...vGrid.querySelectorAll(":scope > .tile:not(.dragging)")];
  const before = new Map(tiles.map((t) => [t, t.getBoundingClientRect()]));
  mutate();
  for (const t of tiles) {
    const a = before.get(t), b = t.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (dx || dy) t.animate([{ transform: `translate(${zpos(dx)}px, ${zpos(dy)}px)` }, { transform: "none" }], { duration: 180, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }
}
vGrid.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !vGrid.classList.contains("gal") || isMobile()) return;
  if (e.target.closest(".tile-ctrl, .tile-expand, button, input, .vz-chip")) return;
  const tile = e.target.closest(".tile"); if (!tile || tile.parentElement !== vGrid) return;
  tileDrag = { tile, id: e.pointerId, x0: e.clientX, y0: e.clientY, on: false };
});
window.addEventListener("pointermove", (e) => {
  const d = tileDrag; if (!d || e.pointerId !== d.id) return;
  const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
  if (!d.on) {
    if (Math.hypot(dx, dy) < 6) return;
    d.on = true; d.tile.classList.add("dragging"); vGrid.classList.add("rearranging");
    try { d.tile.setPointerCapture(e.pointerId); } catch {}
  }
  d.tile.style.transform = `translate(${zpos(dx)}px, ${zpos(dy)}px) scale(1.03)`;
  // Which tile is under the pointer? Drop before it on its left half, after it on its right.
  d.tile.style.pointerEvents = "none";
  const over = document.elementFromPoint(e.clientX, e.clientY);
  d.tile.style.pointerEvents = "";
  const target = over && over.closest(".tile");
  if (!target || target === d.tile || target.parentElement !== vGrid) return;
  const r = target.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
  const ref = after ? target.nextSibling : target;
  if (ref === d.tile || (ref && ref.previousSibling === d.tile && !after)) return;
  const prev = d.tile.getBoundingClientRect();
  flipTiles(() => vGrid.insertBefore(d.tile, ref));
  // Keep the dragged tile under the pointer after it moved in the DOM.
  const now = d.tile.getBoundingClientRect();
  d.x0 += now.left - prev.left; d.y0 += now.top - prev.top;
  d.tile.style.transform = `translate(${zpos(e.clientX - d.x0)}px, ${zpos(e.clientY - d.y0)}px) scale(1.03)`;
});
function endTileDrag(e) {
  const d = tileDrag; if (!d || (e && e.pointerId !== d.id)) return;
  tileDrag = null;
  if (!d.on) return;
  tileDragJustEnded = Date.now();
  const t = d.tile, from = t.getBoundingClientRect();
  t.style.transform = ""; t.classList.remove("dragging"); vGrid.classList.remove("rearranging");
  const to = t.getBoundingClientRect();
  t.animate([{ transform: `translate(${zpos(from.left - to.left)}px, ${zpos(from.top - to.top)}px) scale(1.03)` }, { transform: "none" }], { duration: 160, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  tileOrder.length = 0; vGrid.querySelectorAll(":scope > .tile").forEach((x) => x.id && tileOrder.push(x.id));
}
window.addEventListener("pointerup", endTileDrag);
window.addEventListener("pointercancel", endTileDrag);
// A drop must not also count as a click (which would spotlight / toggle the tile).
vGrid.addEventListener("click", (e) => { if (Date.now() - tileDragJustEnded < 250) { e.stopPropagation(); e.preventDefault(); } }, true);
// Re-apply the user's order when a tile is (re)created mid-call; unknown tiles keep their place at the end.
function applyTileOrder() {
  if (!tileOrder.length) return;
  for (const id of tileOrder) { const el = document.getElementById(id); if (el && el.parentElement === vGrid) vGrid.appendChild(el); }
}
let tileClickTimer = 0;
vGrid.addEventListener("click", (e) => {
  if (e.target.closest(".tile-ctrl")) return; // per-user mute/volume
  if (e.target.closest(".vz-chip")) return;   // the zoom/reset chip handles itself
  const tile = e.target.closest(".tile"); if (!tile) return;
  e.stopPropagation();
  if ($("callMore") && $("callMore").classList.contains("open")) setCallMore(false); // a tap elsewhere dismisses the ⋮ menu (stopPropagation would hide it from the doc handler)
  if (vzActive()) return;                      // this "click" was the tail of a pan/pinch
  // WhatsApp mode: the self PiP is drag-only; tapping the big remote toggles the chrome.
  const st = $("callStage");
  if (st.classList.contains("wa-call")) {
    // The self PiP is drag-only (its click target is itself); tapping the big
    // remote toggles the chrome. A drag ends with the click on the self tile, so
    // the me-check already stops a drag from toggling — no timing guard needed.
    // (the click that follows a swap-tap lands on what is now the BIG tile — not a chrome toggle)
    if (!tile.classList.contains("wa-pip") && Date.now() - waSwapAt > 400) st.classList.toggle("wa-hide");
    return;
  }
  clearTimeout(tileClickTimer);
  tileClickTimer = setTimeout(() => {
    if (vzActive()) return;
    if (isCallFullscreen()) {
      if (tile.classList.contains("focused")) toggleFsBar();
      else focusTile(tile);
    } else {
      watchStream(tile); // docked: zoom into fullscreen spotlight
    }
  }, 230);
});
vGrid.addEventListener("dblclick", (e) => {
  const tile = e.target.closest(".tile"); if (!tile) return;
  e.stopPropagation(); clearTimeout(tileClickTimer);
  if (tile.classList.contains("focused")) {
    if (vZoom.scale > 1.01) vzReset();   // first double-tap zooms back out…
    else focusTile(null);                 // …then returns to the grid
  } else watchStream(tile); // zoom (enters fullscreen from the dock if needed)
});
// Right-click on tile → volume popup
vGrid.addEventListener("contextmenu", (e) => {
  const tile = e.target.closest(".tile");
  if (!tile) return;
  const identity = tile.dataset.identity;
  if (!identity) return;
  e.preventDefault();
  openStreamVolPopup(tile, identity, e);
});
// Long-press on tile (mobile) → volume popup
let tileHoldTimer = 0;
vGrid.addEventListener("touchstart", (e) => {
  if (e.touches && e.touches.length > 1) { clearTimeout(tileHoldTimer); return; } // a pinch, not a long-press
  const tile = e.target.closest(".tile");
  if (!tile) return;
  const identity = tile.dataset.identity;
  if (!identity) return;
  const tp = e.touches && e.touches[0];
  clearTimeout(tileHoldTimer);
  tileHoldTimer = setTimeout(() => {
    try { navigator.vibrate && navigator.vibrate(15); } catch {}
    openStreamVolPopup(tile, identity, { preventDefault() {}, clientX: tp ? tp.clientX : innerWidth / 2, clientY: tp ? tp.clientY : innerHeight / 2 });
  }, 480);
}, { passive: true });
const cancelTileHold = () => clearTimeout(tileHoldTimer);
vGrid.addEventListener("touchend", cancelTileHold);
vGrid.addEventListener("touchmove", cancelTileHold, { passive: true });
vGrid.addEventListener("touchcancel", cancelTileHold);

// Auto-hiding controls: cursor move (desktop) shows them; tap toggles (mobile);
// they fade away after 5s of no interaction.
let fsHideTimer = 0;
function fsShowControls() { const st = callStageEl(); if (!st) return; st.classList.add("controls-on"); clearTimeout(fsHideTimer); fsHideTimer = setTimeout(() => st.classList.remove("controls-on"), 5000); }
function fsHideControls() { clearTimeout(fsHideTimer); const st = callStageEl(); if (st) st.classList.remove("controls-on"); }
function fsBackgroundTap(e) {
  if (e.target.closest(".call-bar") || e.target.closest(".tile")) return; // controls / streams handle their own taps
  const st = callStageEl(); if (!st) return;
  if (st.classList.contains("controls-on")) fsHideControls(); else fsShowControls();
}
// Enter/exit setup shared by the native Fullscreen API and the iOS overlay.
function applyFsState(on) {
  const st = callStageEl(); if (!st) return;
  const btn = $("expandBtn"), facesBtn = $("toggleFaces");
  if (btn) { btn.classList.toggle("active", on); btn.innerHTML = window.ICON[on ? "shrink" : "expand"]; }
  st.classList.toggle("fs-call", on);
  scheduleFsLayout();
  st.classList.toggle("manual-fs", on && manualFs);
  if (on) {
    vGrid.classList.remove("pip-grid");
    vGrid.classList.add("fs");
    // Apply a spotlight requested from the docked view, else balanced grid.
    const pending = pendingFocusId && $(pendingFocusId); pendingFocusId = null;
    if (pending) focusTile(pending);
    else if (vGrid.classList.contains("has-focus")) buildStrip();
    else scheduleFsLayout();
    fsShowControls();
    st.addEventListener("mousemove", fsShowControls);
    st.addEventListener("touchstart", fsBackgroundTap, { passive: true });
    st.addEventListener("click", fsBackgroundTap);
    window.addEventListener("resize", scheduleFsLayout);
  } else {
    // Leaving fullscreen: dissolve the strip, drop the spotlight, restore dock.
    fsRestore($("screenModal")); // move the screen dialog back to the body
    vzUnbind();
    dissolveStrip();
    vGrid.classList.remove("fs", "has-focus", "faces-hidden");
    vGrid.querySelectorAll(".tile.focused").forEach((tl) => tl.classList.remove("focused"));
    vGrid.style.removeProperty("--fs-cols"); vGrid.style.removeProperty("--fs-tw");
    vGrid.classList.toggle("pip-grid", isMobile() && !st.classList.contains("hidden"));
    if (facesBtn) facesBtn.classList.remove("active");
    fsHideControls();
    st.removeEventListener("mousemove", fsShowControls);
    st.removeEventListener("touchstart", fsBackgroundTap);
    st.removeEventListener("click", fsBackgroundTap);
    window.removeEventListener("resize", scheduleFsLayout);
  }
}
(function initBigScreen() {
  const btn = $("expandBtn");
  if (btn) {
    btn.innerHTML = window.ICON.expand;
    btn.onclick = () => { if (!call.active) return; isCallFullscreen() ? exitCallFullscreen() : enterCallFullscreen(); };
  }
  // Hide/show the participant strip under the spotlighted stream (animated).
  const facesBtn = $("toggleFaces");
  if (facesBtn) {
    facesBtn.innerHTML = window.ICON.users;
    facesBtn.onclick = () => { const hidden = vGrid.classList.toggle("faces-hidden"); facesBtn.classList.toggle("active", hidden); };
  }
  const onFsChange = () => { if (!manualFs) applyFsState(isCallFullscreen()); };
  // Esc leaves fullscreen even when it's our in-page overlay (iOS / blocked Fullscreen API),
  // which the browser's own Esc handling doesn't know about.
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && manualFs && call.active) exitCallFullscreen(); });
  document.addEventListener("fullscreenchange", onFsChange);
  document.addEventListener("webkitfullscreenchange", onFsChange);
})();

// Keep-alive (не глушить звонок в фоне)
let keepAlive = null, wakeLock = null;
function startKeepAlive() {
  const ctx = ensureAudioCtx();
  if (ctx && !keepAlive) { const osc = ctx.createOscillator(), g = ctx.createGain(); g.gain.value = 0.0001; osc.frequency.value = 30; osc.connect(g); g.connect(ctx.destination); osc.start(); keepAlive = { osc, g }; }
  if ("mediaSession" in navigator) { try { navigator.mediaSession.metadata = new MediaMetadata({ title: t("t_call"), artist: "Dialog" }); navigator.mediaSession.playbackState = "playing"; navigator.mediaSession.setActionHandler("stop", () => endCall()); } catch {} }
  requestWakeLock();
}
function stopKeepAlive() { if (keepAlive) { try { keepAlive.osc.stop(); keepAlive.osc.disconnect(); keepAlive.g.disconnect(); } catch {} keepAlive = null; } if ("mediaSession" in navigator) { try { navigator.mediaSession.playbackState = "none"; navigator.mediaSession.metadata = null; } catch {} } if (wakeLock) { try { wakeLock.release(); } catch {} wakeLock = null; } }
// Матрица-фон звонка (затемнённая)
let callMatrixRaf = 0;
function startCallMatrix() {
  const c = $("callMatrix"); if (!c) return; const ctx = c.getContext("2d");
  const chars = "アイウエオカキ0123456789ABCDEF<>/{}".split(""); let cols = 0, drops = [];
  // Every theme but Matrix hides this canvas (display:none), and Matrix shows it at 5% opacity —
  // yet it used to repaint full-size at 60fps for the whole call. Now: 24fps, and no drawing at
  // all while it has no box. Size is re-read once a second (a theme switch mid-call still works).
  let last = 0, sampled = -1e9, cw = 0, ch = 0;
  const frame = (now = performance.now()) => {
    // Вкладка скрыта — пауза canvas: снижаем нагрузку на CPU в фоне; возобновляется через visibilitychange.
    if (document.hidden) { callMatrixRaf = 0; return; }
    callMatrixRaf = requestAnimationFrame(frame);
    if (now - sampled > 1000) { sampled = now; cw = c.clientWidth; ch = c.clientHeight; }
    if (!cw || now - last < 41) return;
    last = now;
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; cols = Math.floor(c.width / 16); drops = new Array(cols).fill(0).map(() => Math.random() * -50); }
    ctx.fillStyle = "rgba(0,7,0,0.09)"; ctx.fillRect(0, 0, c.width, c.height); ctx.font = "14px monospace";
    for (let i = 0; i < cols; i++) { ctx.fillStyle = Math.random() > 0.98 ? "#b6ffd2" : "#00ff5a"; ctx.fillText(chars[(Math.random() * chars.length) | 0], i * 16, drops[i] * 16); if (drops[i] * 16 > c.height && Math.random() > 0.975) drops[i] = 0; drops[i]++; }
  };
  cancelAnimationFrame(callMatrixRaf); frame();
}
function stopCallMatrix() { cancelAnimationFrame(callMatrixRaf); callMatrixRaf = 0; const c = $("callMatrix"); if (c) { const x = c.getContext("2d"); x && x.clearRect(0, 0, c.width, c.height); } }
async function requestWakeLock() { if (!("wakeLock" in navigator)) return; try { wakeLock = await navigator.wakeLock.request("screen"); } catch {} }
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    if (call.active) { requestWakeLock(); vGrid.querySelectorAll("video").forEach((v) => v.play().catch(() => {}));
      if (!callMatrixRaf) startCallMatrix(); // матрица стояла на паузе на скрытой вкладке — вернём её
    }
    if (profile && myRoom) setTimeout(markDeliveredSeenUpToLast, 50); // пометить просмотренным при возврате на вкладку
  }
});

// ---------- Входящий звонок (поп-ап + рингтон + cava) ----------
const ring = { audio: null, raf: 0, data: null, bars: [], analyser: null, toneLoop: null };
// Ригнтон целиком на WebAudio (синтез). Файл /src/Ringtone.mp3 НЕ требуется:
// два коротких аккорда minor-септимы, повтор каждые 4.5 с — после минуты звонка не душно.
// Cava-визуализация рисует симулированный паттерн (см. startCava — ветка при ring.analyser == null).
const RING_NOTES = [
  [440, 0.42, 0.06], [659, 0.42, 0.05], [554, 0.42, 0.04],   // аккорд 1: A + E + C# (Am7-flavor)
  [0,   0.18, 0],                                              // малая пауза
  [494, 0.42, 0.05], [659, 0.42, 0.05], [587, 0.42, 0.04],   // аккорд 2: чуть выше (B + E + D)
  [0,   0.20, 0],                                              // длинная пауза
];
function playRingChord() {
  const ctx = ensureAudioCtx(); if (!ctx) return;
  let t0 = ctx.currentTime + 0.04;
  RING_NOTES.forEach(([f, d, v]) => {
    if (!f) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.value = f;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(v, t0 + 0.04);
    g.gain.setValueAtTime(v, t0 + d - 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    o.connect(g); g.connect(ctx.destination); if (ring.analyser) g.connect(ring.analyser); // feed CAVA
    o.start(t0); o.stop(t0 + d + 0.02);
    t0 += d + 0.06;
  });
}
// /ringtone.mp3 — основной путь для рингтона (HTMLAudioElement loop=true).
//   Cava-анимация (#cavaCanvas) запускается всегда.
//   Если файл 404 / NotSupportedError → постоянная отключка mp3 (ringMp3Disabled), на каждом
//   следующем звонке идём сразу в синтезатор (чтобы не спамить 404 в консоли).
//   Если autoplay заблокирован браузером (NotAllowedError — типично до первого user-gesture)
//   → только этот звонок уходит в синтезатор; mp3 пробуем снова на следующем звонке.
let ringAudioEl = null;
let ringMp3Disabled = false;
let ringSrcNode = null; // MediaElementSource for the mp3 (created once) → feeds the analyser
// Shared analyser the CAVA reads from, so the bars react to the ACTUAL ringtone audio
// (both the mp3 and the synth chord) instead of the sine-wave placeholder.
function ensureRingAnalyser() {
  const ctx = ensureAudioCtx(); if (!ctx || ring.analyser) return ring.analyser;
  try {
    const an = ctx.createAnalyser(); an.fftSize = 128; an.smoothingTimeConstant = 0.72;
    an.connect(ctx.destination);
    ring.analyser = an; ring.data = new Uint8Array(an.frequencyBinCount);
  } catch { ring.analyser = null; }
  return ring.analyser;
}
function startRingtone() {
  if (ring.audio) return; // двойной вызов не заводит второй луп
  ensureAudioCtx();
  ensureRingAnalyser();
  startCava();
  // A ringtone dropped into public/src/sounds/ wins; otherwise the bundled public/ringtone.mp3.
  if (!ringAudioEl) {
    ringAudioEl = new Audio(soundUrls.get("ringtone") || "/ringtone.mp3");
    ringAudioEl.loop = true;
    ringAudioEl.preload = "none";
    ringAudioEl.addEventListener("error", () => { console.warn("ringtone.mp3 failed to load"); }, { once: true });
  }
  ring.audio = { mp3: true };
  // Route the mp3 through the analyser so CAVA reacts to it (once per element).
  if (ring.analyser && !ringSrcNode && audioCtx) {
    try { ringSrcNode = audioCtx.createMediaElementSource(ringAudioEl); ring.gain = audioCtx.createGain(); ringSrcNode.connect(ring.gain); ring.gain.connect(ring.analyser); }
    catch { ringSrcNode = null; }
  }
  if (ringSrcNode && ring.gain) { ring.gain.gain.value = sndVol("volRing"); ringAudioEl.volume = 1; }
  else ringAudioEl.volume = sndVol("volRing");
  ringAudioEl.currentTime = 0;
  const p = ringAudioEl.play();
  if (p && typeof p.catch === "function") p.catch((e) => console.warn("ringtone play blocked:", e && e.name));
}
function startRingtoneSynth() {
  // Старая логика рингтона (WebAudio chord каждые 4.5с) — fallback, если /ringtone.mp3 отсутствует
  // или autoplay заблокирован в этом звонке. startRingtone-ом вызывается, не напрямую.
  if (ring.toneLoop) return;
  ring.audio = { synth: true };
  playRingChord();
  ring.toneLoop = setInterval(playRingChord, 4500);
}
// Outgoing "calling…" tone: plays while you sit alone in a DM call waiting for them to pick
// up, and stops the moment their peer connection appears (or the call ends).
let ringbackEl = null, ringbackLoop = 0, ringbackT = 0;
function scheduleRingback() {
  clearTimeout(ringbackT);
  // call-state lands within a few hundred ms; if they were already in the call, no tone at all.
  ringbackT = setTimeout(() => { if (call.active && call.kind === "dm" && call.peers && !call.peers.size) startRingback(); }, 600);
}
function startRingback() {
  stopRingback();
  const url = soundUrls.get("ringback");
  if (url) {
    if (!ringbackEl) { ringbackEl = new Audio(url); ringbackEl.loop = true; }
    applySinkId(ringbackEl); ringbackEl.volume = sndVol("volRingback"); ringbackEl.currentTime = 0; ringbackEl.play().catch(() => {});
  } else {
    const tone = () => { beep(440, 0.9, 0.03); beep(480, 0.9, 0.03); };
    tone(); ringbackLoop = setInterval(tone, 3000);
  }
  ringbackT = setTimeout(stopRingback, 60000);   // nobody answered — don't drone on forever
}
function stopRingback() {
  clearTimeout(ringbackT); ringbackT = 0;
  clearInterval(ringbackLoop); ringbackLoop = 0;
  if (ringbackEl) { try { ringbackEl.pause(); } catch {} }
}
function stopRingtone() {
  clearInterval(ring.toneLoop); ring.toneLoop = null;
  if (ringAudioEl) { try { ringAudioEl.pause(); ringAudioEl.currentTime = 0; } catch {} }
  ring.audio = null;
  cancelAnimationFrame(ring.raf); ring.raf = 0;
  const c = $("cavaCanvas"); if (c) c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
}

function startCava() {
  const canvas = $("cavaCanvas"), toast = $("callToast"); if (!canvas) return; const cx = canvas.getContext("2d"); const N = 48;
  if (ring.bars.length !== N) ring.bars = new Array(N).fill(0); cancelAnimationFrame(ring.raf);
  // Pull the theme accent so the visualizer matches whatever theme is active.
  const cs = getComputedStyle(document.body);
  const rgb = (cs.getPropertyValue("--primary-rgb").trim() || "0,255,90");
  // Size is read at most once a second, and the canvas is only resized when it actually
  // changed: assigning width/height reallocates the backing store, and doing it (plus the
  // layout read right after last frame's style write) every frame was the ring screen's jank.
  let sampled = -1e9, tw = 0, th = 0;
  const frame = (now = performance.now()) => {
    ring.raf = requestAnimationFrame(frame); const dpr = devicePixelRatio || 1;
    if (now - sampled > 1000) { sampled = now; tw = Math.round(toast.clientWidth * dpr); th = Math.round(toast.clientHeight * dpr); }
    if (canvas.width !== tw || canvas.height !== th) { canvas.width = tw; canvas.height = th; }
    const w = canvas.width, h = canvas.height, mid = h / 2; cx.clearRect(0, 0, w, h);
    if (ring.analyser) ring.analyser.getByteFrequencyData(ring.data);
    const bw = w / N; let sum = 0;
    for (let i = 0; i < N; i++) {
      let target;
      if (ring.analyser) target = ring.data[Math.floor((i / N) * ring.data.length * 0.7)] / 255;
      else target = 0.18 + 0.4 * Math.abs(Math.sin(Date.now() / 200 + i * 0.5));
      ring.bars[i] = Math.max(target, ring.bars[i] * 0.85); sum += ring.bars[i];
      // Mirror each bar around the vertical center → a fuller waveform look.
      const bh = Math.max(2 * dpr, ring.bars[i] * h * 0.42);
      const x = i * bw + bw * 0.18, bwe = bw * 0.64;
      const g = cx.createLinearGradient(0, mid - bh, 0, mid + bh);
      g.addColorStop(0, `rgba(${rgb},0.05)`); g.addColorStop(0.5, `rgba(${rgb},0.55)`); g.addColorStop(1, `rgba(${rgb},0.05)`);
      cx.fillStyle = g;
      const r = Math.min(bwe / 2, 3 * dpr);
      if (cx.roundRect) { cx.beginPath(); cx.roundRect(x, mid - bh, bwe, bh * 2, r); cx.fill(); }
      else cx.fillRect(x, mid - bh, bwe, bh * 2);
    }
    // Feed the average level to the avatar pulse (CSS var --ring-level, 0..1).
    if (toast) toast.style.setProperty("--ring-level", (sum / N).toFixed(3));
  };
  frame();
}
// ---- Native (Android app) bridge for the full-screen incoming-call screen ----
const NATIVE = (typeof window.Android !== "undefined" && window.Android) ? window.Android : null;
function nativeIncomingCall(ctx, name, callerLogin) {
  if (!NATIVE || !NATIVE.incomingCall) return false;
  try { NATIVE.incomingCall(ctx ? ctx.room : "", String(name || ""), String(callerLogin || ""), ctx ? String(ctx.title || "") : "", !!(ctx && ctx.kind === "group")); return true; }
  catch (e) { return false; }
}
function nativeCancelIncomingCall() { if (NATIVE && NATIVE.cancelIncomingCall) { try { NATIVE.cancelIncomingCall(); } catch (e) {} } }
// Background mode (native Android only): keep the process/socket alive while signed in so
// messages & calls arrive off-screen. Gated by a preference (default on); no-op on web/desktop.
// Default OFF now that FCM push delivers messages/calls when the app is closed — so no
// persistent "app is running" notification unless the user explicitly opts in.
function bgModeOn() { return localStorage.getItem("dialog_bg") === "1"; }
function applyBackgroundMode() { if (NATIVE && NATIVE.keepAlive) { try { NATIVE.keepAlive(!!token && bgModeOn()); } catch (e) {} } }
// FCM push (native Android): the app delivers its device token here; we register it
// with the server so it can push messages/calls even when the app is fully closed.
function registerFcm(fcmTk) {
  fcmTk = String(fcmTk || "").trim();
  if (!fcmTk || !token) return;
  localStorage.setItem("dialog_fcm", fcmTk);
  api("/api/push/fcm", { token: fcmTk }, "POST").catch(() => {});
}
window.dialogFcmToken = (tk) => { try { registerFcm(tk); } catch (e) {} };
function requestFcmToken() { if (NATIVE && NATIVE.getFcmToken) { try { NATIVE.getFcmToken(); } catch (e) {} } }
function unregisterFcm() {
  const tk = localStorage.getItem("dialog_fcm");
  if (tk) { api("/api/push/fcm/delete", { token: tk }, "POST").catch(() => {}); localStorage.removeItem("dialog_fcm"); }
}
// Native calls these back from the IncomingCallActivity buttons.
window.__dialogCall = {
  answer() { $("toastJoin").onclick && $("toastJoin").onclick(); },
  // "Answer" from the native call screen / notification: join THAT call, even if the ring popup
  // never reached the page (app was closed or asleep).
  answerRoom(room) {
    if (call.active && call.roomKey === room) return;
    if (pendingCall && pendingCall.room === room) { $("toastJoin").onclick(); return; }
    if (!room) return;
    hideToast(); openRoomByKey(room);
    let n = 0; const go = () => { if (call.active) return; if (!socket.connected && ++n < 40) { setTimeout(go, 250); return; } joinCall(); }; setTimeout(go, 300);
  },
  decline(room) { declineCall(room); },
  declineDnd(room) { declineCall(room); try { setMyStatus("dnd"); } catch (e) {} },
  // Ongoing-call notification actions (Mute / End).
  mute() { const b = $("toggleMic"); if (b) b.click(); },
  end() { const b = $("hangUp"); if (b) b.click(); },
};

let toastTimer, pendingCall = null;
function showToast(from, name, ctx) {
  if (isDnd()) return;
  pendingCall = ctx || null; $("toastName").textContent = name;
  let callerLogin = ""; if (ctx?.room?.startsWith("@dm:")) callerLogin = ctx.room.slice(4).split("~").find((l) => l !== profile.login) || "";
  $("toastAvatar").innerHTML = callerLogin ? `<img src="${avaUrl(callerLogin)}" data-fallback="remove"><span>${initials(name)}</span>` : `<span>${initials(name)}</span>`;
  $("toastSub").textContent = ctx && ctx.kind === "group" ? t("ci_incoming_group", { title: ctx.title || "" }) : t("ci_incoming");
  $("callToast").classList.remove("hidden");
  // On the Android app, hand off to the native full-screen call screen (ringtone/vibrate
  // there respects the phone's ringer/DND mode). Otherwise play the in-app ringtone.
  if (!nativeIncomingCall(ctx, name, callerLogin)) startRingtone();
  clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, 60000);
}
function hideToast() { clearTimeout(toastTimer); pendingCall = null; $("callToast").classList.add("hidden"); stopRingtone(); nativeCancelIncomingCall(); }
$("toastJoin").onclick = () => {
  const pc = pendingCall;
  if (pc && pc.room !== myRoom) openRoomByKey(pc.room);   // sets myRoom synchronously
  hideToast(); joinCall();
};
// Decline tells the caller (and silences your other devices) — closing the card used to be
// purely local, so the caller just kept ringing into the void for the full minute.
function declineCall(room) {
  const r = room || (pendingCall && pendingCall.room);
  if (r) socket.emit("call-decline", { room: r });
  hideToast();
}
$("toastClose").onclick = () => declineCall();
// The person you called declined. You stay in the call (they can still join from the chat's
// "Join call" banner); the calling tone stops and the status says so.
socket.on("call-declined", ({ room, name } = {}) => {
  if (!call.active || room !== call.roomKey) return;
  call.declinedBy = name || "";
  stopRingback(); updateCallStatus();
  notify(t("call_declined", { name: name || "" }));
});

// Preferences → back to the new client (/app without the "classic" cookie, see v2.js).
document.getElementById("newUiBtn")?.addEventListener("click", async () => { const { ok } = await api("/api/v2/ui", { classic: false }); if (ok) location.href = "/app"; });

// ---------- Push ----------
let swReg = null;
async function initPush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
  try {
    swReg = await navigator.serviceWorker.register("/sw.js");
    navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "open-room" && e.data.room) { openRoomByKey(e.data.room); if (e.data.autojoin) setTimeout(() => { if (!call.active) joinCall(); }, 1200); } });
    navigator.serviceWorker.addEventListener("message", (e) => { const l = e.data?.type === "open-link" && !e.data.room && e.data.link; if (l && !call.active) location.href = l; });   // an alert that isn't about a chat
    if (Notification.permission === "granted") subscribePush();
    else if (Notification.permission === "default") { const ask = () => { document.removeEventListener("click", ask); Notification.requestPermission().then((p) => { if (p === "granted") subscribePush(); }); }; document.addEventListener("click", ask, { once: true }); }
  } catch (e) { console.log("SW", e.message); }
}
function urlB64ToUint8(b) { const pad = "=".repeat((4 - (b.length % 4)) % 4); const raw = atob((b + pad).replace(/-/g, "+").replace(/_/g, "/")); const a = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) a[i] = raw.charCodeAt(i); return a; }
// Tell the server what to push (a closed app can't be asked): mutes, quiet hours, kinds, previews.
let _pp = 0;
function syncPushPrefs() {
  clearTimeout(_pp);
  _pp = setTimeout(() => {
    if (!token || !profile) return;
    const now = Date.now(), muted = {};
    for (const [r, u] of Object.entries(mutedMap())) if (!u || u > now) muted[r] = u;
    api("/api/push/prefs", { muted, dm: NT.dm !== false, group: NT.group !== false, mention: NT.mention !== false, call: NT.call !== false, friend: NT.friend !== false, invite: NT.invite !== false, preview: NT.preview !== false,
      quiet: { on: !!NT.quiet, from: NT.quietFrom, to: NT.quietTo, tz: new Date().getTimezoneOffset() } }).catch(() => {});
  }, 800);
}
async function subscribePush() {
  syncPushPrefs();
  if (!swReg || !token) return;
  try { const { key } = await (await fetch("/api/push/key")).json(); if (!key) return; let sub = await swReg.pushManager.getSubscription(); if (!sub) sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(key) }); await api("/api/push/subscribe", sub); } catch (e) { console.log("push", e.message); }
}
async function requestMediaPermissions() {
  if (localStorage.getItem("media_perms_done") === "1") return;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    s.getTracks().forEach((t) => t.stop());
  } catch {}
  localStorage.setItem("media_perms_done", "1");
}
function openRoomByKey(room, title) {
  if (!room || !profile) return;
  const kind = room.startsWith("@grp:") ? "group" : "dm";
  const partner = kind === "dm" ? room.slice(4).split("~").find((l) => l !== profile.login) : undefined;
  // An existing chat keeps its name. A passed-in title is only a fallback for a chat we don't
  // have yet — it used to overwrite the name, and a ring's title is the CALLER's header, i.e.
  // your own name, so accepting a call renamed your friend's chat to you.
  const known = chats.get(room)?.name;
  const useTitle = title && !(kind === "dm" && (title === myName || title === profile.login)) ? title : "";
  openChat({ key: room, type: kind, login: partner, id: kind === "group" ? room.slice(5) : undefined, name: known || useTitle || (kind === "dm" ? partner : "Group"), last: "", ts: Date.now(), unread: 0 });
}
// Opened from a notification / the native call screen: /app?room=<key>[&autojoin=1]. Wait for the
// session to be ready (cold starts log in first), open exactly that chat, then join the call.
window.addEventListener("load", () => {
  const p = new URLSearchParams(location.search), r = p.get("room"); if (!r) return;
  let tries = 0;
  const go = () => {
    if (!profile || !socket.connected) { if (++tries < 60) setTimeout(go, 250); return; }
    openRoomByKey(r);
    if (p.get("autojoin")) setTimeout(() => { if (!call.active) joinCall(); }, 600);
    try { history.replaceState(null, "", location.pathname); } catch {}
  };
  setTimeout(go, 400);
});
// The apps ask the page to open what a notification pointed at.
window.__dialogOpen = (link, room) => { if (room) openRoomByKey(room); else if (/^\/go\//.test(link || "") && link !== "/go/") location.href = link; };
// Desktop app: it has no push service, so the page passes on what the server decided is worth a
// notification (mutes, quiet hours and do-not-disturb are already applied there).
const SHELL = window.dialogDesktop && window.dialogDesktop.notify ? window.dialogDesktop : null;
if (SHELL) {
  socket.on("push", (p) => SHELL.notify(p));
  socket.on("read", ({ room } = {}) => { if (room) SHELL.clear(room); });
  socket.on("call-cancelled", ({ room } = {}) => { if (room) SHELL.clearRing(room); });
  SHELL.onLink((link, room) => window.__dialogOpen(link, room));
} else if (window.dialogDesktop && window.dialogDesktop.onNavigateChat) window.dialogDesktop.onNavigateChat((room) => { if (room) openRoomByKey(room); });
// A chat left open on a computer nobody is at must not keep the phone quiet.
{
  let away = null;
  const tell = (force) => { const v = document.hidden || !document.hasFocus(); if (force || v !== away) { away = v; socket.emit("away", v); } };
  socket.on("connect", () => tell(true));
  for (const ev of ["focus", "blur"]) window.addEventListener(ev, () => tell());
  document.addEventListener("visibilitychange", () => tell());
}

// ---------- Соединение ----------
let connEl;
// "io client disconnect" is our own deliberate bounce in enterApp() — not an outage.
socket.on("disconnect", (reason) => { if (reason === "io client disconnect") return; if (!connEl) { connEl = document.createElement("div"); connEl.className = "conn-status"; connEl.setAttribute("role", "status"); connEl.textContent = t("conn_offline"); document.body.appendChild(connEl); } connEl.classList.add("show"); });
// On (re)connect, drop the banner out of the DOM entirely (not just off-screen) so it
// can't bleed its glow over the top edge or intercept clicks while "hidden". Listening
// on "connect" too: a manual socket.connect() never fires the manager's "reconnect".
function hideConnBanner() { if (connEl) { connEl.classList.remove("show"); const el = connEl; connEl = null; setTimeout(() => el.remove(), 400); } }
socket.on("connect", hideConnBanner);
socket.io.on("reconnect", () => {
  hideConnBanner();
  if (token) refreshPresence();
});

// ---------- Ping meter (only during calls) ----------
let serverRegion = "";
socket.on("server-info", (info) => { serverRegion = info.region || ""; });
const pingEl = $("pingMeter");
function updatePing(ms) {
  if (!pingEl) return;
  const region = serverRegion ? serverRegion.toUpperCase() : "";
  pingEl.textContent = "";
  const dot = document.createElement("span");
  dot.style.cssText = "display:inline-block;width:6px;height:6px;border-radius:calc(50% * var(--rc));margin-right:4px;background:currentColor;flex-shrink:0";
  pingEl.appendChild(dot);
  if (region) { const r = document.createElement("span"); r.textContent = region + " "; pingEl.appendChild(r); }
  const v = document.createElement("span"); v.textContent = ms; pingEl.appendChild(v);
  const u = document.createElement("span"); u.textContent = "ms"; pingEl.appendChild(u);
  pingEl.className = "ping-" + (ms < 50 ? "green" : ms < 100 ? "orange" : "red");
}
let pingInterval = null;
function stopPing() {
  clearInterval(pingInterval);
  pingInterval = null;
  if (pingEl) { pingEl.className = ""; pingEl.textContent = ""; pingEl.style.display = "none"; }
}
function startPing() {
  if (pingInterval) clearInterval(pingInterval);
  if (pingEl) pingEl.style.display = "";
  const tick = () => {
    const start = performance.now();
    socket.emit("latency", () => {
      if (!call.active) { stopPing(); return; }
      const rtt = Math.round(performance.now() - start);
      updatePing(rtt);
    });
  };
  tick();
  pingInterval = setInterval(tick, 2000);
}

// ---------- Утилиты ----------
// Instant by default: .messages has scroll-behavior:smooth, so a plain scrollTop assignment
// animated every open from the top of the loaded history down to the newest message.
function scrollDown(smooth = false) { messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: smooth ? "smooth" : "instant" }); }
// Phone: when the keyboard opens (input focus / viewport shrinks), keep the latest messages in view.
$("msgInput") && $("msgInput").addEventListener("focus", () => { setTimeout(scrollDown, 100); setTimeout(scrollDown, 350); });
if (window.visualViewport) window.visualViewport.addEventListener("resize", () => { if (document.activeElement === $("msgInput")) scrollDown(); });
function fmtTime(ts) { return new Date(ts).toLocaleTimeString(window.getLang() === "ru" ? "ru-RU" : "en-GB", { hour: "2-digit", minute: "2-digit" }); }
// Метка дня над лентой: «Today / Yesterday» для свежих суток, иначе локализованная дата.
// Раньше функция была потеряна при рефакторинге (браузер падал в ReferenceError на любом сообщении
// в новичок-комнате, где ещё не выставлен dataset.day) — добавляем обратно.
function dayLabel(dayStr) {
  const d = new Date(dayStr);
  const now = new Date();
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return t("today");
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(d, yest)) return t("yesterday");
  return d.toLocaleDateString(window.getLang() === "ru" ? "ru-RU" : "en-GB", { day: "numeric", month: "long", year: now.getFullYear() === d.getFullYear() ? undefined : "numeric" });
}
// ── CSP-safe delegated handlers ───────────────────────────────────────────────
// A strict Content-Security-Policy (script-src 'self', no unsafe-inline) blocks
// inline on* attributes even on JS-built nodes. These two listeners replace the
// inline onerror= (avatar fallbacks) and onsubmit="return false" that used to be
// sprinkled through the markup, so the policy can stay tight.
document.addEventListener("error", (e) => {
  const el = e.target;
  if (!el || el.tagName !== "IMG") return;
  const fb = el.dataset && el.dataset.fallback;
  if (!fb) return;
  if (fb === "group") { el.onerror = null; el.dataset.fallback = ""; el.src = "/src/group.svg"; }
  else if (fb === "hide") { el.style.display = "none"; }
  else { el.remove(); }   // "remove" — let the initials behind the avatar show
}, true);   // capture: image error events don't bubble
// The initial behind an avatar is only for when there's no photo. Photos with transparent parts
// (logos, cut-outs) let it show through, so once a real image loads its holder gets .img-ok and the
// letter goes. The server answers "no avatar" with a 1×1 transparent PNG — that's not a photo.
document.addEventListener("load", (e) => {
  const el = e.target;
  if (!el || el.tagName !== "IMG" || !el.dataset || el.dataset.fallback === undefined || !el.parentElement) return;
  if (el.naturalWidth <= 1 && el.naturalHeight <= 1) { el.parentElement.classList.remove("img-ok"); el.dispatchEvent(new Event("error")); return; }
  el.parentElement.classList.add("img-ok");
}, true);
document.addEventListener("error", (e) => { const el = e.target; if (el && el.tagName === "IMG" && el.parentElement) el.parentElement.classList.remove("img-ok"); }, true);
document.addEventListener("submit", (e) => {
  if (e.target && e.target.hasAttribute && e.target.hasAttribute("data-nodefault")) e.preventDefault();
}, true);

function escapeHtml(s) { return (s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function linkify(s) { return s.replace(/(https?:\/\/[^\s]+)/g, '<a href="$1" target="_blank" style="color:#7dffaf">$1</a>'); }
// In-app notifications: a small stack of cards (newest on top), not a single text pill.
// notify(text) → a system notice; notify(text, room, { name, login, body }) → a message card with
// the sender's avatar and a preview that opens the chat on click. Hover pauses the timer.
const NOTIF_MS = 4500, NOTIF_MAX = 3;
function notifStack() {
  let st = $("notifStack");
  if (!st) { st = document.createElement("div"); st.id = "notifStack"; st.className = "notif-stack"; st.setAttribute("aria-live", "polite"); document.body.appendChild(st); }
  const host = document.fullscreenElement || document.body;   // fullscreen hides body-level layers
  if (st.parentNode !== host) host.appendChild(st);
  return st;
}
function notify(text, room, o = {}) {
  if (!text) return;
  const st = notifStack();
  // The same chat pinging again refreshes its card instead of stacking duplicates.
  const dup = [...st.children].find((c) => !c.classList.contains("out") && (room ? c.dataset.room === room : !c.dataset.room && c.dataset.text === text));
  if (dup) closeNotif(dup, true);
  const el = document.createElement("div");
  el.className = "notif" + (room ? " notif-msg" : ""); el.dataset.room = room || ""; el.dataset.text = text;
  el.setAttribute("role", "status");
  const title = o.name || "", body = o.body || "";
  const ava = room
    ? `<span class="notif-ava">${o.login ? `<img src="${avaUrl(o.login)}" alt="" data-fallback="remove">` : ""}<span>${escapeHtml(initials(title || o.group || "?"))}</span></span>`
    : `<span class="notif-ico">${(window.ICON && ICON.bell) || ""}</span>`;
  el.innerHTML = ava + `<div class="notif-txt">` +
    (room && title ? `<div class="notif-title">${escapeHtml(title)}${o.group ? `<span class="notif-where"> · ${escapeHtml(o.group)}</span>` : ""}</div><div class="notif-body">${escapeHtml(body || text)}</div>`
                   : `<div class="notif-body notif-solo">${escapeHtml(text)}</div>`) +
    `</div><button class="notif-x" type="button" aria-label="${escapeHtml(t("close") || "Close")}">${(window.ICON && ICON.close) || "✕"}</button><i class="notif-bar"></i>`;
  el.querySelector(".notif-x").onclick = (e) => { e.stopPropagation(); closeNotif(el); };
  if (room) el.onclick = () => { closeNotif(el); if (room !== myRoom) openRoomByKey(room); };
  st.prepend(el);
  while (st.children.length > NOTIF_MAX) st.lastElementChild.remove();
  // Timer that pauses while hovered (the bar shows what's left).
  let left = NOTIF_MS, startedAt = Date.now();
  el.style.setProperty("--nt-left", NOTIF_MS + "ms");   // the bar pauses/resumes in step with the timer
  const arm = () => { startedAt = Date.now(); clearTimeout(el._t); el._t = setTimeout(() => closeNotif(el), left); el.classList.remove("paused"); };
  el.onmouseenter = () => { clearTimeout(el._t); left = Math.max(0, left - (Date.now() - startedAt)); el.classList.add("paused"); };
  el.onmouseleave = arm;
  requestAnimationFrame(() => { el.classList.add("in"); arm(); });
}
function closeNotif(el, instant) {
  if (!el || el.classList.contains("out")) return;
  clearTimeout(el._t);
  if (instant) { el.remove(); return; }
  el.classList.add("out"); setTimeout(() => el.remove(), 260);
}
function dismissNotif(room) {
  const st = $("notifStack");
  if (st) st.querySelectorAll(".notif").forEach((el) => { if (el.dataset.room === room) closeNotif(el); });
  if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
    navigator.serviceWorker.ready.then((reg) =>
      reg.getNotifications().then((ns) => { ns.filter((n) => n.tag === "call:" + room || n.tag === "msg:" + room).forEach((n) => n.close()); })
    );
  }
}

// ---------- Settings overlay (Discord-style, ~80vw × 80vh), status pill, ESC/click-outside ----------
// Все формы (профиль, контакты, темы, настройки группы, новый чат) живут в #settingsOverlay как пейны.
// 5 вкладок: profile / contacts / themes / groups / newchat. Клик по фону или Esc → закрыть.
let settingsOpen = false;
const SETTINGS_TABS = ["profile", "account", "prefs", "notif", "contacts", "themes", "groups", "devices", "dev"];
// ---- Mobile settings: a section LIST that drills into a detail pane with a back button ----
function isMobileView() { return window.matchMedia(PHONE_MQ).matches; }
function settingsCard() { return $("settingsOverlay") && $("settingsOverlay").querySelector(".settings-card"); }
function settingsTabLabel(tab) { const l = $("settingsTabs") && $("settingsTabs").querySelector(`.settings-tab[data-tab="${tab}"] .stab-label`); return l ? l.textContent : t("settings"); }
let mobileDetailTab = null;   // which section the mobile detail view is showing (null = the list)
function updateSettingsHeadTitle() {
  const title = $("settingsTitle"); if (!title) return;
  if (mobileDetailTab) { title.removeAttribute("data-i18n"); title.textContent = settingsTabLabel(mobileDetailTab); }
  else { title.setAttribute("data-i18n", "settings"); title.textContent = t("settings"); }
}
function enterSettingsDetail(tab) {   // show a section's pane (mobile) + back button + section title
  mobileDetailTab = tab;
  const c = settingsCard(); if (c) c.classList.add("mob-detail");
  const b = $("settingsBack"); if (b) b.classList.remove("hidden");
  updateSettingsHeadTitle();
}
function showSettingsList() {         // back to the list (also the desktop / reset state)
  const wasDetail = !!mobileDetailTab;
  mobileDetailTab = null;
  const c = settingsCard();
  if (c) {
    c.classList.remove("mob-detail");
    // Coming back from a section: the list slides in from the left (the pane it replaced
    // arrived from the right), so back reads as a move rather than a swap. Only on the way
    // back — a plain open shouldn't animate, the whole sheet is already sliding up.
    if (wasDetail) { c.classList.add("mob-backing"); setTimeout(() => c.classList.remove("mob-backing"), 320); }
  }
  const b = $("settingsBack"); if (b) b.classList.add("hidden");
  updateSettingsHeadTitle();
}
// `direct` deep-links straight into a section on mobile (contextual openers); otherwise mobile
// lands on the section list. Desktop ignores it (always tabs + pane).
function openSettings(tab, direct) {
  if (!SETTINGS_TABS.includes(tab)) tab = "profile";
  const ov = $("settingsOverlay"); if (!ov) return;
  // Если открываем groups без активной группы — показываем placeholder в пейне (ТОЛЬКО переключаем таб, не перенаправляем).
  // (Сохранение состояния открытого таба важнее, чем автоматический возврат на profile.)
  clearTimeout(settingsResetTimer); // a pending "reset to the list" from a just-closed sheet
  ov.classList.remove("hidden");
  settingsOpen = true;
  switchTab(tab);
  applyI18n(ov); // обновить лейблы и плейсхолдеры (темы/табы называния) — ДО чтения лейбла в заголовок
  if (isMobileView() && direct) enterSettingsDetail(tab); else showSettingsList();
  if (!ov._themesRendered) renderThemes();
  if (tab === "contacts") { loadRelations(); loadMutualCounts(); }
  if (tab === "profile") refreshProfilePane();
  if (tab === "account") refreshAccountPane();
  if (tab === "prefs") refreshPrefsPane();
  if (tab === "notif") ntRender();
  if (tab === "groups") populateGroupSettingsPane();
  if (tab === "devices") populateDeviceSettings();
  // (newchat tab removed 2014 friends-picker flow now lives in #createGroupModal)
  renderChatList($("searchInput").value);
}
let settingsResetTimer = null;
function closeSettings() {
  if (!settingsOpen) return;
  stopSettingsMedia();
  const ov = $("settingsOverlay"); if (ov) ov.classList.add("hidden");
  settingsOpen = false;
  // Reset to the section list so the next open starts there (mobile) — but only once the
  // sheet has animated out, otherwise the pane snaps back to the list mid-dismissal.
  // `settingsOpen` re-checks in case it was reopened inside that window.
  clearTimeout(settingsResetTimer);
  settingsResetTimer = setTimeout(() => { if (!settingsOpen) showSettingsList(); }, 240);
}
function switchTab(tab) {
  if (!SETTINGS_TABS.includes(tab)) tab = "profile";
  const tabs = $("settingsTabs"); if (tabs) tabs.querySelectorAll(".settings-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  const panes = $("settingsPanes"); if (panes) panes.querySelectorAll(".settings-pane").forEach((p) => p.classList.toggle("active", p.dataset.pane === tab));
  // Регидрация данных пейна при переключении вручную (иначе кликом по табу после открытия оверлея
  // демонстрируется placeholder / устаревший контент до явного повторного openSettings).
  hydratePane(tab);
}
// Объявлен ДО hydratePane, чтобы не упасть в TDZ при первом вызове из openSettings().
// { id: gsId, ts: Date.now() } — если уже фетчили эту группу в текущей открытой сессии оверлея, повторно не лупим /api/groups/:id.
let lastGsFetch = null; // success cache: {id (gsId или null для placeholder), ts}
let gsFetching = false;  // in-flight guard: предотвращает спам-clicks /api/groups/:id пока не вернулся первый запрос
function hydratePane(tab) {
  if (!settingsOpen) return;
  if (tab === "profile") refreshProfilePane();
  else if (tab === "account") refreshAccountPane();
  else if (tab === "prefs") refreshPrefsPane();
  else if (tab === "notif") ntRender();
  else if (tab === "contacts") { loadRelations(); loadMutualCounts(); }
  else if (tab === "groups") {
    // Сентинел `id: null` кеширует и режим «без активной группы» (placeholder), чтобы повторные клики
    // по табу не гоняли populateGroupSettingsPane вхолостую — функция всё равно идемпотентна,
    // но дёргает каждый раз DOM-узлы #gsName / #gsMembers / #gsAvaImg.
    const wantId = curKind === "group" ? myRoom.slice(5) : null;
    if (lastGsFetch && lastGsFetch.id === wantId) return;
    if (gsFetching) return; // спам-click: ждём завершения текущего запроса
    gsFetching = true;
    populateGroupSettingsPane()
      .then((res) => { if (res && res.ok) lastGsFetch = { id: wantId, ts: Date.now() }; })
      .finally(() => { gsFetching = false; });
    return;
  }
  else if (tab === "devices") populateDeviceSettings();
  else if (tab === "dev") refreshDevPane();
  // themes: один раз через renderThemes() + _themesRendered guard
}

// ---------- Bot chat chrome: command menu, no-call, Mini App button ----------
let curBotCommands = [];
let curMiniApp = null; // { url, name, login } for the open bot DM, or null
let curPartner = null; // { login, isBot, dmOpen } for the open DM, or null
function updateBotCmds(c) {
  const btn = $("botCmdBtn"); const call = $("startCallBtn"); const mab = $("miniAppBtn");
  curBotCommands = []; curMiniApp = null; curPartner = null;
  if (btn) btn.classList.add("hidden");
  if (mab) mab.classList.add("hidden");
  if (call) call.classList.remove("hidden"); // default: calls allowed
  if (!c || c.type !== "dm") return;
  const key = c.key;
  api("/api/profile/" + c.login, null, "GET").then(({ ok, data }) => {
    if (!ok || myRoom !== key) return;
    curPartner = { login: c.login, isBot: !!data.isBot, dmOpen: !!data.dmOpen };
    // Self-heal the chat's name from the server: older builds could rename a DM to YOUR name
    // when you accepted a call from another chat (see openRoomByKey).
    if (data.name && c.name !== data.name) {
      c.name = data.name; curTitle = data.name; $("chatTitle").textContent = data.name; renderSecretBadge();
      if (call.active && call.roomKey === key) call.roomTitle = data.name;
      persistDMs(); scheduleChatList();
    }
    if (data.isBot) {
      curBotCommands = data.commands || [];
      if (btn) btn.classList.toggle("hidden", !curBotCommands.length);
      if (call) call.classList.add("hidden");     // no calling a bot
      if (data.miniApp) { curMiniApp = { url: data.miniApp, name: data.name || c.login, login: c.login }; if (mab) mab.classList.remove("hidden"); }
    }
    syncBlockComposer(); // partner's dmOpen now known → re-evaluate the composer gate
  });
}
$("botCmdBtn") && ($("botCmdBtn").onclick = (e) => {
  e.stopPropagation();
  if (!curBotCommands.length) return;
  let menu = $("botCmdMenu");
  if (!menu) { menu = document.createElement("div"); menu.id = "botCmdMenu"; menu.className = "bot-cmd-menu hidden"; document.body.appendChild(menu); }
  menu.innerHTML = curBotCommands.map((c) => `<button data-cmd="${escapeHtml(c.command)}"><b>/${escapeHtml(c.command)}</b>${c.description ? `<span>${escapeHtml(c.description)}</span>` : ""}</button>`).join("");
  menu.querySelectorAll("button").forEach((b) => b.onclick = () => { const i = $("msgInput"); i.value = "/" + b.dataset.cmd + " "; i.focus(); menu.classList.add("hidden"); });
  const r = $("botCmdBtn").getBoundingClientRect();
  menu.classList.remove("hidden");
  menu.style.left = zpos(r.left) + "px"; menu.style.bottom = zpos((window.innerHeight - r.top + 8)) + "px";
});
document.addEventListener("click", (e) => { const m = $("botCmdMenu"); if (m && !m.contains(e.target) && e.target !== $("botCmdBtn")) m.classList.add("hidden"); });

// ---------- Bot Mini Apps (Telegram-style webview) ----------
function miniAppTheme() {
  const cs = getComputedStyle(document.body);
  const pick = (v, f) => (cs.getPropertyValue(v).trim() || f);
  return {
    bg_color: pick("--bg-1", "#0b0f0d"), text_color: pick("--text-strong", "#eafff2"),
    hint_color: pick("--text-dim", "#8aa397"), button_color: pick("--accent-500", "#00c853"),
    button_text_color: pick("--on-accent", "#00120a"), link_color: pick("--accent-300", "#5affa0"),
  };
}
function miniAppInitPayload() {
  return { __dialogapp: 1, type: "init", user: { login: profile && profile.login, name: myName || (profile && profile.login) }, theme: miniAppTheme() };
}
function postMiniAppInit() { const fr = $("miniAppFrame"); try { fr.contentWindow.postMessage(miniAppInitPayload(), "*"); } catch (e) {} }
function openMiniApp(app) {
  if (!app || !app.url) return;
  const ov = $("miniAppOverlay"), fr = $("miniAppFrame");
  $("miniAppTitle").textContent = app.name || app.login;
  $("miniAppAva").innerHTML = `<img src="${avaUrl(app.login)}" data-fallback="remove">${initials(app.name || app.login)}`;
  ov.dataset.botLogin = app.login;
  fr.onload = postMiniAppInit; // push user + theme once the app frame is ready
  fr.src = app.url;
  ov.classList.remove("hidden"); document.body.classList.add("miniapp-open");
}
function closeMiniApp() {
  const ov = $("miniAppOverlay"), fr = $("miniAppFrame");
  ov.classList.add("hidden"); document.body.classList.remove("miniapp-open");
  fr.onload = null;
  // Tear the frame down after the overlay has faded, not under it (a blank white iframe
  // flashing through the dismissal is worse than the extra 240ms).
  setTimeout(() => {
    if (!ov.classList.contains("hidden")) return; // reopened during the dismissal
    fr.src = "about:blank"; ov.dataset.botLogin = "";
  }, 240);
}
$("miniAppBtn") && ($("miniAppBtn").onclick = () => openMiniApp(curMiniApp));
$("miniAppClose") && ($("miniAppClose").onclick = closeMiniApp);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("miniAppOverlay").classList.contains("hidden")) closeMiniApp(); });
// Bridge: messages coming FROM the mini-app iframe (via /js/dialog-web-app.js).
window.addEventListener("message", (e) => {
  const d = e.data, fr = $("miniAppFrame");
  if (!d || d.__dialogapp !== 1 || !fr || e.source !== fr.contentWindow) return; // trust only the open frame
  if (d.type === "requestInit") postMiniAppInit();      // app's script loaded after our first push
  else if (d.type === "close") closeMiniApp();
  else if (d.type === "sendData") {
    const login = $("miniAppOverlay").dataset.botLogin;
    const text = String(d.data == null ? "" : d.data).slice(0, 4000);
    if (login && text && myRoom === dmKey(login)) socket.emit("message", { type: "text", text });
    closeMiniApp();
  }
  else if (d.type === "openLink" && typeof d.url === "string" && /^https?:\/\//i.test(d.url)) window.open(d.url, "_blank", "noopener");
});

// ---------- Developer / My Bots (Telegram-style bot management) ----------
let devCap = 3;
function fmtCmds(cmds) { return (cmds || []).map((c) => "/" + c.command + (c.description ? " - " + c.description : "")).join("\n"); }
function parseCmds(text) {
  return String(text || "").split("\n").map((line) => {
    const m = line.trim().replace(/^\//, "").match(/^([a-z0-9_]{1,32})\s*(?:[-–:]\s*(.*))?$/i);
    return m ? { command: m[1].toLowerCase(), description: (m[2] || "").trim() } : null;
  }).filter(Boolean);
}
function showBotToken(token) {
  const box = $("botTokenBox"); if (!box) return;
  $("botTokenVal").textContent = token; box.classList.remove("hidden");
  $("botTokenCopy").onclick = async () => { await copyToClipboard(token); notify(t("copied") || "Copied"); };
}
async function refreshDevPane() {
  const box = $("devBots"); if (!box) return;
  $("botTokenBox") && $("botTokenBox").classList.add("hidden");
  $("devNewForm") && $("devNewForm").classList.add("hidden");
  box.innerHTML = `<div class="muted" style="padding:8px">${t("loading") || "Loading…"}</div>`;
  const { ok, data } = await api("/api/dev/bots", null, "GET");
  if (!ok) { box.innerHTML = ""; return; }
  devCap = data.cap || 3;
  box.innerHTML = data.bots.length ? data.bots.map(botCardHTML).join("") : `<div class="dev-empty muted">${t("bot_none")}</div>`;
  window.applyI18n && window.applyI18n(box);
  data.bots.forEach(wireBotCard);
  const nb = $("devNewBtn"); if (nb) { nb.disabled = data.bots.length >= devCap; nb.textContent = data.bots.length >= devCap ? t("bot_cap_reached", { cap: devCap }) : t("bot_new"); }
}
function botCardHTML(b) {
  return `<div class="bot-card" data-login="${escapeHtml(b.login)}">
    <div class="bot-banner" style="${dirGradient(b.name + "b" + b.login)}">
      <img class="bot-banner-img" alt="" src="${bannerUrl(b.login)}">
      <div class="bot-banner-acts"><button type="button" class="gs-banner-btn bot-banner-btn" data-i18n="edit_banner">Change banner</button><button type="button" class="gs-banner-btn gs-banner-x bot-banner-x hidden" data-i18n-title="remove_banner" title="Remove banner">✕</button></div>
      <input type="file" class="bot-f-banner" accept="image/*" hidden>
    </div>
    <div class="bot-head">
      <div class="avatar bot-ava"><img src="${avaUrl(b.login)}" data-fallback="remove"><span class="ava-fallback">${initials(b.name)}</span></div>
      <div class="bot-meta"><b>${escapeHtml(b.name)}</b> <span class="bot-badge">BOT</span><div class="profile-login">${escapeHtml(b.login)}</div></div>
      <button class="btn-ghost btn-xs bot-regen" data-i18n="bot_regen">Regenerate token</button>
    </div>
    <label class="pe-label" data-i18n="ph_display_name">Display name</label>
    <input class="field bot-f-name" value="${escapeHtml(b.name)}" maxlength="64">
    <label class="pe-label" data-i18n="about_label">About me</label>
    <input class="field bot-f-desc" value="${escapeHtml(b.description || "")}" maxlength="280">
    <label class="pe-label" data-i18n="bot_commands_label">Commands (one per line: command - description)</label>
    <textarea class="field bot-f-cmds" rows="3">${escapeHtml(fmtCmds(b.commands))}</textarea>
    <label class="pe-label" data-i18n="bot_webhook_label">Webhook URL (optional)</label>
    <input class="field bot-f-webhook" value="${escapeHtml(b.webhook || "")}" placeholder="https://…">
    <label class="pe-label" data-i18n="bot_miniapp_label">Mini App URL (optional — opens as a webview)</label>
    <input class="field bot-f-miniapp" value="${escapeHtml(b.miniapp || "")}" placeholder="https://…">
    <label class="bot-priv"><input type="checkbox" class="bot-f-privacy" ${b.privacy ? "checked" : ""}><span data-i18n="bot_privacy_label">Group privacy — only receive /commands or @mentions</span></label>
    <label class="bot-priv"><input type="checkbox" class="bot-f-public" ${b.public ? "checked" : ""}><span data-i18n="list_publicly">List in Discover</span></label>
    <div class="form-error bot-err"></div>
    <div class="bot-actions"><button class="btn-primary btn-sm bot-save" data-i18n="save">Save</button><button class="btn-ghost btn-sm bot-del danger" data-i18n="bot_delete">Delete</button></div>
  </div>`;
}
function wireBotCard(b) {
  const card = document.querySelector(`.bot-card[data-login="${CSS.escape(b.login)}"]`); if (!card) return;
  const err = card.querySelector(".bot-err");
  // Banner: undefined = untouched, "" = remove, data URL = new.
  let pendingBotBanner;
  const bWrap = card.querySelector(".bot-banner"), bImg = card.querySelector(".bot-banner-img"), bX = card.querySelector(".bot-banner-x");
  bImg.onload = () => { bWrap.classList.add("has-banner"); bX.classList.remove("hidden"); };
  bImg.onerror = () => { bWrap.classList.remove("has-banner"); bImg.removeAttribute("src"); bX.classList.add("hidden"); };
  if (bImg.complete && bImg.naturalWidth) bImg.onload();
  card.querySelector(".bot-banner-btn").onclick = () => card.querySelector(".bot-f-banner").click();
  card.querySelector(".bot-f-banner").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    if (f.size > 15 * 1024 * 1024) { err.textContent = t("err_avatar_too_big"); return; }
    const out = await editImage(f, { shape: "free", sizes: [512, 1024, 1600], size: 1024 });
    if (!out) return;
    pendingBotBanner = out; bImg.src = out;
  };
  bX.onclick = () => { pendingBotBanner = ""; bImg.onerror(); };
  card.querySelector(".bot-save").onclick = async () => {
    err.textContent = "";
    const body = {
      name: card.querySelector(".bot-f-name").value.trim(),
      description: card.querySelector(".bot-f-desc").value,
      commands: parseCmds(card.querySelector(".bot-f-cmds").value),
      webhook: card.querySelector(".bot-f-webhook").value.trim(),
      miniapp: card.querySelector(".bot-f-miniapp").value.trim(),
      privacy: card.querySelector(".bot-f-privacy").checked,
    };
    if (pendingBotBanner !== undefined) body.banner = pendingBotBanner;
    const { ok, data } = await api("/api/dev/bots/" + b.login, body);
    if (!ok) { err.textContent = data.error === "bad_webhook" ? t("bot_bad_webhook") : data.error === "bad_miniapp" ? t("bot_bad_miniapp") : (data.error || t("err_generic")); return; }
    await api("/api/bots/" + b.login + "/public", { on: card.querySelector(".bot-f-public").checked });
    if (pendingBotBanner !== undefined) avaVer = Date.now();
    notify(t("saved") || "Saved"); refreshDevPane();
  };
  card.querySelector(".bot-regen").onclick = async () => {
    if (!confirm(t("bot_regen_confirm"))) return;
    const { ok, data } = await api("/api/dev/bots/" + b.login + "/token", {});
    if (ok && data.token) { showBotToken(data.token); notify(t("bot_token_new")); }
  };
  card.querySelector(".bot-del").onclick = async () => {
    if (!confirm(t("bot_del_confirm", { name: b.name }))) return;
    await api("/api/dev/bots/" + b.login, null, "DELETE");
    refreshDevPane();
  };
}
$("devNewBtn") && ($("devNewBtn").onclick = () => { const f = $("devNewForm"); f.classList.remove("hidden"); $("botNewErr").textContent = ""; $("botNewName").value = ""; $("botNewLogin").value = ""; $("botNewName").focus(); });
$("botNewCancel") && ($("botNewCancel").onclick = () => $("devNewForm").classList.add("hidden"));
$("botCreate") && ($("botCreate").onclick = async () => {
  const name = $("botNewName").value.trim(), login = $("botNewLogin").value.trim().toLowerCase();
  const err = $("botNewErr");
  if (!/^[a-z0-9_]{3,24}$/.test(login)) { err.textContent = t("bot_bad_login"); return; }
  const { ok, data } = await api("/api/dev/bots", { name, login });
  if (!ok) { err.textContent = data.error === "login_taken" ? t("bot_login_taken") : data.error === "bot_cap" ? t("bot_cap_reached", { cap: data.cap }) : data.error === "bad_login" ? t("bot_bad_login") : t("err_generic"); return; }
  $("devNewForm").classList.add("hidden");
  await refreshDevPane();
  showBotToken(data.token);
});
function refreshProfilePane() {
  if (!profile) return;
  $("profileError").textContent = "";
  $("profileLogin").textContent = profile.login;
  $("profileName").value = myName || "";
  $("profileActivity").value = myActivity || "";
  $("profileDesc").value = myDesc || "";
  $("pePreviewName").textContent = myName || "—";
  $("peBannerCam").innerHTML = window.ICON.image || window.ICON.edit || "";
  $("peAvaCam").innerHTML = window.ICON.image || window.ICON.edit || "";
  $("logoutBtn").innerHTML = window.ICON.logout || "⎋"; // door-leaving icon, not text
  $("profileAvaImg").src = avaUrl(profile.login);
  $("profileAvaImg").onerror = () => { $("profileAvaImg").style.display = "none"; $("profileAvaInit").style.display = "block"; };
  $("profileAvaImg").style.display = "block"; $("profileAvaInit").style.display = "none";
  $("profileAvaInit").textContent = initials(myName);
  pendingBanner = undefined;
  const bImg = $("profileBannerImg"), peBanner = $("peBanner"), bx = $("bannerRemoveBtn");
  bImg.onerror = () => { peBanner.classList.remove("has-banner"); bx.classList.add("hidden"); };
  bImg.onload = () => { peBanner.classList.add("has-banner"); bx.classList.remove("hidden"); };
  bImg.src = bannerUrl(profile.login);
  setFeedbackNote();
}

// ---------- Account tab (nickname · email w/ 1-week cooldown · password · status · privacy) ----------
const EMAIL_COOLDOWN_MS = 7 * 24 * 3600 * 1000;
function accStatusMeta(s) {
  if (s === "unstable") return { cls: "unstable", icon: "ban", label: t("acc_st_unstable") };
  if (s === "unverified") return { cls: "unverified", icon: "mail", label: t("acc_st_unverified") };
  return { cls: "stable", icon: "shield", label: t("acc_st_stable") };
}
// ---------- Account pane: 2FA · signed-in devices · export ----------
async function refresh2fa() {
  const { ok, data } = await api("/api/2fa", null, "GET");
  const on = ok && data.enabled;
  const stEl = $("twofaState"); if (stEl) stEl.textContent = on ? t("twofa_state_on") : t("twofa_state_off");
  const btn = $("twofaBtn"); if (btn) { btn.textContent = on ? t("twofa_disable") : t("twofa_setup"); btn.classList.toggle("danger", !!on); }
  $("twofaSetup") && $("twofaSetup").classList.add("hidden");
  $("twofaOff") && $("twofaOff").classList.add("hidden");
  $("twofaMsg") && ($("twofaMsg").textContent = "");
  return on;
}
$("twofaBtn") && ($("twofaBtn").onclick = async () => {
  const on = ($("twofaState").textContent === t("twofa_state_on"));
  if (on) { $("twofaOff").classList.remove("hidden"); $("twofaPw").focus(); return; }
  const { ok, data } = await api("/api/2fa/setup", {});
  if (!ok) return;
  $("twofaSecret").textContent = data.secret;
  $("twofaSecret").onclick = () => { copyToClipboard(data.secret); notify(t("copied")); };
  $("twofaSetup").classList.remove("hidden");
  $("twofaCode").value = ""; $("twofaCode").focus();
});
$("twofaEnable") && ($("twofaEnable").onclick = async () => {
  const { ok } = await api("/api/2fa/enable", { code: $("twofaCode").value.trim() });
  if (!ok) { $("twofaMsg").textContent = t("twofa_bad_code"); return; }
  notify(t("twofa_on_toast")); refresh2fa();
});
$("twofaDisable") && ($("twofaDisable").onclick = async () => {
  const { ok } = await api("/api/2fa/disable", { password: $("twofaPw").value });
  if (!ok) { $("twofaMsg").textContent = t("twofa_bad_pw"); return; }
  $("twofaPw").value = ""; notify(t("twofa_off_toast")); refresh2fa();
});
// Human-ish device label out of a raw user-agent. Deliberately coarse — the point is "which of
// my devices is this", not analytics.
function deviceLabel(ua) {
  const u = String(ua || "");
  if (!u) return t("unknown") || "—";
  const os = /Android/i.test(u) ? "Android" : /iPhone|iPad|iOS/i.test(u) ? "iOS" : /Windows/i.test(u) ? "Windows"
    : /Mac OS X|Macintosh/i.test(u) ? "macOS" : /Linux/i.test(u) ? "Linux" : "";
  const app = /DialogApp/i.test(u) ? "Dialog app" : /Electron/i.test(u) ? "Dialog desktop"
    : /Edg\//i.test(u) ? "Edge" : /Chrome/i.test(u) ? "Chrome" : /Firefox/i.test(u) ? "Firefox"
    : /Safari/i.test(u) ? "Safari" : "Browser";
  return [app, os].filter(Boolean).join(" · ");
}
async function refreshDevices() {
  const box = $("devList"); if (!box) return;
  const { ok, data } = await api("/api/sessions", null, "GET");
  box.innerHTML = "";
  const rows = (ok && data.sessions) || [];
  if (rows.length <= 1) { box.innerHTML = `<div class="dir-empty">${t("devices_empty")}</div>`; }
  for (const sdev of rows) {
    const row = document.createElement("div");
    row.className = "dev-row" + (sdev.current ? " current" : "");
    const when = sdev.lastSeen ? new Date(sdev.lastSeen).toLocaleString() : "";
    row.innerHTML = `<span class="dev-ico">${window.ICON.monitorSmartphone || ""}</span>` +
      `<div class="dev-body"><div class="dev-name">${escapeHtml(deviceLabel(sdev.ua))}</div>` +
      `<div class="dev-sub">${escapeHtml(sdev.ip || "")}${when ? " · " + escapeHtml(when) : ""}</div></div>`;
    if (sdev.current) {
      const tag = document.createElement("span"); tag.className = "dev-cur"; tag.textContent = t("device_current"); row.appendChild(tag);
    } else {
      const b = document.createElement("button"); b.className = "btn-ghost btn-sm"; b.textContent = t("device_revoke");
      b.onclick = async () => { await api("/api/sessions/revoke", { id: sdev.id }); refreshDevices(); };
      row.appendChild(b);
    }
    box.appendChild(row);
  }
}
$("devRevokeOthers") && ($("devRevokeOthers").onclick = async () => { await api("/api/sessions/revoke", { others: true }); refreshDevices(); });
// Export streams as an attachment; fetch it with the token and hand the blob to a link so the
// browser saves it with the filename the server picked.
$("exportBtn") && ($("exportBtn").onclick = async () => {
  try {
    const r = await fetch("/api/export");
    if (!r.ok) { notify(t("err_generic")); return; }
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `dialog-${profile ? profile.login : "export"}.json`;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } catch { notify(t("err_generic")); }
});

function refreshAccountPane() {
  if (!profile) return;
  refresh2fa(); refreshDevices(); refreshSessionExpiry();
  // Account status card
  const st = profile.accountStatus || (profile.emailVerified ? "stable" : "unverified");
  const m = accStatusMeta(st);
  const box = $("accStatusBox");
  if (box) {
    let detail = st === "stable" ? t("acc_st_stable_d") : st === "unverified" ? t("acc_st_unverified_d") : t("acc_st_unstable_d");
    if (st === "unstable" && profile.reportReason) {
      detail = t("acc_st_unstable_reason", { reason: t("dcg_" + profile.reportReason) || profile.reportReason, time: banTimeLabel(profile.reportBanMs) });
    }
    box.className = "acc-status " + m.cls;
    box.innerHTML = `<div class="acc-st-ic">${window.ICON[m.icon] || ""}</div><div class="acc-st-body"><b>${escapeHtml(m.label)}</b><small>${escapeHtml(detail)}</small></div>`;
  }
  // Nickname
  if ($("accNick")) { $("accNick").value = myName || ""; $("accNickMsg").textContent = ""; }
  // Email + cooldown hint
  if ($("accEmail")) {
    $("accEmail").value = profile.email || "";
    $("accEmailMsg").textContent = "";
    const last = Number(profile.emailChangedAt) || 0;
    const until = last + EMAIL_COOLDOWN_MS;
    const hint = $("accEmailHint");
    if (!profile.email) hint.textContent = t("acc_email_none");
    else if (!profile.emailVerified) hint.textContent = t("acc_email_unverified");
    else if (until > Date.now()) hint.textContent = t("acc_email_cooldown", { date: new Date(until).toLocaleDateString() });
    else hint.textContent = t("acc_email_verified");
  }
  // Password
  if ($("pwMsg")) { $("pwMsg").className = "form-error"; $("pwMsg").textContent = ""; $("pwCurrent").value = $("pwNew").value = $("pwNew2").value = ""; }
  wireEyeToggles(); refreshPwCooldown();
}
function banTimeLabel(ms) {
  if (ms === 0 || ms == null) return t("acc_ban_life");
  const days = Math.round(ms / 86400000);
  return t("acc_ban_days", { n: days });
}
$("accNickSave") && ($("accNickSave").onclick = async () => {
  const name = ($("accNick").value || "").trim();
  const msg = $("accNickMsg"); msg.className = "form-error";
  if (!name) { msg.textContent = t("err_generic"); return; }
  const { ok, data } = await api("/api/account/nickname", { name });
  if (!ok) { msg.textContent = (data && data.error) || t("err_generic"); return; }
  profile.name = name; myName = name; $("myName").textContent = name; setMyAvatar();
  msg.className = "form-error ok"; msg.textContent = t("pw_changed_ok_generic");
});
$("accEmailSave") && ($("accEmailSave").onclick = async () => {
  const email = ($("accEmail").value || "").trim();
  const msg = $("accEmailMsg"); msg.className = "form-error";
  const { ok, data } = await api("/api/account/email", { email });
  if (!ok) {
    msg.textContent = emailErr(data);
    return;
  }
  profile.email = data.email; profile.emailVerified = false; profile.emailChangedAt = Date.now();
  msg.className = "form-error ok"; msg.textContent = t("email_link_sent");
  refreshAccountPane();
});
// Feedback line in the General tab (mailto link built here so i18n stays plain text).
function setFeedbackNote() {
  const el = $("feedbackNote"); if (!el) return;
  el.innerHTML = t("feedback_text").replace("{email}", `<a href="mailto:feedback@dialogmsg.xyz">feedback@dialogmsg.xyz</a>`);
}

// ---------- Preferences tab ----------
async function refreshPrefsPane() {
  refreshPresencePrivacy();
  if (!profile) return;
  // Load the REAL saved prefs (previously the pane showed defaults until you toggled).
  const { ok, data } = await api("/api/prefs", null, "GET");
  const p = ok ? data : {};
  profile.prefFriendReq = p.friendReq; profile.prefGroupAdd = p.groupAdd;
  profile.prefReadReceipts = p.readReceipts; profile.prefDmOpen = p.dmOpen;
  if ($("prefFriendReq")) $("prefFriendReq").value = p.friendReq || "everyone";
  if ($("prefGroupAdd")) $("prefGroupAdd").checked = p.groupAdd !== false;
  if ($("prefGroupAuto")) $("prefGroupAuto").checked = p.groupAuto !== false;
  if ($("prefReadReceipts")) $("prefReadReceipts").checked = p.readReceipts !== false;
  if ($("prefDmOpen")) $("prefDmOpen").checked = p.dmOpen === true;
  // Background mode is native-only + local (no server round-trip).
  if ($("prefBgRow")) $("prefBgRow").classList.toggle("hidden", !(NATIVE && NATIVE.keepAlive));
  if ($("prefBgMode")) $("prefBgMode").checked = bgModeOn();
  if ($("prefMsg")) $("prefMsg").textContent = "";
}
$("prefBgMode") && ($("prefBgMode").onchange = (e) => { localStorage.setItem("dialog_bg", e.target.checked ? "1" : "0"); applyBackgroundMode(); });
async function savePref(patch) {
  const { ok, data } = await api("/api/prefs", patch);
  const msg = $("prefMsg");
  if (!ok) { if (msg) { msg.className = "form-error"; msg.textContent = (data && data.error) || t("err_generic"); } return; }
  if (data.prefs) {
    profile.prefFriendReq = data.prefs.friendReq;
    profile.prefGroupAdd = data.prefs.groupAdd;
    profile.prefReadReceipts = data.prefs.readReceipts;
    profile.prefDmOpen = data.prefs.dmOpen;
  }
  if (msg) { msg.className = "form-error ok"; msg.textContent = t("pref_saved"); setTimeout(() => { if (msg.textContent === t("pref_saved")) msg.textContent = ""; }, 1500); }
}
$("prefFriendReq") && ($("prefFriendReq").onchange = (e) => savePref({ friendReq: e.target.value }));
$("prefGroupAdd") && ($("prefGroupAdd").onchange = (e) => savePref({ groupAdd: e.target.checked }));
$("prefGroupAuto") && ($("prefGroupAuto").onchange = (e) => savePref({ groupAuto: e.target.checked }));
$("prefReadReceipts") && ($("prefReadReceipts").onchange = (e) => savePref({ readReceipts: e.target.checked }));
$("prefDmOpen") && ($("prefDmOpen").onchange = (e) => savePref({ dmOpen: e.target.checked }));

// Перенаправляем хедер-кнопки на settings overlay. Гард `&&` на contactsBtn не нужен —
// он живой и в HTML, и в логике; зато аватар/profileSave/logoutBtn и т.д. обёрнуты
// в `&&` гард по тому же шаблону: разметка может их удалить, и тогда $() вернёт null,
// а .onclick на null роняет весь дальнейший init (один такой баг уже сломал скрипт после
// рефакторинга «new start for groups» — кнопки в settings и темах не открывались).
$("contactsBtn").onclick = () => openSettings("contacts", true);

// Клик по своему аватару/имени в хедере чатлиста открывает свой профиль. Элементы #myAvatar и
// #myName получают tabindex=0 и role="button" в HTML (см. <div class="cl-head">) — здесь
// навешиваем Enter/Space-активацию для клавиатурной навигации. Сам onclick переживает ре-рендер
// содержимого в setMyAvatar() (там меняется только innerHTML, сам узел и его листенеры остаются).
function openMyProfile() { openMiniProfile(profile.login); }   // your own card (Edit profile is one click away)
function openMyMenu(anchor) {
  const old = $("myMenu"); if (old) { old.remove(); return; }
  const m = document.createElement("div"); m.id = "myMenu"; m.className = "chat-menu row-menu";
  const add = (icon, label, fn) => { const b = document.createElement("button"); b.innerHTML = (window.ICON[icon] || "") + "<span>" + label + "</span>"; b.onclick = () => { m.remove(); fn(); }; m.appendChild(b); };
  add("user", t("info_profile"), openMyProfile); add("settings", t("settings"), () => openSettings("profile"));
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = zpos(Math.max(8, Math.min(r.left, innerWidth - zw(m) - 8))) + "px"; m.style.top = zpos(r.bottom + 6) + "px";
  setTimeout(() => document.addEventListener("pointerdown", function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener("pointerdown", off, true); } }, true), 0);
}
$("myAvatar").onclick = () => openMyMenu($("myAvatar"));
$("myName").onclick = () => openMyMenu($("myName"));
["myAvatar", "myName"].forEach((id) => {
  const el = $(id); if (!el) return;
  el.onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMyMenu(el); }
  };
});
// Табы / закрытие оверлея
$("settingsTabs").addEventListener("click", (e) => {
  const tab = e.target.closest(".settings-tab");
  if (!tab) return;
  switchTab(tab.dataset.tab);
  if (isMobileView()) enterSettingsDetail(tab.dataset.tab); // drill into the section on phones
});
$("settingsBack").onclick = showSettingsList;
$("settingsClose").onclick = closeSettings;

// Click-outside на бэкдроп (сам .settings-overlay div — фоновый слой) закрывает оверлей.
// ВАЖНО: проверяем ровно сам элемент overlay, а не вложенные карточки (event.target === overlay).
$("settingsOverlay").addEventListener("click", (e) => { if (e.target === $("settingsOverlay")) closeSettings(); });

// ---------- Status pill в хедере чатлиста (рядом с никнеймом, дефолт = online) ----------
function renderMeStatus() {
  const pill = $("meStatus"); if (!pill) return;
  const cls = statusClass(myStatus === "invisible" ? "offline" : myStatus);
  const labelKey = "status_" + (myStatus === "invisible" ? "offline" : myStatus);
  pill.innerHTML = `<span class="st-dot ms-dot st-${cls}"></span><span>${escapeHtml(t(labelKey))}</span>`;
  pill.classList.toggle("me-status-dnd", myStatus === "dnd");
  pill.classList.toggle("me-status-invisible", myStatus === "invisible");
  // Report to the desktop shell (tray radio reflects the real status). No-op in a browser.
  try { window.dispatchEvent(new CustomEvent("dialog-presence", { detail: { status: myStatus } })); } catch {}
}
// Let the desktop tray drive the status. Browser-safe (nothing calls it there).
window.__dialogSetStatus = (k) => { if (["online", "dnd", "invisible"].includes(k) && k !== myStatus) setMyStatus(k); };
function openStatusMenu() {
  const menu = $("meStatusMenu"); if (!menu) return;
  menu.innerHTML = "";
  // Порядок: online → dnd → invisible. Для invisible в UI подпись "Invisible", реальная точка — серый (offline).
  [[ "online", "online", "status_online" ], [ "dnd", "dnd", "status_dnd" ], [ "invisible", "offline", "status_invisible" ]]
    .forEach(([key, dot, labelKey]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = (myStatus === key) ? "on" : "";
      b.innerHTML = `<span class="st-dot ms-dot st-${statusClass(dot)}"></span><span>${escapeHtml(t(labelKey))}</span>`;
      b.onclick = (e) => { e.stopPropagation(); setMyStatus(key); };
      menu.appendChild(b);
    });
  menu.classList.remove("hidden");
  // Позиционируем под пиллой, прижимаем к левому краю чтобы не вылезало за экран.
  const r = $("meStatus").getBoundingClientRect();
  menu.style.top = zpos((r.bottom + 4)) + "px";
  menu.style.left = zpos(Math.max(8, Math.min(r.left, innerWidth - 240 - 8))) + "px";
}
function closeStatusMenu() { const m = $("meStatusMenu"); if (m) m.classList.add("hidden"); }
async function setMyStatus(key) {
  if (!profile) return;
  if (key === myStatus) { closeStatusMenu(); return; }
  closeStatusMenu();
  const prev = myStatus;
  myStatus = key;
  renderMeStatus();
  presence.set(profile.login, key === "invisible" ? "offline" : key);
  socket.emit("set-status", key);
  setMyAvatar();
  // Сохраняем на сервере минимальным пейлоадом — иначе /api/profile трется с `name/description`,
  // а пользователь мог что-то поменять но ещё не нажал Save.
  try {
    const { ok, data } = await api("/api/profile", { status: key });
    if (!ok) { myStatus = prev; renderMeStatus(); presence.set(profile.login, prev === "invisible" ? "offline" : prev); setMyAvatar(); notify(t("err_save_status") || "Status change failed"); return; }
    if (data.profile) profile.status = data.profile.status || key;
  } catch { myStatus = prev; renderMeStatus(); }
  renderChatList($("searchInput").value);
}
$("meStatus").onclick = (e) => { e.stopPropagation(); if ($("meStatusMenu").classList.contains("hidden")) openStatusMenu(); else closeStatusMenu(); };

// ---------- ESC + click-outside для всех видимых оверлеев ----------
// Один глобальный keydown обрабатывает Esc в порядке «сверху вниз» по важности.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  // Inline-edit в сообщении уже обрабатывает Esc сам (startEdit), не трогаем.
  if (!$("lightbox").classList.contains("hidden")) { closeLightbox(); return; }
  if (settingsOpen) { if (isMobileView() && mobileDetailTab) showSettingsList(); else closeSettings(); return; }
  if (!$("meStatusMenu").classList.contains("hidden")) { closeStatusMenu(); return; }
  if (!$("chatMenu").classList.contains("hidden")) { $("chatMenu").classList.add("hidden"); return; }
  if (!$("chatFavs").classList.contains("hidden")) { $("chatFavs").classList.add("hidden"); return; }
  if (!$("emojiPicker").classList.contains("hidden")) { $("emojiPicker").classList.add("hidden"); return; }
  if (!$("gifPanel").classList.contains("hidden")) { $("gifPanel").classList.add("hidden"); return; }
  if (!$("composerMore").classList.contains("hidden")) { $("composerMore").classList.add("hidden"); return; }
  if (!$("callToast").classList.contains("hidden")) { hideToast(); return; }
  if (msgMenu && !msgMenu.classList.contains("hidden")) { msgMenu.classList.add("hidden"); return; }
  if (inputMenu && !inputMenu.classList.contains("hidden")) { inputMenu.classList.add("hidden"); return; }
  if (streamVolPopup && !streamVolPopup.classList.contains("hidden")) { streamVolPopup.classList.add("hidden"); return; }
});

// Click-outside для status-меню: глобальный click-проверка по DOM.
// (chat menu уже имел свой обработчик в исходниках — оставляем; добавляем сюда только для новых штук.)
document.addEventListener("click", (e) => {
  if (!$("meStatusMenu").classList.contains("hidden") && !e.target.closest("#meStatusMenu") && e.target !== $("meStatus")) closeStatusMenu();
  if (msgMenu && !msgMenu.classList.contains("hidden") && !e.target.closest(".msg-menu")) { msgMenu.classList.add("hidden"); return; }
  if (inputMenu && !inputMenu.classList.contains("hidden") && !e.target.closest(".input-menu")) { inputMenu.classList.add("hidden"); return; }
  if (streamVolPopup && !streamVolPopup.classList.contains("hidden") && !e.target.closest("#streamVolPopup")) { streamVolPopup.classList.add("hidden"); return; }
});

// ---------- Иконки ----------
// Close buttons: one plain ✕ everywhere. The markup and older code write a text "✕", which
// the UI font doesn't have — each platform drew its own fallback glyph at its own size. Swap
// it for the Lucide icon and tag the button .x-btn (styling in style.css), including ✕s that
// are created later (menus, previews, rows), via one cheap observer.
// ---------- Hover tooltips ----------
// One floating pill on the top layer for every [data-tip] element. The old CSS ::after pills
// lived inside their button, so any later sibling (the search row under the header, a panel,
// an overflow:hidden parent) painted over them or clipped them. This one is positioned from the
// button's on-screen rect, flips below when there's no room above, and clamps to the window.
const tipLayer = (() => {
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return null;
  document.documentElement.classList.add("js-tips");
  const el = document.createElement("div"); el.className = "tip-layer"; el.setAttribute("role", "tooltip");
  let cur = null, showT = 0;
  const hide = () => { clearTimeout(showT); cur = null; el.classList.remove("on"); };
  const place = (target) => {
    const text = target.getAttribute("data-tip"); if (!text) return hide();
    const host = document.fullscreenElement || document.body; if (el.parentNode !== host) host.appendChild(el);
    el.textContent = text; el.classList.remove("below");
    const r = target.getBoundingClientRect(), w = zw(el), h = zh(el), gap = 8;
    let top = r.top - h - gap; const below = top < 6; if (below) top = r.bottom + gap;
    const left = Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2));
    el.style.left = zpos(left) + "px"; el.style.top = zpos(top) + "px";
    el.classList.toggle("below", below); el.classList.add("on");
  };
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    const target = e.target.closest && e.target.closest("[data-tip]");
    if (target === cur) return;
    hide(); if (!target || !target.getAttribute("data-tip")) return;
    cur = target; showT = setTimeout(() => { if (cur === target && target.isConnected) place(target); }, 250);
  }, true);
  document.addEventListener("pointerout", (e) => { if (cur && (!e.relatedTarget || !cur.contains(e.relatedTarget))) hide(); }, true);
  ["pointerdown", "wheel", "keydown"].forEach((ev) => document.addEventListener(ev, hide, true));
  window.addEventListener("blur", hide); document.addEventListener("scroll", hide, true);
  return { hide };
})();

function xify(root) {
  const scan = (el) => {
    if (el.nodeType !== 1 || el.classList.contains("x-btn")) return;
    if ((el.tagName === "BUTTON" || el.getAttribute("role") === "button") && el.childElementCount === 0 && el.textContent.trim() === "✕") {
      el.innerHTML = window.ICON.close; el.classList.add("x-btn");
      if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", el.getAttribute("title") || t("close"));
    }
  };
  scan(root); if (root.querySelectorAll) root.querySelectorAll("button, [role=button]").forEach(scan);
}
xify(document.body);
new MutationObserver((recs) => { for (const r of recs) for (const n of r.addedNodes) if (n.nodeType === 1) xify(n); })
  .observe(document.body, { childList: true, subtree: true });
function setIcons() {
  // ВАЖНО: newChatBtn теперь это кнопка-шестерёнка «Settings» (⚙ в HTML) — иконку «edit»
  // мы не перетираем. profileBtn и contactsBtn — открывают settings overlay, для них оставляем наконечник-тултип.
  const map = { emojiBtn: "emoji", attachBtn: "attach", voiceBtn: "mic", sendBtn: "send", muteBtn: "bell", startCallBtn: "phone", infoBtn: "info", backBtnMobile: "back", settingsBack: "back", contactsBtn: "users", accountBtn: "userSwitch", adminBtn: "shield", discoverBtn: "compass", chatSearchBtn: "search", toggleMic: "mic", toggleCam: "camera", toggleDeafen: "headphones", shareScreen: "monitor", reactBtn: "smile", flipCam: "flipCamera", cmhFlip: "flipCamera", moreBtn: "plus", hangUp: "phoneOff", infoClose: "close", mpCancel: "close", pipBtn: "pip" };
  // Settings-tab icons (mobile list + desktop tabs): fill each .stab-ico from its data-ico.
  document.querySelectorAll(".stab-ico[data-ico]").forEach((el) => { const ic = window.ICON[el.dataset.ico]; if (ic) el.innerHTML = ic; });
  const tips = { muteBtn: "mute_room", startCallBtn: "t_call", infoBtn: "info", emojiBtn: "emoji_stickers", attachBtn: "t_attach", voiceBtn: "t_voice", sendBtn: "t_send", toggleMic: "t_mic", toggleCam: "t_cam", toggleDeafen: "t_deafen", shareScreen: "t_screen", flipCam: "flip_cam", hangUp: "t_hangup", contactsBtn: "contacts", accountBtn: "switch_account", adminBtn: "admin_panel", minBtn: "minimize", vbMic: "t_mic", vbDeafen: "t_deafen", vbHang: "t_hangup", pipBtn: "t_pip", callMoreBtn: "t_more", expandBtn: "t_window", activityBtn: "act_launch", toggleFaces: "fs_faces" };
  for (const [id, name] of Object.entries(map)) { const el = $(id); if (el && window.ICON[name]) el.innerHTML = window.ICON[name]; }
  // These get the CSS [data-tip] pill; drop the native `title` so the browser doesn't
  // ALSO pop its own tooltip (that's the "two overlapping" doubling). EXCEPT inside
  // .chat-head, which is overflow:hidden (for its scan-beam) and would clip the pill —
  // there we leave the native title so a tooltip is still shown.
  for (const [id, key] of Object.entries(tips)) {
    const el = $(id); if (!el) continue;
    if (el.closest(".chat-head")) continue;
    el.setAttribute("data-tip", t(key)); el.removeAttribute("title");
  }
  // Кнопки входящего звонка получают подпись снизу (инлайн .ci-label — без data-tip,
  // чтобы [data-tip]::after не дублировал ту же подпись при наведении).
  const toastJoin = $("toastJoin"), toastClose = $("toastClose");
  if (toastJoin) { toastJoin.innerHTML = window.ICON.phone; toastJoin.setAttribute("aria-label", t("ci_accept")); }
  if (toastClose) { toastClose.innerHTML = window.ICON.phone; toastClose.setAttribute("aria-label", t("ci_decline")); }   // rotated into a hang-up handset by CSS
}
$("searchInput").addEventListener("input", (e) => { fetchGlobalUsers(e.target.value); renderChatList(e.target.value); });
$("chatFilters").addEventListener("click", (e) => {
  const btn = e.target.closest(".clf-btn");
  if (!btn) return;
  $("chatFilters").querySelectorAll(".clf-btn").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  chatTypeFilter = btn.dataset.filter;
  renderChatList($("searchInput").value);
});

// ---------- Sliding tab indicator (settings / theme studio / admin tab bars) ----------
// One pill element per .settings-tabs that we translate + resize onto the active tab, so
// switching tabs glides the highlight across instead of hard-cutting.
function fitTabInd(bar) {
  if (!bar) return;
  let ind = bar.querySelector(":scope > .settings-tab-ind");
  if (!ind) { ind = document.createElement("div"); ind.className = "settings-tab-ind"; bar.prepend(ind); }
  const active = bar.querySelector(".settings-tab.active");
  if (!active || !bar.offsetParent) { ind.style.opacity = "0"; return; } // bar hidden → hide pill
  const firstShow = ind.style.opacity !== "1"; // snap into place the first time, glide after
  if (firstShow) ind.style.transition = "none";
  ind.style.width = active.offsetWidth + "px";
  ind.style.height = active.offsetHeight + "px";
  ind.style.transform = "translate(" + active.offsetLeft + "px," + active.offsetTop + "px)";
  ind.style.opacity = "1";
  if (firstShow) { void ind.offsetWidth; ind.style.transition = ""; }
}
function fitAllTabInds() { document.querySelectorAll(".settings-tabs").forEach(fitTabInd); }
// A tab click flips .active through the app's own (target-phase) handler first; this
// document-level (bubble-phase) listener then glides the pill to it.
document.addEventListener("click", (e) => {
  const bar = e.target.closest(".settings-tabs");
  if (bar && e.target.closest(".settings-tab")) requestAnimationFrame(() => fitTabInd(bar));
});
// Re-fit when an overlay is shown (programmatic open), on resize, and after a language
// swap (labels change width). MutationObserver keeps it generic across all three overlays.
document.querySelectorAll(".settings-overlay").forEach((ov) => {
  new MutationObserver(() => { if (!ov.classList.contains("hidden")) requestAnimationFrame(fitAllTabInds); })
    .observe(ov, { attributes: true, attributeFilter: ["class"] });
});
window.addEventListener("resize", fitAllTabInds);
window.addEventListener("langchange", () => setTimeout(fitAllTabInds, 40));

// ---------- Старт ----------
loadSavedTheme(); refreshOnAccent(); applyAppearance(); initAppearanceControls(); initLang(); setIcons(); updateSendMode(); startBootHints(); checkSession();
window.addEventListener("popstate", onPopState);

// Contextual "back" for the native Android app. The router pushes a history entry per
// opened chat, so the WebView's own back button walked BACK through chats ("by link, not
// action"). Native now calls this instead of WebView.goBack(): it closes the topmost
// overlay, or exits a chat to the list, and returns false only when there's nothing left
// to dismiss (native then backgrounds the app). Returns a boolean → read by evaluateJavascript.
window.dialogOnBack = function () {
  const vis = (id) => { const el = $(id); return el && !el.classList.contains("hidden") ? el : null; };
  // 1. Full-screen viewers.
  if (vis("lightbox")) { closeLightbox(); return true; }
  if (vis("miniAppOverlay")) { closeMiniApp(); return true; }
  // 2. Modals / dialogs.
  for (const id of ["reportModal", "deleteChatModal", "createGroupModal", "screenModal", "mpModal"]) {
    if (vis(id)) { $(id).classList.add("hidden"); return true; }
  }
  // 3. Settings sheet — on phones, back first pops the detail pane to the section list.
  if (typeof settingsOpen !== "undefined" && settingsOpen) {
    if (isMobileView() && mobileDetailTab) showSettingsList(); else closeSettings();
    return true;
  }
  // 4. Popovers / menus / pickers.
  for (const id of ["emojiPicker", "gifPanel", "chatFavs", "rowMenu", "chatMenu", "botCmdMenu"]) {
    if (vis(id)) { $(id).classList.add("hidden"); return true; }
  }
  const rp = document.querySelector(".react-picker:not(.hidden)"); if (rp) { rp.classList.add("hidden"); return true; }
  // 5. Mobile members/info panel.
  if (isMobile() && vis("infoPanel")) { $("infoPanel").classList.add("hidden"); return true; }
  // 6. Inside a chat on mobile → back to the chat list (not the previous chat), sliding the
  //    pane off exactly like the in-app ‹ button does.
  if ($("app").classList.contains("in-chat")) { exitChatToList(); return true; }
  // 7. Nothing to dismiss → let native background the app.
  return false;
};

// ---------- PWA Install ----------
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  const btn = $("installBtn");
  if (btn) btn.classList.remove("hidden");
});
$("installBtn")?.addEventListener?.("click", async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  const result = await deferredPrompt.userChoice;
  deferredPrompt = null;
  if (result.outcome === "accepted" || result.outcome === "dismissed") {
    $("installBtn")?.classList?.add("hidden");
  }
});
window.addEventListener("appinstalled", () => {
  deferredPrompt = null;
  $("installBtn")?.classList?.add("hidden");
});
// Already in standalone mode? Hide install button
if (window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone) {
  $("installBtn")?.classList?.add("hidden");
}

// Wire up custom-theme modal + + Custom button
(function () {
  // + new custom theme (delegation, button is inside #themeGrid and survives multiple renders)
  document.addEventListener("click", (e) => {
    const addBtn = e.target.closest(".theme-opt-add");
    if (addBtn) { e.preventDefault(); openCustomThemeModal(null); return; }
    const modal = $("customThemeModal");
    if (!modal) return;
    if (e.target === modal) { modal.classList.add("hidden"); return; }
    const close = e.target.closest("#ctClose");
    if (close) { modal.classList.add("hidden"); return; }
    const cancel = e.target.closest("#ctCancel");
    if (cancel) { modal.classList.add("hidden"); return; }
    const save = e.target.closest("#ctSave");
    if (save) { submitCustomTheme(); return; }
  });
  // Initial render of themes into the grid (called after i18n is wired)
  if (typeof renderThemes === "function") renderThemes();
})();

// ==================== Admin Panel ====================
// Visible only to admin accounts (profile.admin). All actions hit /api/admin/*,
// which re-checks admin server-side; the UI gate is convenience only.
(function initAdmin() {
  const ov = $("adminOverlay"); if (!ov) return;
  const openBtn = $("adminBtn"), closeBtn = $("adminClose");
  const esc = (s) => escapeHtml(s == null ? "" : String(s));
  const aapi = (path, body, method = "POST") => api(path, body, method);

  function openAdmin() { ov.classList.remove("hidden"); showAdminTab("users"); loadAdminUsers(); loadAdminStats(); refreshRepBadge(); }
  function closeAdmin() { ov.classList.add("hidden"); }
  openBtn && (openBtn.onclick = openAdmin);
  closeBtn && (closeBtn.onclick = closeAdmin);
  ov.addEventListener("click", (e) => { if (e.target === ov) closeAdmin(); });

  function showAdminTab(name) {
    ov.querySelectorAll(".settings-tab").forEach((b) => b.classList.toggle("active", b.dataset.atab === name));
    ov.querySelectorAll(".admin-pane").forEach((p) => p.classList.toggle("active", p.dataset.apane === name));
    if (name === "logs") loadAdminLogs();
    if (name === "awards") loadAdminAwards();
    if (name === "ips") loadAdminIps();
    if (name === "reports") loadAdminReports();
  }
  ov.querySelectorAll(".settings-tab").forEach((b) => b.onclick = () => showAdminTab(b.dataset.atab));

  // ---- Reports review ----
  let repFilter = "pending", repSort = "new";
  const DCGL = (typeof DCG !== "undefined") ? DCG : [];
  const reasonLabel = (code) => { const d = DCGL.find((x) => x[0] === code); return d ? t(d[1]) : code; };
  async function refreshRepBadge() {
    const { ok, data } = await aapi("/api/admin/reports-count", null, "GET");
    if (!ok) return;
    const b = $("repBadge"); if (!b) return;
    b.textContent = data.pending; b.classList.toggle("hidden", !data.pending);
  }
  async function loadAdminReports() {
    const q = ($("repSearch").value || "").trim();
    const { ok, data } = await aapi(`/api/admin/reports?filter=${repFilter}&sort=${repSort}&q=${encodeURIComponent(q)}`, null, "GET");
    const wrap = $("adminReports");
    if (!ok) { wrap.innerHTML = `<div class="admin-empty">${esc((data && data.error) || "error")}</div>`; return; }
    if (!data.length) { wrap.innerHTML = `<div class="admin-empty">${t("adm_rep_none")}</div>`; return; }
    wrap.innerHTML = data.map((r) => {
      const when = new Date(r.created_at).toLocaleString();
      const resolved = r.status !== "pending";
      const statusTag = r.status === "pending" ? `<span class="rep-st pending">${t("adm_rep_pending")}</span>`
        : r.status === "false" ? `<span class="rep-st false">${t("adm_rep_false")}</span>`
        : `<span class="rep-st actioned">${esc(r.resolution || t("adm_rep_actioned"))}</span>`;
      return `<div class="arep" data-id="${r.id}" data-target="${esc(r.target)}">
        <div class="arep-top">
          <div class="arep-who"><b>@${esc(r.reporter)}</b> ${t("adm_rep_reported")} <b class="arep-target">@${esc(r.target)}</b></div>
          ${statusTag}
        </div>
        <div class="arep-reason">${window.ICON.flag || ""}<span>${esc(reasonLabel(r.reason))}</span><time>${esc(when)}</time></div>
        ${r.description ? `<div class="arep-desc">${esc(r.description)}</div>` : ""}
        ${r.msg_preview ? `<div class="arep-msg"><span class="rl-tag">${t("report_linked_msg")}</span>${esc(r.msg_preview)}</div>` : ""}
        ${reportMediaHtml(r)}
        ${resolved ? "" : `<div class="arep-actions">
          <input type="number" min="1" class="field arep-days" placeholder="${t("adm_days")}" value="7">
          <button data-act="warn">${t("adm_warn")}</button>
          <button data-act="ipban-days" class="warn">${t("adm_ipban_days")}</button>
          <button data-act="ipban-life" class="danger">${t("adm_ipban_life")}</button>
          <button data-act="false">${t("adm_mark_false")}</button>
        </div>`}
      </div>`;
    }).join("");
    wrap.querySelectorAll(".arep").forEach((el) => {
      el.querySelectorAll(".arep-actions button").forEach((b) => b.onclick = () => resolveReport(b.dataset.act, el));
      const load = el.querySelector(".arep-load-media");
      if (load) load.onclick = () => loadReportMedia(el, load);
    });
  }

  // What the reported message actually was. Attachments on disk render straight
  // from their /uploads/ URL (public + content-addressed); legacy inline base64 is
  // too big to ship with the list, so it gets a button that pulls it on demand.
  function reportMediaHtml(r) {
    if (!r.msgType || r.msgType === "text") return "";
    const label = `<span class="rl-tag">${esc(t("adm_rep_attachment"))} · ${esc(r.msgType)}${r.msgMediaName ? " · " + esc(r.msgMediaName) : ""}</span>`;
    if (r.msgMediaInline && !r.msgMedia)
      return `<div class="arep-media">${label}<button type="button" class="arep-load-media">${t("adm_rep_load_media")}</button></div>`;
    if (!r.msgMedia) return `<div class="arep-media">${label}</div>`;
    return `<div class="arep-media">${label}${mediaEmbed(r.msgType, r.msgMedia, r.msgMediaName)}</div>`;
  }
  function mediaEmbed(type, src, name) {
    if (type === "image" || type === "gif" || type === "sticker")
      return `<img class="arep-img" src="${esc(src)}" alt="" loading="lazy">`;
    if (type === "audio") return `<audio class="arep-audio" src="${esc(src)}" controls preload="none"></audio>`;
    if (type === "video") return `<video class="arep-vid" src="${esc(src)}" controls preload="none"></video>`;
    return `<a class="arep-file" href="${esc(src)}" download="${esc(name || "file")}" target="_blank" rel="noopener">${esc(name || t("pv_file"))}</a>`;
  }
  async function loadReportMedia(el, btn) {
    btn.disabled = true; btn.textContent = t("adm_rep_loading");
    const { ok, data } = await aapi(`/api/admin/reports/${el.dataset.id}/media`, null, "GET");
    if (!ok || !data.media) { btn.textContent = (data && data.error) || "error"; return; }
    btn.outerHTML = mediaEmbed(data.type, data.media, data.mediaName);
  }
  async function resolveReport(act, el) {
    const id = el.dataset.id, target = el.dataset.target;
    let body;
    if (act === "warn") {
      const text = await askText(t("adm_warn_prompt", { login: target }), "", t("adm_warn_ph"), { multiline: true });
      if (!text || !text.trim()) return;
      body = { action: "warn", text: text.trim() };
    }
    else if (act === "ipban-days") { const days = Math.max(1, Number(el.querySelector(".arep-days").value) || 1); if (!confirm(t("adm_confirm_repban", { login: target, days })) ) return; body = { action: "ipban", days }; }
    else if (act === "ipban-life") { if (!confirm(t("adm_confirm_repban_life", { login: target }))) return; body = { action: "ipban", life: true }; }
    else if (act === "false") { body = { action: "false" }; }
    const { ok, data } = await aapi(`/api/admin/reports/${id}/resolve`, body);
    notify(ok ? (data && data.warned ? t("adm_rep_warned", { login: data.warned }) : t("adm_rep_done")) : ((data && data.error) || "error"));
    loadAdminReports(); refreshRepBadge(); loadAdminStats();
  }
  $("repSearch") && ($("repSearch").oninput = debounce(loadAdminReports, 300));
  ov.querySelectorAll(".rep-filt").forEach((b) => b.onclick = () => {
    ov.querySelectorAll(".rep-filt").forEach((x) => x.classList.toggle("active", x === b));
    repFilter = b.dataset.repfilter; loadAdminReports();
  });
  $("repSort") && ($("repSort").onclick = () => {
    repSort = repSort === "new" ? "old" : "new";
    $("repSort").textContent = t(repSort === "new" ? "adm_rep_newest" : "adm_rep_oldest");
    loadAdminReports();
  });
  // Live badge: refresh when a new report arrives and when the panel opens.
  socket.on("new-report", () => { refreshRepBadge(); if (!ov.classList.contains("hidden")) loadAdminReports(); });
  if (profile && profile.admin) refreshRepBadge();

  async function loadAdminStats() {
    const { ok, data } = await aapi("/api/admin/stats", null, "GET");
    if (!ok) return;
    const box = $("adminStats");
    const cell = (k, v) => `<div class="astat"><span class="astat-n">${v}</span><span class="astat-l">${k}</span></div>`;
    box.innerHTML = cell(t("adm_users"), data.users) + cell(t("adm_bots"), data.bots || 0) + cell(t("adm_online"), data.online) + cell(t("adm_banned"), data.banned)
      + cell(t("adm_verified"), data.verified) + cell(t("adm_reports"), data.reports || 0) + cell(t("adm_messages"), data.messages)
      + cell(t("adm_groups"), data.groups) + cell(t("adm_ip_bans"), data.banned_ips);
  }

  // ---- Awards ----
  async function loadAdminAwards() {
    const { ok, data } = await aapi("/api/awards", null, "GET");
    const box = $("awList"); if (!box) return;
    box.innerHTML = "";
    if (!ok) return;
    for (const a of data.awards || []) {
      const row = document.createElement("div"); row.className = "aw-row";
      row.innerHTML = `<span class="award" style="border-color:${escapeHtml(a.color)};color:${escapeHtml(a.color)}">` +
        `<span class="aw-ico">${escapeHtml(a.icon)}</span><span class="aw-name">${escapeHtml(a.name)}</span></span>` +
        `<span class="aw-meta">${a.auto ? t("aw_auto") : t("aw_manual")}${a.description ? " · " + escapeHtml(a.description) : ""}</span>`;
      if (!a.auto) {
        // One badge, many people: paste a list.
        const who = document.createElement("input");
        who.className = "field aw-who"; who.placeholder = t("aw_logins_ph");
        const give = document.createElement("button"); give.className = "btn-ghost btn-sm"; give.textContent = t("aw_grant");
        give.onclick = async () => {
          const { ok: k, data: d } = await aapi(`/api/admin/awards/${a.id}/grant`, { logins: who.value });
          notify(k ? t("aw_granted", { n: d.n }) : t("err_generic")); who.value = "";
        };
        const take = document.createElement("button"); take.className = "btn-ghost btn-sm danger"; take.textContent = t("aw_revoke");
        take.onclick = async () => { await aapi(`/api/admin/awards/${a.id}/grant`, { logins: who.value, revoke: true }); who.value = ""; notify(t("saved")); };
        const del = document.createElement("button"); del.className = "btn-ghost btn-sm danger"; del.textContent = t("ts_delete");
        del.onclick = async () => { await aapi("/api/admin/awards/" + a.id, null, "DELETE"); loadAdminAwards(); };
        row.appendChild(who); row.appendChild(give); row.appendChild(take); row.appendChild(del);
      }
      box.appendChild(row);
    }
  }
  $("awCreate") && ($("awCreate").onclick = async () => {
    $("awError").textContent = "";
    const body = { code: $("awCode").value, name: $("awName").value, icon: $("awIcon").value, color: $("awColor").value, description: $("awDesc").value };
    const { ok, data } = await aapi("/api/admin/awards", body);
    if (!ok) { $("awError").textContent = (data && data.error) === "code_taken" ? t("aw_code_taken") : t("err_generic"); return; }
    $("awCode").value = ""; $("awName").value = ""; $("awDesc").value = "";
    loadAdminAwards();
  });

  let usersCache = [];
  async function loadAdminUsers() {
    const q = ($("adminSearch").value || "").trim();
    const { ok, data } = await aapi("/api/admin/users?q=" + encodeURIComponent(q), null, "GET");
    if (!ok) { $("adminUsers").innerHTML = `<div class="admin-empty">${esc((data && data.error) || "error")}</div>`; return; }
    usersCache = data;
    renderAdminUsers();
  }
  function renderAdminUsers() {
    const wrap = $("adminUsers");
    if (!usersCache.length) { wrap.innerHTML = `<div class="admin-empty">${t("adm_no_users")}</div>`; return; }
    wrap.innerHTML = usersCache.map((u) => {
      const badges = [
        u.online ? `<span class="abadge on">${t("adm_online")}${u.devices > 1 ? " ×" + u.devices : ""}</span>` : "",
        u.banned ? `<span class="abadge ban">${t("adm_banned")}</span>` : "",
        u.unstable ? `<span class="abadge ban">${t("acc_st_unstable")}</span>` : "",
        u.email_verified ? `<span class="abadge ok">✓ ${t("adm_email")}</span>` : (u.email ? `<span class="abadge">${t("adm_unverified")}</span>` : ""),
      ].join("");
      const IC = window.ICON;
      const btn = (act, icon, label, cls) => `<button data-act="${act}"${cls ? ` class="${cls}"` : ""}>${IC[icon] || ""}<span>${label}</span></button>`;
      return `<div class="auser${u.banned ? " is-banned" : ""}" data-login="${esc(u.login)}">
        <div class="auser-top">
          <div class="avatar auser-av" data-login="${esc(u.login)}"><img src="${avaUrl(u.login)}" data-fallback="remove">${initials(u.name || u.login)}</div>
          <div class="auser-id"><span class="auser-name">${esc(u.name)}</span><span class="auser-login">@${esc(u.login)}</span></div>
          <div class="auser-badges">${badges}</div>
        </div>
        <div class="auser-meta">${IC.mail}<span>${esc(u.email || "—")}</span><i></i>IP <span>${esc(u.last_ip || "?")}</span></div>
        <div class="auser-actions">
          ${btn("rename", "edit", t("adm_rename"))}
          ${btn("email", "mail", t("adm_change_email"))}
          ${btn("reset", "key", t("adm_send_reset"))}
          ${btn("devices", "monitor", t("adm_devices"))}
          ${u.unstable ? btn("clear-unstable", "check", t("adm_clear_unstable")) : ""}
          <span class="aa-sep"></span>
          ${btn("kick", "logout", t("adm_kick_all"), "warn")}
          ${btn("banip", "shield", t("adm_ban_ip"), "danger")}
          ${btn("ban", "ban", u.banned ? t("adm_unban") : t("adm_ban"), u.banned ? "" : "danger")}
        </div>
        <div class="auser-devices hidden"></div>
      </div>`;
    }).join("");
    wrap.querySelectorAll(".auser").forEach((el) => {
      const login = el.dataset.login;
      el.querySelectorAll(".auser-actions button").forEach((b) => b.onclick = () => adminAction(b.dataset.act, login, el));
    });
  }

  window.addEventListener("admin-refresh", () => { loadAdminUsers(); loadAdminStats(); });
  async function adminAction(act, login, el) {
    if (act === "ban") {
      const u = usersCache.find((x) => x.login === login);
      const banned = !(u && u.banned);
      if (!banned) {   // unban needs no reason
        const { ok, data } = await aapi("/api/admin/ban", { login, banned: false });
        if (!ok) return notify((data && data.error) || "error");
        notify(t("adm_done_unban", { login }));
        loadAdminUsers(); loadAdminStats();
        return;
      }
      openBanModal(login);
    } else if (act === "banip") {
      if (!confirm(t("adm_confirm_banip", { login }))) return;
      const { ok, data } = await aapi("/api/admin/ban-ip", { login });
      notify(ok ? t("adm_done_banip", { ip: data.ip }) : ((data && data.error) || "error"));
      loadAdminUsers(); loadAdminStats();
    } else if (act === "kick") {
      const { ok } = await aapi("/api/admin/kick", { login });
      notify(ok ? t("adm_done_kick", { login }) : "error"); loadAdminUsers();
    } else if (act === "devices") {
      const box = el.querySelector(".auser-devices");
      if (!box.classList.contains("hidden")) { box.classList.add("hidden"); return; }
      const { ok, data } = await aapi("/api/admin/devices?login=" + encodeURIComponent(login), null, "GET");
      if (!ok) return;
      box.innerHTML = data.length ? data.map((d) => `<div class="adev"><span>${esc(d.ip || "?")}</span><code>${esc(d.id.slice(0, 8))}</code><button data-id="${esc(d.id)}">${t("adm_kick_dev")}</button></div>`).join("") : `<div class="admin-empty">${t("adm_no_devices")}</div>`;
      box.querySelectorAll("button").forEach((b) => b.onclick = async () => { await aapi("/api/admin/kick-device", { socketId: b.dataset.id }); notify(t("adm_done_kick_dev")); adminAction("devices", login, el); adminAction("devices", login, el); });
      box.classList.remove("hidden");
    } else if (act === "rename") {
      const u = usersCache.find((x) => x.login === login);
      const name = await askText(t("adm_new_name"), (u && u.name) || "");
      if (name == null || !name.trim()) return;
      const { ok, data } = await aapi("/api/admin/rename", { login, name: name.trim() });
      notify(ok ? t("adm_done_rename") : ((data && data.error) || "error")); loadAdminUsers();
    } else if (act === "email") {
      const u = usersCache.find((x) => x.login === login);
      const email = await askText(t("adm_new_email"), (u && u.email) || "");
      if (email == null || !email.trim()) return;
      const { ok, data } = await aapi("/api/admin/set-email", { login, email: email.trim() });
      notify(ok ? t("adm_done_email") : ((data && data.error) || "error")); loadAdminUsers();
    } else if (act === "reset") {
      const { ok, data } = await aapi("/api/admin/send-reset", { login });
      notify(ok ? t("adm_done_reset", { email: data.email }) : (data && data.error) === "no_email" ? t("adm_no_email") : "error");
    } else if (act === "clear-unstable") {
      if (!confirm(t("adm_confirm_clear_unstable", { login }))) return;
      const { ok } = await aapi("/api/admin/clear-unstable", { login });
      notify(ok ? t("adm_done_clear_unstable", { login }) : "error"); loadAdminUsers();
    }
  }

  async function loadAdminLogs() {
    loadAdminSys();
    const { ok, data } = await aapi("/api/admin/logs", null, "GET");
    if (!ok) return;
    const pre = $("adminLogs");
    pre.textContent = data.map((l) => `[${new Date(l.t).toLocaleTimeString()}] ${l.level.toUpperCase()}  ${l.line}`).join("\n");
    pre.scrollTop = pre.scrollHeight;
  }
  async function loadAdminSys() {
    const box = $("adminSys"); if (!box) return;
    const { ok, data } = await aapi("/api/admin/sys", null, "GET");
    if (!ok || !data) { box.innerHTML = ""; return; }
    const gb = (b) => (b / 1073741824).toFixed(2) + " GB";
    const pct = (used, total) => total ? Math.round((used / total) * 100) : 0;
    const cell = (label, used, total, extra) => {
      const p = pct(used, total);
      const cls = p >= 90 ? "hot" : p >= 75 ? "warn" : "";
      return `<div class="asys-cell ${cls}"><div class="asys-top"><span>${label}</span><b>${p}%</b></div>` +
        `<div class="asys-bar"><span style="width:${p}%"></span></div>` +
        `<div class="asys-sub">${gb(used)} / ${gb(total)}${extra ? " · " + extra : ""}</div></div>`;
    };
    const m = data.mem || {}, d = data.disk || {};
    const memUsed = (m.total || 0) - (m.free || 0);
    const load = Array.isArray(data.load) ? data.load.map((x) => x.toFixed(2)).join(" ") : "";
    let html = cell("RAM", memUsed, m.total || 0, m.rss ? "app " + gb(m.rss) : "");
    if (d.total) html += cell("Disk", (d.total || 0) - (d.free || 0), d.total || 0, "");
    html += `<div class="asys-cell"><div class="asys-top"><span>Load</span><b>${load}</b></div><div class="asys-sub">up ${Math.floor((data.uptime || 0) / 3600)}h · app ${Math.floor((data.procUptime || 0) / 3600)}h</div></div>`;
    box.innerHTML = html;
  }
  async function loadAdminIps() {
    const { ok, data } = await aapi("/api/admin/banned-ips", null, "GET");
    if (!ok) return;
    const box = $("adminIps");
    box.innerHTML = data.length ? data.map((r) => `<div class="aip"><span>${esc(r.ip)}</span><em>${esc(r.reason || "")}</em><button data-ip="${esc(r.ip)}">${t("adm_unban_ip")}</button></div>`).join("") : `<div class="admin-empty">${t("adm_no_ipbans")}</div>`;
    box.querySelectorAll("button").forEach((b) => b.onclick = async () => { await aapi("/api/admin/unban-ip", { ip: b.dataset.ip }); loadAdminIps(); loadAdminStats(); });
  }

  $("adminSearch") && ($("adminSearch").oninput = debounce(loadAdminUsers, 300));
  $("adminLogRefresh") && ($("adminLogRefresh").onclick = loadAdminLogs);
  $("adminIpBan") && ($("adminIpBan").onclick = async () => {
    const ip = ($("adminIpInput").value || "").trim(); if (!ip) return;
    const { ok, data } = await aapi("/api/admin/ban-ip", { ip });
    if (ok) { $("adminIpInput").value = ""; loadAdminIps(); loadAdminStats(); notify(t("adm_done_banip", { ip: data.ip })); }
    else notify((data && data.error) || "error");
  });
})();

// ==================== Theme Studio ====================
(function initThemeStudio() {
  const ov = $("themeStudio"); if (!ov) return;
  let cur = { ...DEFAULT_TOKENS };
  let curId = null;

  function open() { ov.classList.remove("hidden"); showTab("editor"); writeControls(cur); loadMine(); }
  function close() { ov.classList.add("hidden"); clearThemePreview(); }
  $("openThemeStudio") && ($("openThemeStudio").onclick = open);
  $("tsClose") && ($("tsClose").onclick = close);
  ov.addEventListener("click", (e) => { if (e.target === ov) close(); });
  function showTab(name) {
    ov.querySelectorAll(".settings-tab").forEach((b) => b.classList.toggle("active", b.dataset.tstab === name));
    ov.querySelectorAll(".ts-pane").forEach((p) => p.classList.toggle("active", p.dataset.tspane === name));
    if (name === "mine") loadMine();
    if (name === "workshop") loadWorkshop();
  }
  ov.querySelectorAll(".settings-tab").forEach((b) => b.onclick = () => showTab(b.dataset.tstab));

  // ---- editor controls ----
  const C = {
    name: $("tsName"), primary: $("tsPrimary"), secondary: $("tsSecondary"), bg: $("tsBg"), border: $("tsBorder"),
    online: $("tsOnline"), dnd: $("tsDnd"), offline: $("tsOffline"),
    alpha: $("tsAlpha"), blur: $("tsBlur"), font: $("tsFont"), fontCustom: $("tsFontCustom"), bgUrl: $("tsBgUrl"),
    radius: $("tsRadius"),
  };
  // Hex fields mirror the colour pickers both ways (typing a hex is faster than fishing for it).
  const hexes = [...ov.querySelectorAll(".ts-hex")];
  const syncHexes = () => hexes.forEach((h) => { const c = $(h.dataset.for); if (c && document.activeElement !== h) h.value = c.value; });
  hexes.forEach((h) => {
    const commit = () => { let v = h.value.trim(); if (!v.startsWith("#")) v = "#" + v; if (/^#[0-9a-f]{6}$/i.test(v)) { $(h.dataset.for).value = v.toLowerCase(); livePreview(); } else h.value = $(h.dataset.for).value; };
    h.addEventListener("change", commit);
    h.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); h.blur(); } });
  });
  // Roundness shortcuts under the slider.
  const RADIUS_PRESETS = [[0, "ts_r_square"], [1, "ts_r_default"], [1.8, "ts_r_round"]];
  function renderRadiusOpts() {
    const box = $("tsRadiusOpts"); if (!box) return;
    const v = Number(C.radius.value);
    if (!box.children.length) for (const [rv, key] of RADIUS_PRESETS) {
      const b = document.createElement("button"); b.type = "button"; b.className = "ld-opt"; b.dataset.v = rv; b.textContent = t(key);
      b.onclick = () => { C.radius.value = rv; livePreview(); };
      box.appendChild(b);
    }
    box.querySelectorAll(".ld-opt").forEach((b) => b.classList.toggle("on", Math.abs(+b.dataset.v - v) < 0.001));
    $("tsRadiusV").textContent = v === 0 ? t("ts_r_square") : Math.round(v * 100) + "%";
  }
  // "Start from": a few complete looks to begin with (status colours keep the defaults).
  const TS_PRESETS = [
    ["Matrix",   { primary: "#00ff5a", secondary: "#3df58a", bg: "#000604", border: "#00ff5a", radius: 1, font: "" }],
    ["Ocean",    { primary: "#38bdf8", secondary: "#818cf8", bg: "#0b1220", border: "#38bdf8", radius: 1.4, font: "Inter" }],
    ["Sunset",   { primary: "#fb7185", secondary: "#f59e0b", bg: "#1a0f14", border: "#fb7185", radius: 1.2, font: "Poppins" }],
    ["Paper",    { primary: "#2563eb", secondary: "#0ea5e9", bg: "#f7f7f5", border: "#2563eb", radius: 0.8, font: "Inter" }],
    ["Terminal", { primary: "#e5e5e5", secondary: "#a3a3a3", bg: "#0a0a0a", border: "#e5e5e5", radius: 0, font: "JetBrains Mono" }],
  ];
  function renderPresets() {
    const box = $("tsPresets"); if (!box || box.children.length) return;
    for (const [name, tk] of TS_PRESETS) {
      const b = document.createElement("button"); b.type = "button"; b.className = "ts-preset";
      b.innerHTML = `<span class="tp-sw" style="background:${tk.bg}"><i style="background:${tk.primary}"></i><i style="background:${tk.secondary}"></i></span><span>${escapeHtml(name)}</span>`;
      b.onclick = () => { const keepName = C.name.value; writeControls({ ...DEFAULT_TOKENS, ...tk, name: keepName }); livePreview(); };
      box.appendChild(b);
    }
  }
  function writeControls(tk) {
    C.name.value = tk.name || "My Theme";
    C.primary.value = tk.primary; C.secondary.value = tk.secondary; C.bg.value = tk.bg;
    C.border.value = tk.border || tk.primary || "#00ff5a";
    C.online.value = tk.online; C.dnd.value = tk.dnd; C.offline.value = tk.offline;
    C.alpha.value = Math.max(25, Math.round((tk.alpha ?? 0.92) * 100)); C.blur.checked = Number(tk.blur) > 0;
    const presets = [...C.font.options].map((o) => o.value);
    if (tk.font && !presets.includes(tk.font)) { C.font.value = "__custom"; C.fontCustom.classList.remove("hidden"); C.fontCustom.value = tk.font; }
    else { C.font.value = tk.font || ""; C.fontCustom.classList.add("hidden"); C.fontCustom.value = ""; }
    C.bgUrl.value = tk.bgImage || "";
    C.radius.value = Math.max(0, Math.min(2, Number(tk.radius ?? 1)));
    $("tsAlphaV").textContent = C.alpha.value + "%";
    syncHexes(); renderRadiusOpts(); renderPresets();
  }
  function readControls() {
    const font = C.font.value === "__custom" ? (C.fontCustom.value || "").trim() : C.font.value;
    return {
      name: (C.name.value || "My Theme").trim(), primary: C.primary.value, secondary: C.secondary.value, bg: C.bg.value,
      border: C.border.value, online: C.online.value, dnd: C.dnd.value, offline: C.offline.value,
      alpha: Number(C.alpha.value) / 100, blur: C.blur.checked ? 9 : 0, font, bgImage: (C.bgUrl.value || "").trim(),
      radius: Number(C.radius.value),
    };
  }
  function livePreview() {
    cur = readControls();
    $("tsAlphaV").textContent = C.alpha.value + "%";
    syncHexes(); renderRadiusOpts();
    applyUserTheme(cur, { preview: true });
  }
  Object.values(C).forEach((el) => { if (el) { el.addEventListener("input", livePreview); el.addEventListener("change", livePreview); } });
  C.font.addEventListener("change", () => { C.fontCustom.classList.toggle("hidden", C.font.value !== "__custom"); livePreview(); });
  $("tsBgUpload") && ($("tsBgUpload").onclick = () => $("tsBgFile").click());
  $("tsBgFile") && ($("tsBgFile").onchange = (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    if (f.size > 2 * 1024 * 1024) { tsMsg(t("ts_img_too_big"), true); return; }
    const r = new FileReader(); r.onload = () => { C.bgUrl.value = r.result; livePreview(); }; r.readAsDataURL(f);
  });
  $("tsReset") && ($("tsReset").onclick = () => { cur = { ...DEFAULT_TOKENS }; curId = null; writeControls(cur); livePreview(); });

  function tsMsg(text, err) { const m = $("tsMsg"); if (!m) return; m.className = "form-error" + (err ? "" : " ok"); m.textContent = text; }

  // ---- save / publish ----
  async function save() {
    cur = readControls();
    const { ok, data } = await api("/api/themes", { id: curId, name: cur.name, tokens: cur });
    if (!ok) { tsMsg((data && data.error) === "too_many" ? t("ts_too_many") : t("err_generic"), true); return null; }
    curId = data.id;
    applyUserTheme(cur); // persist + apply for real
    tsMsg(t("ts_saved"));
    loadMine();
    return curId;
  }
  $("tsSave") && ($("tsSave").onclick = save);
  $("tsPublish") && ($("tsPublish").onclick = async () => {
    let id = curId; if (!id) id = await save(); if (!id) return;
    const { ok, data } = await api(`/api/themes/${id}/publish`, { published: true });
    if (!ok) { tsMsg((data && data.error) === "publish_limit" ? t("ts_publish_limit", { n: (data && data.limit) || 3 }) : t("err_generic"), true); return; }
    tsMsg(t("ts_published")); loadMine();
  });

  // Mini mock-up of the app painted in the theme's colors — a real little preview.
  function swatch(tkRaw) {
    const t = { ...DEFAULT_TOKENS, ...(tkRaw || {}) };
    const bg2 = shade(t.bg, 12), line = shade(t.bg, 30), txt = shade(t.primary, 55);
    const st = (c) => `<i style="background:${escapeHtml(c)}"></i>`;
    return `<div class="ts-thumb" style="background:${escapeHtml(t.bg)}">
      <div class="tt-side" style="background:${escapeHtml(bg2)}">
        <span class="tt-ava" style="background:${escapeHtml(t.primary)}"></span>
        <span class="tt-l" style="background:${escapeHtml(line)}"></span>
        <span class="tt-l" style="background:${escapeHtml(line)}"></span>
      </div>
      <div class="tt-main">
        <div class="tt-head" style="border-color:${escapeHtml(line)}"><b style="background:${escapeHtml(t.primary)}"></b><em style="background:${escapeHtml(line)}"></em></div>
        <span class="tt-bub" style="background:${escapeHtml(bg2)}"></span>
        <span class="tt-bub out" style="background:${escapeHtml(t.primary)};border-color:rgba(${hexToRgb(t.secondary).join(",")},.9)"></span>
        <div class="tt-status">${st(t.online)}${st(t.dnd)}${st(t.offline)}</div>
      </div>
    </div>`;
  }

  // ---- my themes ----
  async function loadMine() {
    const { ok, data } = await api("/api/themes", null, "GET");
    const box = $("tsMine"); if (!box) return;
    if (!ok) { box.innerHTML = ""; return; }
    $("tsMineHint").textContent = t("ts_mine_hint", { pub: data.published, max: data.limits.published });
    if (!data.themes.length) { box.innerHTML = `<div class="admin-empty">${t("ts_no_mine")}</div>`; return; }
    box.innerHTML = data.themes.map((th) => `<div class="ts-item" data-id="${th.id}">
      ${swatch(th.tokens)}
      <div class="ts-item-meta"><b>${escapeHtml(th.name)}</b><small>${th.published ? "🌐 " + t("ts_published_tag") + " · " + th.installs + " ⤓" : t("ts_private")}</small></div>
      <div class="ts-item-actions">
        <button data-a="apply">${t("ts_apply")}</button>
        <button data-a="edit">${t("ts_edit")}</button>
        <button data-a="pub" class="${th.published ? "" : "accent"}">${th.published ? t("ts_unpublish") : t("ts_publish")}</button>
        ${th.published ? `<button data-a="share">${t("theme_share")}</button>` : ""}
        <button data-a="del" class="danger">${t("ts_delete")}</button>
      </div></div>`).join("");
    box.querySelectorAll(".ts-item").forEach((el) => {
      const th = data.themes.find((x) => x.id === Number(el.dataset.id));
      el.querySelectorAll("button").forEach((b) => b.onclick = () => mineAction(b.dataset.a, th));
    });
  }
  async function mineAction(a, th) {
    if (a === "apply") { cur = { ...DEFAULT_TOKENS, ...th.tokens }; curId = th.id; applyUserTheme(cur); notify(t("ts_applied")); }
    else if (a === "edit") { cur = { ...DEFAULT_TOKENS, ...th.tokens }; curId = th.id; writeControls(cur); showTab("editor"); livePreview(); }
    else if (a === "pub") {
      const { ok, data } = await api(`/api/themes/${th.id}/publish`, { published: !th.published });
      if (!ok) { notify((data && data.error) === "publish_limit" ? t("ts_publish_limit", { n: (data && data.limit) || 3 }) : t("err_generic")); return; }
      loadMine();
    } else if (a === "share") {
      // A published theme is installable by id — the link just carries that id, and the
      // startup handler below installs + applies it for whoever opens it.
      copyToClipboard(location.origin + "/?theme=" + th.id);
      notify(t("theme_share_copied"));
    } else if (a === "del") {
      if (!confirm(t("ts_del_confirm", { name: th.name }))) return;
      await api(`/api/themes/${th.id}`, null, "DELETE");
      if (curId === th.id) curId = null;
      loadMine();
    }
  }

  // ---- live preview (desktop / phone) ----
  // The mock is plain markup styled by the same custom properties as the app, so every token
  // edit shows up in it for free — no second theming path to keep in sync.
  const pvTabs = document.querySelector(".ts-pv-tabs");
  pvTabs && pvTabs.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pv]"); if (!b) return;
    pvTabs.querySelectorAll("[data-pv]").forEach((x) => x.classList.toggle("active", x === b));
    const pv = document.getElementById("tsPv");
    if (pv) pv.className = "ts-pv " + b.dataset.pv;
  });

  // ---- workshop ----
  async function loadWorkshop() {
    const q = ($("tsWsSearch").value || "").trim();
    const { ok, data } = await api("/api/themes/workshop?q=" + encodeURIComponent(q), null, "GET");
    const box = $("tsWorkshop"); if (!box) return;
    if (!ok) { box.innerHTML = ""; return; }
    if (!data.themes.length) { box.innerHTML = `<div class="admin-empty">${t("ts_no_ws")}</div>`; return; }
    box.innerHTML = data.themes.map((th) => `<div class="ts-item" data-id="${th.id}">
      ${swatch(th.tokens)}
      <div class="ts-item-meta"><b>${escapeHtml(th.name)}</b><small>${t("ts_by", { who: "@" + escapeHtml(th.owner) })} · ${th.installs} ⤓</small></div>
      <div class="ts-item-actions">
        <button data-a="apply" class="accent">${t("ts_apply")}</button>
        <button data-a="copy">${t("ts_save_copy")}</button>
      </div></div>`).join("");
    box.querySelectorAll(".ts-item").forEach((el) => {
      const th = data.themes.find((x) => x.id === Number(el.dataset.id));
      el.querySelectorAll("button").forEach((b) => b.onclick = () => wsAction(b.dataset.a, th));
    });
  }
  async function wsAction(a, th) {
    const { ok, data } = await api(`/api/themes/${th.id}/install`, {});
    const tokens = (ok && data.theme && data.theme.tokens) ? data.theme.tokens : th.tokens;
    if (a === "apply") { cur = { ...DEFAULT_TOKENS, ...tokens }; curId = null; applyUserTheme(cur); addFavTheme(th.name, tokens); notify(t("ts_applied")); }
    else if (a === "copy") {
      const r = await api("/api/themes", { name: (th.name || "Theme") + " *", tokens: { ...DEFAULT_TOKENS, ...tokens } });
      notify(r.ok ? t("ts_copied") : ((r.data && r.data.error) === "too_many" ? t("ts_too_many") : t("err_generic")));
    }
  }
  $("tsWsSearch") && ($("tsWsSearch").oninput = debounce(loadWorkshop, 300));
})();
