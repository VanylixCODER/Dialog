// Films: how long, what it looks like at a moment, and writing the cut one. Everything happens on this device with the browser's own
// decoder and encoder (WebCodecs, through mediabunny); nothing is uploaded before it is sent.
import { ALL_FORMATS, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, canEncodeAudio, canEncodeVideo, CanvasSink, CanvasSource, EncodedAudioPacketSource, EncodedPacketSink, Input, Mp4OutputFormat, Output, VideoSampleSink, WebMOutputFormat, type AudioCodec } from "mediabunny";
import { cropPx, draw, type Edit } from "./draw";

export type Film = { file: File; dur: number; w: number; h: number; sound: boolean; input: Input };
export class NoFilm extends Error { constructor(public why: "read" | "browser") { super(why); } }
const LONG = 1920;   // the longer side of what is written: Full HD
const even = (v: number) => Math.max(16, Math.round(v / 2) * 2);

export async function openFilm(file: File): Promise<Film> {
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") throw new NoFilm("browser");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const v = await input.getPrimaryVideoTrack(); if (!v || !(await v.canDecode())) throw new NoFilm("read");
    const a = await input.getPrimaryAudioTrack(), first = await v.getFirstTimestamp(), dur = await v.computeDuration(), w = await v.getDisplayWidth(), h = await v.getDisplayHeight();
    if (!(dur > 0) || !w || !h) throw new NoFilm("read");
    return { file, dur: Math.max(dur, first), w, h, sound: !!a, input };
  } catch (e) { input.dispose(); throw e instanceof NoFilm ? e : new NoFilm("read"); }
}
// Small pictures for the strip, one after the other as they are ready.
export async function strip(f: Film, n: number, h: number, put: (i: number, c: HTMLCanvasElement | OffscreenCanvas) => boolean) {
  const v = (await f.input.getPrimaryVideoTrack())!, first = await v.getFirstTimestamp(), sink = new CanvasSink(v, { height: h }); let i = 0;
  for await (const x of sink.canvasesAtTimestamps(Array.from({ length: n }, (_, k) => Math.max(first, ((k + 0.5) / n) * f.dur)))) { if (x && !put(i, x.canvas)) return; i++; }
}

export async function writeFilm(f: Film, e: Edit, cut: { a: number; b: number }, mute: boolean, tell: (p: number) => void, stop: AbortSignal): Promise<File> {
  const v = (await f.input.getPrimaryVideoTrack())!, a = mute ? null : await f.input.getPrimaryAudioTrack();
  // Layers live in the film's own pixels; the frames themselves are read no bigger than they are written.
  const r = cropPx(e, f.w, f.h), k = Math.min(1, LONG / Math.max(r.w, r.h)), w = even(r.w * k), h = even(r.h * k), stats = await v.computePacketStats(120), fps = Math.min(60, Math.max(10, stats.averagePacketRate || 30));
  // As good as the original, but never far above what this size needs.
  const bitrate = Math.round(Math.min(w * h * fps * 0.14, Math.max(w * h * fps * 0.05, (stats.averageBitrate || Infinity) * 1.3)));
  const page = document.createElement("canvas"); page.width = w; page.height = h; const g = page.getContext("2d", { alpha: false })!;
  const frame = document.createElement("canvas"); frame.width = Math.max(1, Math.round(f.w * k)); frame.height = Math.max(1, Math.round(f.h * k)); const fg = frame.getContext("2d", { alpha: false })!;
  const mp4 = await canEncodeVideo("avc", { width: w, height: h, bitrate }), codec = mp4 ? "avc" : (await canEncodeVideo("vp9", { width: w, height: h, bitrate })) ? "vp9" : (await canEncodeVideo("vp8", { width: w, height: h, bitrate })) ? "vp8" : null; if (!codec) throw new NoFilm("browser");
  const target = new BufferTarget(), out = new Output({ target, format: mp4 ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new WebMOutputFormat() });
  const pictures = new CanvasSource(page, { codec, bitrate, keyFrameInterval: 2 }); out.addVideoTrack(pictures);

  // Sound: copied as it is where the new file can hold it, so it loses nothing; otherwise written anew.
  let sound: (() => Promise<void>) | null = null;
  if (a) {
    const from = await a.getCodec(), fits: AudioCodec[] = mp4 ? ["aac", "mp3"] : ["opus", "vorbis"], conf = await a.getDecoderConfig(), info = { numberOfChannels: await a.getNumberOfChannels(), sampleRate: await a.getSampleRate() };
    const to = mp4 && (await canEncodeAudio("aac", { ...info, bitrate: 128000 })) ? "aac" as const : (await canEncodeAudio("opus", { ...info, bitrate: 128000 })) ? "opus" as const : null;
    if (from && conf && (fits.includes(from) || (!to && from === "opus"))) {
      const s = new EncodedAudioPacketSource(from), sink = new EncodedPacketSink(a); out.addAudioTrack(s);
      sound = async () => { let first = true; for (let p = (await sink.getPacket(cut.a)) || (await sink.getFirstPacket()); p && p.timestamp < cut.b; p = await sink.getNextPacket(p)) { if (stop.aborted) return; if (p.timestamp < cut.a - 0.001) continue; await s.add(p.clone({ timestamp: p.timestamp - cut.a }), first ? { decoderConfig: conf } : undefined); first = false; } s.close(); };
    } else if (to && (await a.canDecode())) {
      const s = new AudioSampleSource({ codec: to, bitrate: 128000 }), sink = new AudioSampleSink(a); out.addAudioTrack(s);
      sound = async () => { for await (const x of sink.samples(cut.a, cut.b)) { if (stop.aborted) { x.close(); return; } if (x.timestamp >= cut.a - 0.001) { x.setTimestamp(Math.max(0, x.timestamp - cut.a)); await s.add(x); } x.close(); } s.close(); };
    } else throw new NoFilm("read");   // better no film than one that has silently lost its sound
  }
  await out.start();
  try {
    const seen = async () => {
      let last = -1;
      for await (const x of new VideoSampleSink(v).samples(cut.a, cut.b)) {
        const t = Math.max(0, x.timestamp - cut.a), d = Math.min(x.duration || 1 / fps, cut.b - cut.a - t); if (stop.aborted) { x.close(); return; } if (t <= last || d <= 0) { x.close(); continue; }
        x.draw(fg, 0, 0, frame.width, frame.height); x.close(); draw(g, frame, f.w, f.h, e, r, Math.max(w / r.w, h / r.h)); await pictures.add(t, d); last = t; tell(Math.min(1, (t + d) / (cut.b - cut.a)));
      }
      pictures.close(); if (last < 0) throw new NoFilm("read");
    };
    await Promise.all([seen(), sound?.()]);
    if (stop.aborted) { await out.cancel(); throw new DOMException("stopped", "AbortError"); }
    await out.finalize();
  } catch (x) { if (out.state !== "finalized" && out.state !== "canceled") await out.cancel().catch(() => {}); throw x; }
  const type = mp4 ? "video/mp4" : "video/webm";
  return new File([target.buffer!], f.file.name.replace(/\.[^.]+$/, "") + (mp4 ? ".mp4" : ".webm"), { type });
}
