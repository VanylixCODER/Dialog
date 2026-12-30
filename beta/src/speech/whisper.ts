// Speech to text on this device: OpenAI's Whisper (MIT), the small multilingual models, run by onnxruntime. This file is the
// whole way from sound to words; worker.ts gives it the files. No library around it, so it stays a few KB and does just this:
//   sound at 16 kHz → pieces of up to 30 s, cut where it is quiet → a picture of the sound (log-mel) → the model's encoder →
//   the decoder, one bit of a word at a time.
import type { InferenceSession, Tensor } from "onnxruntime-web/wasm";
type Ort = { Tensor: typeof Tensor };
export type Model = { ort: Ort; enc: InferenceSession; dec: InferenceSession; words: string[]; layers: number; heads: number };

const RATE = 16000, FFT = 400, HOP = 160, MELS = 80, FRAMES = 3000, MAX = 30 * RATE;
const SOT = 50258, LANG0 = 50259, WRITE = 50359, SILENT = 50362, PLAIN = 50363, END = 50257;
export const LANGS = "en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su".split(" ");
// Signs that are never spoken (brackets, notes, slashes …), as the model's authors list them.
const NEVER = [1, 2, 7, 8, 9, 10, 14, 25, 26, 27, 28, 29, 31, 58, 59, 60, 61, 62, 63, 90, 91, 92, 93, 359, 503, 522, 542, 873, 893, 902, 918, 922, 931, 1350, 1853, 1982, 2460, 2627, 3246, 3253, 3268, 3536, 3846, 3961, 4183, 4667, 6585, 6647, 7273, 9061, 9383, 10428, 10929, 11938, 12033, 12331, 12562, 13793, 14157, 14635, 15265, 15618, 16553, 16604, 18362, 18956, 20075, 21675, 22520, 26130, 26161, 26435, 28279, 29464, 31650, 32302, 32470, 36865, 42863, 47425, 49870, 50254];

// It learned from subtitles: out of plain noise it makes the last line of a video. A piece that is only that is left out.
const PHANTOM = /^(thank you( so much)? for watching|thanks for watching|please subscribe|subtitles by .*|продолжение следует|субтитры (сделал|создавал|делал|подогнал).*|редактор субтитров .*|спасибо за просмотр|sous-titres? .*amara.*|untertitel .*(zdf|amara|funk).*|ご視聴ありがとうございました|字幕.{0,20})[\s.!…。]*$/i;

// ---------- sound → log-mel ----------
const hz = (m: number) => (m < 15 ? (m * 200) / 3 : 1000 * Math.exp((m - 15) * (Math.log(6.4) / 27))), mel = (f: number) => (f < 1000 ? (f * 3) / 200 : 15 + Math.log(f / 1000) * (27 / Math.log(6.4)));
let bank: { from: number; w: Float32Array }[] | null = null;
function filters() {
  if (bank) return bank; const top = mel(RATE / 2), p = Array.from({ length: MELS + 2 }, (_, i) => hz((top * i) / (MELS + 1))), step = RATE / FFT;
  return (bank = Array.from({ length: MELS }, (_, i) => { const [a, b, c] = [p[i], p[i + 1], p[i + 2]], from = Math.ceil(a / step), to = Math.min(FFT / 2, Math.floor(c / step)), w = new Float32Array(Math.max(0, to - from + 1)); for (let k = from; k <= to; k++) { const f = k * step; w[k - from] = Math.max(0, Math.min((f - a) / (b - a), (c - f) / (c - b))) * (2 / (c - a)); } return { from, w }; }));
}
// 400 points are 16 × 25: a plain sum over 25 and then four halvings are fast enough and exact.
const COS = Float64Array.from({ length: FFT }, (_, i) => Math.cos((2 * Math.PI * i) / FFT)), SIN = Float64Array.from({ length: FFT }, (_, i) => Math.sin((2 * Math.PI * i) / FFT)), WIN = Float64Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT));
function fft(x: Float64Array, at: number, step: number, n: number, re: Float64Array, im: Float64Array, o: number) {
  const turn = FFT / n; if (n === 25) { for (let k = 0; k < n; k++) { let r = 0, i = 0; for (let j = 0; j < n; j++) { const a = ((j * k) % n) * turn, v = x[at + j * step]; r += v * COS[a]; i -= v * SIN[a]; } re[o + k] = r; im[o + k] = i; } return; }
  const h = n / 2; fft(x, at, step * 2, h, re, im, o); fft(x, at + step, step * 2, h, re, im, o + h);
  for (let k = 0; k < h; k++) { const a = k * turn, r = re[o + h + k] * COS[a] + im[o + h + k] * SIN[a], i = im[o + h + k] * COS[a] - re[o + h + k] * SIN[a], r0 = re[o + k], i0 = im[o + k]; re[o + k] = r0 + r; im[o + k] = i0 + i; re[o + h + k] = r0 - r; im[o + h + k] = i0 - i; }
}
export function logMel(s: Float32Array) {
  const out = new Float32Array(MELS * FRAMES), b = filters(), x = new Float64Array(FFT), re = new Float64Array(FFT), im = new Float64Array(FFT), pow = new Float64Array(FFT / 2 + 1), at = (i: number) => (i < 0 ? s[-i] || 0 : i < s.length ? s[i] : 0); let top = -10;
  for (let t = 0; t < FRAMES; t++) {
    const start = t * HOP - FFT / 2; if (start >= s.length) { for (let m = 0; m < MELS; m++) out[m * FRAMES + t] = -10; continue; }
    for (let i = 0; i < FFT; i++) x[i] = at(start + i) * WIN[i]; fft(x, 0, 1, FFT, re, im, 0); for (let k = 0; k <= FFT / 2; k++) pow[k] = re[k] * re[k] + im[k] * im[k];
    for (let m = 0; m < MELS; m++) { const { from, w } = b[m]; let v = 0; for (let k = 0; k < w.length; k++) v += pow[from + k] * w[k]; const l = Math.log10(Math.max(v, 1e-10)); out[m * FRAMES + t] = l; if (l > top) top = l; }
  }
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(out[i], top - 8) + 4) / 4; return out;
}

// ---------- cutting ----------
const loud = (s: Float32Array, a: number, b: number) => { let e = 0; for (let i = a; i < b; i++) e += s[i] * s[i]; return Math.sqrt(e / Math.max(1, b - a)); };
export function pieces(s: Float32Array): [number, number][] {
  const out: [number, number][] = [], w = RATE / 5; let a = 0;
  while (s.length - a > MAX) { let best = a + MAX, low = Infinity; for (let i = a + MAX * 0.6; i + w <= a + MAX; i += w / 2) { const l = loud(s, i, i + w); if (l < low) { low = l; best = i + w / 2; } } out.push([a, best]); a = best; }
  if (s.length - a > RATE / 10) out.push([a, s.length]); return out;
}

// ---------- decoder ----------
// The model's words are bytes written as letters (GPT-2's way); this turns them back.
const BYTE = (() => { const m = new Map<string, number>(); let n = 0; for (let b = 0; b < 256; b++) { const plain = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || (b >= 174 && b <= 255); m.set(String.fromCodePoint(plain ? b : 256 + n++), b); } return m; })();
const read = (ids: number[], words: string[]) => new TextDecoder().decode(Uint8Array.from(ids.flatMap((i) => [...(words[i] || "")].map((c) => BYTE.get(c) ?? 32)))).replace(/\uFFFD/g, "");
// Small models sometimes get stuck on the same few words; returns how many of the last tokens to throw away.
export function stuck(l: number[]) { for (let n = 1; n <= 12; n++) { const times = n < 3 ? 6 : 4; if (l.length < n * times) continue; let same = true; for (let i = 1; same && i <= n * (times - 1); i++) same = l[l.length - i] === l[l.length - i - n]; if (same) return n * (times - 1); } return 0; }

type Said = { text: string; lang: string };
export async function hear(m: Model, sound: Float32Array, o: { lang?: string; likely?: string[]; part?: (text: string, done: number) => void; stop?: () => boolean }): Promise<Said> {
  const { Tensor: T } = m.ort, list = pieces(sound); let lang = o.lang && LANGS.includes(o.lang) ? o.lang : "", text = "";
  const never = new Set(NEVER), ints = (l: number[]) => new T("int64", BigInt64Array.from(l.map(BigInt)), [1, l.length]);
  for (const [n, [a, b]] of list.entries()) {
    if (o.stop?.()) break; const s = sound.subarray(a, b); if (loud(s, 0, s.length) < 0.0012) continue;
    const sees = Object.values(await m.enc.run({ [m.enc.inputNames[0]]: new T("float32", logMel(s), [1, MELS, FRAMES]) }))[0];
    let past: Record<string, Tensor> = {}; const blank = () => { past = {}; for (let i = 0; i < m.layers; i++) for (const w of ["decoder", "encoder"]) for (const k of ["key", "value"]) past[`past_key_values.${i}.${w}.${k}`] = new T("float32", new Float32Array(0), [1, m.heads, 0, 64]); };
    // One step; returns the scores for the last token given (or another row).
    const step = async (ids: number[], row = ids.length - 1) => {
      const first = !Object.values(past)[0].dims[2], r = await m.dec.run({ input_ids: ints(ids), encoder_hidden_states: sees, use_cache_branch: new T("bool", [!first], [1]), ...past });
      for (const k in r) if (k.startsWith("present")) { const p = k.replace("present", "past_key_values"); if (first || p.includes(".decoder.")) past[p] = r[k]; }
      const v = r.logits.dims[2]; return (r.logits.data as Float32Array).subarray(row * v, (row + 1) * v);
    };
    if (!lang) { blank(); const v = await step([SOT]); let top = -Infinity; LANGS.forEach((l, i) => { const x = v[LANG0 + i] + (o.likely?.includes(l) ? 1.2 : 0); if (x > top) { top = x; lang = l; } }); }
    blank(); const start = [SOT, LANG0 + LANGS.indexOf(lang), WRITE, PLAIN], head = await step(start), out: number[] = []; let v = head, sum = 0, quiet = 0;
    for (let i = 0; i < 220; i++) {
      let best = END, top = -Infinity, all = 0, max = -Infinity; for (let k = 0; k <= END; k++) if (v[k] > max) max = v[k];
      for (let k = 0; k <= END; k++) { all += Math.exp(v[k] - max); if (v[k] > top && !never.has(k) && !(i === 0 && (k === 220 || k === END))) { top = v[k]; best = k; } }
      if (i === 0) quiet = v[SILENT] - max; sum += top - max - Math.log(all); if (best === END || o.stop?.()) break;
      out.push(best); const cut = stuck(out); if (cut) { out.length -= cut; break; } if (i % 6 === 5) o.part?.((text + " " + read(out, m.words)).trim(), (n + i / 220) / list.length); v = await step([best]);
    }
    // Nothing but noise: the model says so itself, or isn't sure of a single word.
    const line = read(out, m.words).trim(); if (PHANTOM.test(line) || sum / (out.length + 1) < -1.35 || (quiet > 2 && sum / (out.length + 1) < -0.8)) continue; text = (text + " " + line).trim(); o.part?.(text, (n + 1) / list.length);
  }
  return { text: text.replace(/\s+/g, " ").trim(), lang };
}
