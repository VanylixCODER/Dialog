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
const busy = (e) => ["NotReadableError", "AbortError"].includes(e?.name);

async function openMic(id, extra) {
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
// Which microphone the settings point at right now: the chosen one if it is plugged in, else the system's.
async function wanted(id) { const all = await inputs(); return all.find((d) => id && d.deviceId === id) || all.find((d) => d.deviceId === "default"); }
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
// on.found(stream, id, isAnotherMicrophone), on.silent()
function watchMic(track, chosen, on) {
  const c = audioCtx(); if (!c) return () => {};
  const mine = ear(new MediaStream([track])), at = track.getSettings(), byHand = !!chosen && at.deviceId === chosen;
  let quiet = 0, alive = 0, clock = c.currentTime, tries = [], rounds = 0, tried = 0, told = false, over = false, opening = false;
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
  const timer = setInterval(() => {
    if (track.readyState === "ended") return stop();
    const ran = c.currentTime > clock; clock = c.currentTime;
    if (!track.enabled) return close();                         // muted means nothing listens
    if (c.state !== "running" || !ran || opening) return;       // our own ears are asleep: says nothing about the microphone
    if (mine.peak() > SILENT) { if (++alive >= 3) stop(); return; }
    quiet += STEP;
    if (tries.length) {
      tried += STEP; for (const x of tries) if (x.ear.peak() > TALK) x.talk++;
      const hit = tries.find((x) => x.talk >= 3);
      if (hit) { const other = hit.st.getAudioTracks()[0].getSettings().groupId !== at.groupId; setMode(hit.id, hit.mode); if (!other) setMode(chosen, hit.mode); close(hit); stop(); return on.found(hit.st, other ? hit.id : chosen, other); }
      if (tried > 12000) close();
    } else if (canTry && quiet > 3000 && rounds < 2) return void open();
    if (quiet > 9000 && !told) { told = true; on.silent(); }
  }, STEP);
  return stop;
}
return { openMic, micError, micName, setMode, wanted, watchMic };
}
