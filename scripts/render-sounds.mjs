// Renders the short sounds in public/src/sounds from Bencho's recipes (beta/src/bencho/sounds.ts, MIT).
// The ringtone and the ringback tone are ours and are not touched. Needs ffmpeg and Playwright's Chromium:
//   node scripts/render-sounds.mjs        CHROME=/usr/bin/chromium to use another browser
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

// slot: [layers of [sound, pitch, start in ms], loudest sample in dB]
const SLOTS = {
  message: [[["plop", 1, 0], ["wisp", 1.5, 34]], -7], mention: [[["beacon", 1, 0]], -6],
  call_start: [[["landed", 1, 0]], -6], call_end: [[["glide", 1.9, 0], ["hush", 1.3, 130]], -7],
  user_join: [[["paid", 0.9, 0]], -8], user_leave: [[["paid", 0.75, 0, true]], -9],
  mic_on: [[["wisp", 1.25, 0], ["glint", 0.8, 24]], -10], mic_off: [[["wisp", 0.72, 0], ["bump", 1.7, 12]], -10],
  deafen_on: [[["wander", 1.3, 0], ["bump", 1.9, 90]], -9], deafen_off: [[["bump", 1.9, 0], ["wander", 1.9, 70]], -9],
  camera_on: [[["clack", 1.5, 0], ["wisp", 1.7, 120]], -9], camera_off: [[["clack", 1.1, 0]], -9],
  screen_start: [[["landed", 0.75, 0], ["toss", 1.6, 0]], -7], screen_stop: [[["paid", 0.6, 0, true], ["toss", 1, 0]], -8],
};
const root = new URL("..", import.meta.url).pathname, js = stripTypeScriptTypes(readFileSync(root + "beta/src/bencho/sounds.ts", "utf8")).replace(/^export /gm, "");
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), page = await browser.newPage(), tmp = mkdtempSync(join(tmpdir(), "snd-"));
for (const [slot, [layers, peak]] of Object.entries(SLOTS)) {
  const pcm = await page.evaluate(async ([js, layers, peak]) => {
    const { SOUNDS, schedule } = new Function(js + "; return { SOUNDS, schedule };")();
    const parts = layers.map(([n, p, at, down]) => ({ p, at, notes: down ? [...SOUNDS[n]].slice(0, 2).map((x, i, l) => ({ ...x, hz: l[1 - i].hz })) : SOUNDS[n] }));   // "down": the same two notes, high one first
    const end = Math.max(...parts.flatMap((x) => x.notes.map((n) => x.at + (n.at || 0) + n.ms))) / 1000 + 0.06, c = new OfflineAudioContext(1, Math.ceil(end * 48000), 48000);
    for (const x of parts) schedule(c, x.notes, x.at / 1000 + 0.002, 1, x.p);
    const d = (await c.startRendering()).getChannelData(0), k = 10 ** (peak / 20) / d.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-6);
    return Array.from(d, (v) => Math.round(v * k * 32767));
  }, [js, layers, peak]);
  writeFileSync(join(tmp, "a.raw"), Buffer.from(Int16Array.from(pcm).buffer));
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "s16le", "-ar", "48000", "-ac", "1", "-i", join(tmp, "a.raw"), "-b:a", "128k", root + `public/src/sounds/${slot}.mp3`]);
  console.log(slot.padEnd(13), (pcm.length / 48000).toFixed(2) + " s");
}
rmSync(tmp, { recursive: true }); await browser.close();
