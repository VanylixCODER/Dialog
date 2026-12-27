// Is music playing inside Dialog, and where is its beat? A song in a chat always counts. A video or the sound of a
// shared screen counts once a steady beat is heard in it, so that talk doesn't. Only listens, never changes the sound.
import { myScreenSound } from "../call/engine";
import { audioCtx } from "./sound";

type Tap = { of: object; an?: AnalyserNode; src?: MediaStreamAudioSourceNode; sure: boolean };
const N = 240, STEP = 22;   // about five seconds of loudness changes

function playing(): { of: HTMLMediaElement | MediaStream; sure: boolean } | null {
  let maybe: HTMLMediaElement | MediaStream | null = null;
  for (const m of document.querySelectorAll<HTMLMediaElement>(".song audio, .msg video, .lb video, audio[data-screen]")) {
    if (m.paused || m.ended || m.muted || !m.volume || m.readyState < 2) continue;
    if (m.matches(".song audio")) return { of: m, sure: true };
    if (!m.dataset.screen || (m.srcObject as MediaStream | null)?.getAudioTracks().length) maybe ||= m;
  }
  maybe ||= myScreenSound(); return maybe && { of: maybe, sure: false };
}

export function ears() {
  let tap: Tap | null = null, prev = new Uint8Array(0), bins = new Uint8Array(new ArrayBuffer(0)), env: number[] = [], times: number[] = [], period = 0.53, beat = 0, at = performance.now(), loud = 0, on = false, heard = at, steady = 0, look = 0, think = 0;
  const drop = () => { tap?.src?.disconnect(); tap = null; env = []; times = []; on = false; loud = 0; steady = 0; period = 0.53; };
  const listen = (p: NonNullable<ReturnType<typeof playing>>) => {
    drop(); tap = { of: p.of, sure: p.sure }; heard = performance.now();
    try {
      const m = p.of as HTMLMediaElement & { captureStream?: () => MediaStream }, s = p.of instanceof MediaStream ? p.of : (m.srcObject as MediaStream | null) || m.captureStream?.(), tr = s?.getAudioTracks()[0], c = tr && audioCtx();
      if (!c || !tr) return;   // no way to listen in this browser: a song gets an ordinary tempo
      tap.src = c.createMediaStreamSource(new MediaStream([tr])); tap.an = c.createAnalyser(); tap.an.fftSize = 512; tap.an.smoothingTimeConstant = 0; tap.src.connect(tap.an);
      bins = new Uint8Array(new ArrayBuffer(tap.an.frequencyBinCount)); prev = new Uint8Array(bins.length);
    } catch { /* same */ }
  };
  // The distance at which the changes in loudness repeat best, between 65 and 180 beats a minute.
  const tempo = () => {
    const n = env.length, dt = (times[n - 1] - times[0]) / (n - 1) / 1000, mean = env.reduce((a, b) => a + b, 0) / n, e = env.map((v) => v - mean), all = e.reduce((a, b) => a + b * b, 0) || 1;
    let best = 0, lag = 0;
    for (let l = Math.round(0.33 / dt); l <= Math.round(0.92 / dt) && l < n / 2; l++) { let s = 0; for (let i = l; i < n; i++) s += e[i] * e[i - l]; const r = (s / all) * (n / (n - l)), w = r * (1 - 0.35 * Math.abs(Math.log2((l * dt) / 0.5))); if (w > best) { best = w; lag = l * dt; } }
    return { best, lag };
  };
  const tick = () => {
    const now = performance.now(), dt = Math.min(0.2, (now - at) / 1000); at = now; beat += dt / period;
    if (now - look > 400) { look = now; const p = playing(); if (!p) { if (tap) drop(); } else if (p.of !== tap?.of) listen(p); }
    if (!tap) return; if (!tap.an) { on = tap.sure; loud = 0.6; return; }
    tap.an.getByteFrequencyData(bins); let flux = 0, sum = 0;
    for (let i = 1; i < 80; i++) { flux += Math.max(0, bins[i] - prev[i]) * (i < 5 ? 3 : 1); sum += bins[i]; } prev.set(bins);
    loud += (Math.min(1, sum / 79 / 150) - loud) * 0.15; if (sum > 400) heard = now;
    env.push(flux); times.push(now); if (env.length > N) { env.shift(); times.shift(); }
    const mean = env.reduce((a, b) => a + b, 0) / env.length;
    if (flux > mean * 2.2 + 60) beat -= (beat - Math.round(beat)) * 0.22;   // a hit: the beat is about here
    if (env.length > N * 0.6 && now - think > 500) {
      think = now; const { best, lag } = tempo(); steady = best > 0.3 ? Math.min(8, steady + 1) : Math.max(0, steady - 1);
      if (best > 0.2) period = Math.abs(lag - period) < 0.06 ? period * 0.7 + lag * 0.3 : lag;
    }
    on = now - heard < 1500 && (tap.sure || (on ? steady > 0 : steady >= 4));
  };
  const i = setInterval(tick, STEP);
  return { stop() { clearInterval(i); drop(); }, get now() { return { on, beat: beat + (performance.now() - at) / 1000 / period, loud }; } };
}
