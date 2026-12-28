// A link to a GIF, picture, film or sound (or any file somebody put on Discord) → the file itself, for POST /api/v2/fetch-media.
// What it is gets decided by its first bytes, never by its name or by what the other server claims, and web pages never pass.
import crypto from "crypto";
import { createWriteStream } from "fs";
import { MAX_PIXELS, pictureInfo, pictureKind } from "./pictures.js";

export const MAX_PULL = 25 * 1024 * 1024;
const DISCORD = /^(cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net)$/;
const PAGES = /^((www\.)?tenor\.com\/([a-z]{2}(-[a-zA-Z]+)?\/)?view\/|(www\.)?giphy\.com\/(gifs|clips|stickers)\/)/;
const DIRECT = /\.(gif|png|jpe?g|webp|avif|bmp|mp4|webm|mov|mp3|ogg|wav|m4a|opus)$/i;
// Is this a link worth fetching? → URL or null. beta/src/lib/links.ts has the same rule for what it offers.
export function mediaLink(s) {
  let u; try { u = new URL(s.trim()); } catch { return null; }
  if (s.length > 2000 || !/^https?:$/.test(u.protocol) || u.username || u.password || (u.port && !["80", "443"].includes(u.port))) return null;
  return DIRECT.test(u.pathname) || (DISCORD.test(u.hostname) && /^\/(ephemeral-)?attachments\/|^\/external\//.test(u.pathname)) || PAGES.test(u.hostname + u.pathname) || /^(media\d*|c)\.tenor\.com$|^(media\d*|i)\.giphy\.com$/.test(u.hostname) ? u : null;
}
// The kind by the first bytes: pictures as in pictures.js, then films and sound.
function kindOf(b) {
  const p = pictureKind(b); if (p) return p; const a = (x, y) => b.toString("latin1", x, y);
  if (a(4, 8) === "ftyp") return /^M4A/.test(a(8, 12)) ? "audio/mp4" : /^qt/.test(a(8, 12)) ? "video/quicktime" : "video/mp4";
  if (b.readUInt32BE(0) === 0x1a45dfa3) return "video/webm"; if (a(0, 4) === "OggS") return "audio/ogg";
  if (a(0, 4) === "RIFF" && a(8, 12) === "WAVE") return "audio/wav"; if (a(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return "audio/mpeg"; return "";
}
const fail = (code) => Object.assign(new Error(code), { code }), UA = { "User-Agent": "Mozilla/5.0 (compatible; DialogBot/1.0)" };
// Reads at most `max` bytes: a server can say one length and send another, or never stop.
async function* pieces(r, max) { let n = 0; for await (const b of r.body) { n += b.length; if (n > max) throw fail("big"); yield Buffer.from(b); } }

export async function pullMedia(url, tmp, { safeFetch, mimeExt, from = "" }) {
  const signal = AbortSignal.timeout(25e3), r = await safeFetch(url.href, { signal, headers: UA }); if (!r?.ok || !r.body) throw fail("gone");
  const drop = () => r.body.cancel().catch(() => {}), html = /text\/html|xhtml/.test(r.headers.get("content-type") || "");
  if (html) {
    // Only Tenor's and Giphy's own pages lead on to a picture, and only once.
    if (from || !PAGES.test(url.hostname + url.pathname)) { await drop(); throw fail("page"); }
    let s = ""; try { for await (const b of pieces(r, 2e6)) s += b.toString("latin1"); } catch (e) { if (e.code !== "big") throw e; }
    const m = [...s.matchAll(/https:\/\/(?:media\d*|c|i)\.(?:tenor|giphy)\.com\/[^\s"'<>\\?&]+\.gif/g)].map((x) => x[0]), og = /<meta[^>]+og:image["'][^>]+content=["']([^"']+)/i.exec(s)?.[1]?.replace(/&amp;/g, "&");
    const next = og && /\.gif(\?|$)/.test(og) && mediaLink(og) ? og : m[0]; if (!next) throw fail("page"); const to = mediaLink(next); if (!to) throw fail("page"); return pullMedia(to, tmp, { safeFetch, mimeExt, from: url.pathname });
  }
  if (Number(r.headers.get("content-length")) > MAX_PULL) { await drop(); throw fail("big"); }
  const out = createWriteStream(tmp, { flags: "wx" }), hash = crypto.createHash("sha256"), ended = new Promise((ok, no) => { out.on("finish", ok); out.on("error", no); }); ended.catch(() => {});
  let size = 0, mime = null;
  try {
    let head = Buffer.alloc(0);
    for await (const b of pieces(r, MAX_PULL)) {
      size += b.length; hash.update(b);
      if (mime === null) { head = Buffer.concat([head, b]); if (head.length >= 32) { mime = kindOf(head); if (!mime && !DISCORD.test(url.hostname)) throw fail("not_media"); if (/^\s*(<!doctype html|<html|<svg|<\?xml)/i.test(head.toString("latin1", 0, 64)) && !DISCORD.test(url.hostname)) throw fail("not_media"); } }
      if (!out.write(b)) await new Promise((ok, no) => { out.once("drain", ok); out.once("error", no); });
    }
    if (mime === null) throw fail("not_media");
  } catch (e) { out.destroy(); throw e; }
  out.end(); await ended;
  let ext = mimeExt[mime] || "bin", type = ext === "bin" ? "file" : mime.split("/")[0];
  if (type === "image") { const p = await pictureInfo(tmp); if (!p.w || p.w * p.h > MAX_PIXELS) { type = "file"; ext = "bin"; } }
  let name = url.pathname.split("/").pop(); try { name = decodeURIComponent(name); } catch { /* as it is */ }
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\\/<>:"|?*\u202a-\u202e\u2066-\u2069]/g, "_").slice(-120) || "file"; if (ext !== "bin" && !name.includes(".")) name += "." + ext;
  return { hash: hash.digest("hex"), size, ext, type: mime === "image/gif" && type === "image" ? "gif" : type, name };
}
