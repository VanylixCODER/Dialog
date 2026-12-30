// The files that turn voice messages into text (beta/src/speech/): the small Whisper models and the engine that runs them.
// The recognising itself happens on the person's device and nothing said is ever sent here. These files are only fetched once
// from where they are published, checked against the sums below, kept next to the uploads and handed out from here, so that a
// device never has to talk to anybody but Dialog.
import { createHash } from "crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "fs";
import { rename, rm } from "fs/promises";
import { join } from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { constants, createBrotliCompress } from "zlib";

const HF = (m, rev, f) => `https://huggingface.co/onnx-community/whisper-${m}/resolve/${rev}/${f}`, TINY = "ff4177021cc41f7db950912b73ea4fdf7d01d8e7", BASE = "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c";
// name → [address, size, sha256]. The name changes with the content: devices keep a file for good.
export const FILES = {
  "engine-1.31.1.wasm": ["https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm", 14848852, "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d"],
  "words-1.json": [HF("tiny", TINY, "vocab.json"), 1036584, "50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a"],
  "tiny-1-encoder.onnx": [HF("tiny", TINY, "onnx/encoder_model_quantized.onnx"), 10124990, "2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19"],
  "tiny-1-decoder.onnx": [HF("tiny", TINY, "onnx/decoder_model_merged_quantized.onnx"), 30719241, "25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3"],
  "base-1-encoder.onnx": [HF("base", BASE, "onnx/encoder_model_quantized.onnx"), 23201314, "5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46"],
  "base-1-decoder.onnx": [HF("base", BASE, "onnx/decoder_model_merged_quantized.onnx"), 53693315, "fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b"],
};

export function mountSpeech(app, uploadDir) {
  const dir = join(uploadDir, "speech"), busy = new Map(), failed = new Map();
  const there = (f, size) => { try { return statSync(f).size === size; } catch { return false; } };
  async function get(name) {
    const [url, size, sum] = FILES[name], to = join(dir, name), part = to + ".part"; if (there(to, size)) return;
    mkdirSync(dir, { recursive: true }); const res = await fetch(url, { signal: AbortSignal.timeout(300000) }); if (!res.ok || !res.body) throw new Error(`${name}: ${res.status}`);
    const h = createHash("sha256"); let n = 0;
    try {
      await pipeline(Readable.fromWeb(res.body), new Transform({ transform(b, _e, ok) { n += b.length; h.update(b); ok(n > size ? new Error("too big") : null, b); } }), createWriteStream(part));
      if (n !== size || h.digest("hex") !== sum) throw new Error(name + ": not the file it should be"); await rename(part, to);
    } catch (e) { await rm(part, { force: true }); throw e; }
  }
  // The engine and the words shrink to a quarter; the models don't.
  async function small(name) { const f = join(dir, name), to = f + ".br"; if (existsSync(to)) return; await pipeline(createReadStream(f), createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 7 } }), createWriteStream(to + ".part")); await rename(to + ".part", to); }
  const ready = (name) => { let p = busy.get(name); if (!p) { p = get(name).then(() => (/\.(wasm|json)$/.test(name) ? small(name) : undefined)).finally(() => busy.delete(name)); busy.set(name, p); } return p; };
  app.get("/speech/:name", async (req, res) => {
    const name = req.params.name; if (!Object.hasOwn(FILES, name)) return res.status(404).end(); const wait = failed.get(name); if (wait > Date.now()) return res.status(503).end();
    try { await ready(name); } catch (e) { failed.set(name, Date.now() + 30000); console.error("[speech]", e.message); return res.status(503).end(); }
    const br = /\.(wasm|json)$/.test(name) && /\bbr\b/.test(req.headers["accept-encoding"] || "");
    res.set({ "Cache-Control": "public, max-age=31536000, immutable", "Content-Type": name.endsWith(".wasm") ? "application/wasm" : name.endsWith(".json") ? "application/json" : "application/octet-stream", "X-Content-Type-Options": "nosniff", Vary: "Accept-Encoding", ...(br && { "Content-Encoding": "br" }) });
    res.sendFile(join(dir, br ? name + ".br" : name), { cacheControl: false, acceptRanges: !br, dotfiles: "allow" });
  });
}
