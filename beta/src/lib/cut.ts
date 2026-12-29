// The work behind the sound cutter (views/SoundCut.tsx): read any sound or film, find its loudness, write the chosen piece as WAV.
const PHONE = matchMedia("(pointer: coarse)").matches;
export const MINUTES = PHONE ? 15 : 30, MB = PHONE ? 150 : 500;   // all of it is held in memory, unpacked
export type Bad = "big" | "long" | "none";
const wrong = (why: Bad) => Object.assign(new Error(why), { why });

const lengthOf = (f: File) => new Promise<number>((ok) => {
  const v = document.createElement("video"), url = URL.createObjectURL(f), end = (n: number) => { clearTimeout(t); v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); ok(n); }, t = setTimeout(() => end(0), 6000);
  v.preload = "metadata"; v.onloadedmetadata = () => end(Number.isFinite(v.duration) ? v.duration : 0); v.onerror = () => end(0); v.src = url;
});
export async function readSound(f: File): Promise<AudioBuffer> {
  if (f.size > MB * 1e6) throw wrong("big");
  const sec = await lengthOf(f); if (sec > MINUTES * 60 + 1) throw wrong("long");
  let b: AudioBuffer; try { b = await new OfflineAudioContext(1, 1, sec > 600 ? 32000 : 44100).decodeAudioData(await f.arrayBuffer()); } catch { throw wrong("none"); }
  if (b.duration < 0.05) throw wrong("none"); if (b.duration > MINUTES * 60 + 1) throw wrong("long"); return b;
}

export const BIN = 256;
export function peaksOf(b: AudioBuffer) {
  const out = new Float32Array(Math.ceil(b.length / BIN)); let top = 0;
  for (let c = 0; c < Math.min(2, b.numberOfChannels); c++) { const d = b.getChannelData(c); for (let i = 0, k = 0; k < out.length; k++) { let m = out[k]; for (const e = Math.min(d.length, i + BIN); i < e; i++) { const v = d[i] < 0 ? -d[i] : d[i]; if (v > m) m = v; } out[k] = m; if (m > top) top = m; } }
  return { at: out, top: top || 1 };
}
export type Peaks = ReturnType<typeof peaksOf>;
// The loudest moment between two times, 0 to 1.
export function loudest(b: AudioBuffer, p: Peaks, from: number, to: number) {
  const i = Math.max(0, Math.floor(from * b.sampleRate)), e = Math.min(b.length, Math.ceil(to * b.sampleRate)); let m = 0;
  if (e - i < BIN * 2) { const d = b.getChannelData(0); for (let k = i; k < e; k++) m = Math.max(m, Math.abs(d[k])); }
  else for (let k = Math.floor(i / BIN); k < Math.min(p.at.length, Math.ceil(e / BIN)); k++) if (p.at[k] > m) m = p.at[k];
  return m / p.top;
}

// How long the sound takes to come in and to go: a click-free 5 ms, or a soft third of a second.
export const ramp = (sec: number, soft: boolean) => Math.min(sec / 4, soft ? 0.35 : 0.005);
export function wav(b: AudioBuffer, from: number, to: number, soft: boolean): Blob {
  const rate = b.sampleRate, i0 = Math.max(0, Math.round(from * rate)), n = Math.max(1, Math.min(b.length, Math.round(to * rate)) - i0), all = b.numberOfChannels, ch = Math.min(2, all), r = Math.max(1, Math.round(ramp(n / rate, soft) * rate));
  const d = Array.from({ length: all }, (_, c) => b.getChannelData(c)), out = new DataView(new ArrayBuffer(44 + n * ch * 2)), word = (at: number, s: string) => { for (let i = 0; i < 4; i++) out.setUint8(at + i, s.charCodeAt(i)); };
  word(0, "RIFF"); out.setUint32(4, 36 + n * ch * 2, true); word(8, "WAVE"); word(12, "fmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, rate, true); out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); word(36, "data"); out.setUint32(40, n * ch * 2, true);
  for (let i = 0, at = 44; i < n; i++) {
    const g = Math.min(1, i / r, (n - 1 - i) / r);
    for (let c = 0; c < ch; c++, at += 2) { let v = d[c][i0 + i]; if (all === 6) v = (v + 0.7 * d[2][i0 + i] + 0.7 * d[4 + c][i0 + i]) / 1.6; out.setInt16(at, Math.round(Math.max(-1, Math.min(1, v * g)) * 32767), true); }   // six channels: a film; its voices are in the middle one
  }
  return new Blob([out.buffer], { type: "audio/wav" });
}

export const clock = (s: number) => { const x = Math.round(Math.max(0, s) * 100), m = Math.floor(x / 6000), r = x % 6000; return `${m}:${String(Math.floor(r / 100)).padStart(2, "0")}.${String(r % 100).padStart(2, "0")}`; };
export function unclock(s: string): number | null { const m = /^\s*(?:(?:(\d+):)?(\d+):)?(\d+(?:[.,]\d*)?)\s*$/.exec(s); return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3].replace(",", ".")) : null; }
