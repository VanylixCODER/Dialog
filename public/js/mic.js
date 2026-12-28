// Opening a microphone that really hears. "Default" is often a webcam or an empty socket, and some drivers
// give pure silence in the browser's usual voice mode, while other programs on the same computer work.
// Used by both designs. audioCtx: gives the page's AudioContext; desktop, android: inside our own apps.
export function microphones({ audioCtx, desktop, android }) {

// usual: the system or browser cancels echo as it likes. soft: only the browser does. raw: the sound as it comes.
const KEY = "dialog_beta_micmode";
const modes = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };
const setMode = (id, m) => localStorage.setItem(KEY, JSON.stringify({ ...modes(), [id]: m }));
const ask = (id, m, extra = {}, exact = false) => navigator.mediaDevices.getUserMedia({ audio: {
  echoCancellation: m === "raw" ? false : m === "soft" ? "remote-only" : true, autoGainControl: m !== "raw", noiseSuppression: false, ...(m === "raw" ? {} : extra),
  ...(id ? { deviceId: exact ? { exact: id } : { ideal: id } } : {}) } });
const inputs = async () => (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "audioinput" && d.deviceId);
const real = (d) => d.deviceId !== "default" && d.deviceId !== "communications";
// ---------- which one ----------
// `hand`: what the person picked, by id, with its name: ids change when a device moves to another socket or the browser
// makes new ones, the name stays. `auto`: what listening found out, for one set of plugged in devices only.
const PICK = "dialog_mic_pick", note = () => { try { return { hand: {}, auto: {}, heard: {}, ...JSON.parse(localStorage.getItem(PICK) || "{}") }; } catch { return { hand: {}, auto: {}, heard: {} }; } }, keep = (x) => localStorage.setItem(PICK, JSON.stringify(x));
const plain = (l) => String(l || "").replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "").trim();
const LOOP = /stereo ?mix|what u hear|wave ?out|loopback|^monitor of|стерео ?микшер|cable output|voicemeeter|virtual/i;   // hears the computer, not a person
const AIR = /bluetooth|hands-?free|airpods|buds|\bhfp\b/i;       // opening one makes its music sound bad
const setKey = (all, id) => [id || "-", plain(all.find((d) => d.deviceId === "default")?.label), ...all.filter(real).map((d) => d.deviceId.slice(0, 12)).sort()].join("|");
// What to open for the chosen id ("" = the system's choice). Other messengers take the system's microphone for calls
// ("communications" on Windows) and not the general one, which is often a webcam or a line input.
async function choose(id) {
  const all = await inputs(), n = note();
  if (id && !all.some((d) => d.deviceId === id)) { const l = plain(n.hand[id]), same = l && all.find((d) => real(d) && plain(d.label) === l); id = same ? same.deviceId : ""; }
  const auto = n.auto[setKey(all, id)]; if (auto && all.some((d) => d.deviceId === auto)) return all.find((d) => d.deviceId === auto);
  if (id) return all.find((d) => d.deviceId === id);
  const def = all.find((d) => d.deviceId === "default"), com = all.find((d) => d.deviceId === "communications"); let d = com && def && com.groupId !== def.groupId ? com : def;
  if (d && LOOP.test(d.label)) d = all.find((x) => real(x) && !LOOP.test(x.label)) || d;
  return d;
}
// The person picked this one in a list.
async function picked(id) { const all = await inputs(), n = note(); n.hand[id] = plain(all.find((d) => d.deviceId === id)?.label) || "default"; for (const k of Object.keys(n.auto)) if (k.startsWith((id || "-") + "|")) delete n.auto[k]; keep(n); setMode(id, "usual"); }
const busy = (e) => ["NotReadableError", "AbortError"].includes(e?.name);

async function openMic(chosen, extra) {
  const d = await choose(chosen), id = !d || d.deviceId === "default" ? "" : d.deviceId;
  try { return await ask(id, modes()[id] || "usual", extra); } catch (e) {
    if (!busy(e)) throw e;                                      // taken by another program, or its driver refuses this mode
    for (const [d, m] of [[id, "raw"], ...(await inputs()).filter((x) => real(x) && x.deviceId !== id).map((x) => [x.deviceId, "usual"])]) try { return await ask(d, m, extra, !!d); } catch { /* next */ }
    throw e;
  }
}
function micError(e) {
  const n = e?.name;
  return n === "NotFoundError" || n === "OverconstrainedError" ? "mic_none" : busy(e) ? "mic_busy" : desktop ? "mic_denied_app" : "mic_denied";
}
// Which microphone the settings point at right now.
const wanted = choose;
const micName = (t) => (["default", "communications"].includes(t.getSettings().deviceId || "") ? t.label.replace(/^[^-()]{3,30} - (?=.)/, "") : t.label).replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "");

// ---------- is there any sound at all? ----------
const SILENT = 0.0006, TALK = 0.015, STEP = 150;                // a quiet room is above the first, a voice above the second
function ear(st) {
  const c = audioCtx(), src = c.createMediaStreamSource(st), an = c.createAnalyser(); an.fftSize = 8192; src.connect(an); const buf = new Float32Array(new ArrayBuffer(an.fftSize * 4));
  return { peak() { an.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v)); return p; }, off() { src.disconnect(); } };
}
// Only Chromium on a computer can hold several microphones open without asking again or cutting the first one off.
const canTry = !android && !/Mobi|Android|iPhone|iPad/.test(navigator.userAgent) && /Chrome\//.test(navigator.userAgent);

// Listens until the first real sound. When there is none, tries the same microphone in the other modes and, unless
// it was picked by hand, the other microphones, and hands over the one that hears someone talk. Never while muted.
// A microphone that does hear something can still be the wrong one (a webcam across the room). So once for every set of
// devices, unless one was picked by hand, the others listen along while the person talks, and a clearly better one takes over.
// on.found(stream, id, isAnotherMicrophone), on.silent(), on.others() → is anybody else talking (their voice comes out of the speakers)
function watchMic(track, chosen, on) {
  const c = audioCtx(); if (!c) return () => {};
  const mine = ear(new MediaStream([track])), at = track.getSettings(), byHand = !!chosen && note().hand[chosen] !== undefined && at.deviceId === chosen;
  let comparing = false, key = "", talked = 0, quiet = 0, alive = 0, clock = c.currentTime, tries = [], rounds = 0, tried = 0, told = false, over = false, opening = false;
  const close = (keep) => { for (const x of tries) { x.ear.off(); if (x !== keep) x.st.getTracks().forEach((y) => y.stop()); } tries = []; };
  const stop = () => { if (over) return; over = true; clearInterval(timer); close(); mine.off(); };
  const open = async () => {
    opening = true; rounds++; tried = 0; const all = await inputs(), can = track.getCapabilities?.()?.echoCancellation || [], now = modes()[chosen] || "usual", group = at.groupId, seen = new Set([group]);
    const id = byHand ? chosen : all.find((d) => real(d) && d.groupId === group)?.deviceId || at.deviceId || "";
    const list = ["usual", "soft", "raw"].filter((m) => m !== now && (m !== "soft" || can.includes("remote-only"))).map((m) => [id, m]);
    if (!byHand) for (const d of [...all.filter((d) => d.deviceId === "communications").map((d) => all.find((x) => real(x) && x.groupId === d.groupId) || d), ...all.filter(real)]) if (!seen.has(d.groupId) && list.length < 7) { seen.add(d.groupId); list.push([d.deviceId, "usual"]); }
    const got = await Promise.all(list.map(([d, m]) => ask(d, m, {}, !!d).then((st) => ({ st, ear: ear(st), id: d, mode: m, talk: 0 }), () => null)));
    tries = got.filter(Boolean); opening = false; if (over || !track.enabled) close();
  };
  const mayCompare = async () => {
    if (!canTry || !on.others || byHand || note().hand[chosen] !== undefined) return stop();
    const all = await inputs(), n = note(); key = setKey(all, chosen); if (over) return; if (n.heard[key] || n.auto[key] || (modes()[chosen] || "usual") !== "usual") return stop();
    comparing = true;
  };
  const openOthers = async () => {
    opening = true; const all = await inputs(), seen = new Set([at.groupId]), list = all.filter((d) => real(d) && !LOOP.test(d.label) && !AIR.test(d.label) && !seen.has(d.groupId) && seen.add(d.groupId)).slice(0, 4);
    if (!list.length || AIR.test(track.label)) return stop();
    const got = await Promise.all(list.map((d) => ask(d.deviceId, "usual", {}, true).then((st) => ({ st, ear: ear(st), id: d.deviceId, talk: 0 }), () => null)));
    tries = got.filter(Boolean); opening = false; tried = 0; talked = 0; if (over || !track.enabled) return close(); if (!tries.length) stop();
  };
  const done = (hit) => { const n = note(); n.heard[key] = 1; if (hit) n.auto[key] = hit.id; const k = Object.keys(n.heard); for (const x of k.slice(0, Math.max(0, k.length - 20))) { delete n.heard[x]; delete n.auto[x]; } keep(n); if (hit) close(hit); stop(); if (hit) on.found(hit.st, hit.id, true); };
  // One round of the comparison: only moments when somebody talks here and nobody talks on the other side.
  const compare = () => {
    if (on.others()) return; const m = mine.peak(); if (!tries.length) { if (m > SILENT * 3) void openOthers(); return; }
    tried += STEP; const l = tries.map((x) => x.ear.peak()), top = Math.max(m, ...l); if (top < TALK * 2 || m < SILENT) { if (tried > 60000) stop(); return; }
    talked++; tries.forEach((x, i) => { if (l[i] > m * 3 && l[i] === top) x.talk++; }); if (talked < 16) return;
    done(tries.find((x) => x.talk >= talked * 0.8));
  };
  const timer = setInterval(() => {
    if (track.readyState === "ended") return stop();
    const ran = c.currentTime > clock; clock = c.currentTime;
    if (!track.enabled) return close();                         // muted means nothing listens
    if (c.state !== "running" || !ran || opening) return;       // our own ears are asleep: says nothing about the microphone
    if (comparing) return compare();
    if (mine.peak() > SILENT) { if (++alive === 3) { close(); void mayCompare(); } return; }
    if (alive >= 3) return;
    quiet += STEP;
    if (tries.length) {
      tried += STEP; for (const x of tries) if (x.ear.peak() > TALK) x.talk++;
      const hit = tries.find((x) => x.talk >= 3);
      if (hit) { const other = hit.st.getAudioTracks()[0].getSettings().groupId !== at.groupId; setMode(hit.id, hit.mode); if (!other) setMode(chosen, hit.mode); else void inputs().then((all) => { const n = note(); n.auto[setKey(all, chosen)] = hit.id; keep(n); }); close(hit); stop(); return on.found(hit.st, other ? hit.id : chosen, other); }
      if (tried > 12000) close();
    } else if (canTry && quiet > 3000 && rounds < 2) return void open();
    if (quiet > 9000 && !told) { told = true; on.silent(); }
  }, STEP);
  return stop;
}
return { openMic, micError, micName, picked, wanted, watchMic };
}
