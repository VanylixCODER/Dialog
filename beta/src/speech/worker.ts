// Runs whisper.ts away from the screen. Gets the files as bytes from lib/speech.ts and is thrown away when idle: a loaded
// model takes a few hundred MB of memory.
import * as ort from "onnxruntime-web/wasm";
import { hear, type Model } from "./whisper";

let model: Promise<Model> | null = null; const stopped = new Set<number>();
type In = { t: "load"; engine: ArrayBuffer; words: ArrayBuffer; enc: ArrayBuffer; dec: ArrayBuffer; layers: number; heads: number } | { t: "hear"; id: number; sound: Float32Array; lang: string; likely: string[] } | { t: "stop"; id: number };
onmessage = async (e: MessageEvent<In>) => {
  const m = e.data; if (m.t === "stop") return void stopped.add(m.id);
  if (m.t === "load") {
    ort.env.wasm.numThreads = 1; ort.env.wasm.wasmBinary = m.engine; ort.env.logLevel = "error";
    model = (async () => { const l = JSON.parse(new TextDecoder().decode(m.words)) as Record<string, number>, words: string[] = []; for (const k in l) words[l[k]] = k; const o = { executionProviders: ["wasm"] }, enc = await ort.InferenceSession.create(new Uint8Array(m.enc), o), dec = await ort.InferenceSession.create(new Uint8Array(m.dec), o); return { ort, enc, dec, words, layers: m.layers, heads: m.heads }; })();
    return void model.then(() => postMessage({ t: "ready" }), (x) => postMessage({ t: "bad", x: String(x) }));
  }
  try { const r = await hear(await model!, m.sound, { lang: m.lang, likely: m.likely, part: (text, done) => postMessage({ t: "part", id: m.id, text, done }), stop: () => stopped.has(m.id) }); postMessage({ t: "done", id: m.id, ...r }); }
  catch (x) { postMessage({ t: "fail", id: m.id, x: String(x) }); }
};
