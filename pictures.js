// Is this really a picture, and how big is it once unpacked? Pictures may be larger than other uploads
// (MAX_IMAGE_BYTES), so whatever claims to be one is looked at first: a film renamed to .png, or a tiny file that
// unfolds into gigabytes and freezes the phone it is opened on, must not pass as a picture.
import { open } from "fs/promises";

export const MAX_IMAGE_BYTES = 300 * 1024 * 1024, MAX_PIXELS = 300e6;
const ascii = (b, a, z) => b.toString("latin1", a, z);

// The kind by its first bytes; needs 16 of them.
export function pictureKind(b) {
  if (b.length < 16) return "";
  if (b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (/^GIF8[79]a/.test(ascii(b, 0, 6))) return "image/gif";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "image/webp";
  if (ascii(b, 4, 8) === "ftyp" && /avi[fs]|mif1|msf1/.test(ascii(b, 8, 32))) return "image/avif";
  if (ascii(b, 0, 2) === "BM") return "image/bmp";
  return "";
}

// { kind, w, h, moves } of a file on the disk; w and h are 0 if they can't be found.
export async function pictureInfo(path) {
  const f = await open(path, "r");
  try {
    const at = async (pos, len) => { const b = Buffer.alloc(len), { bytesRead } = await f.read(b, 0, len, pos); return b.subarray(0, bytesRead); };
    const b = await at(0, 65536), kind = pictureKind(b), r = { kind, w: 0, h: 0, moves: kind === "image/gif" };
    if (kind === "image/png" && b.length > 24) { r.w = b.readUInt32BE(16); r.h = b.readUInt32BE(20); r.moves = b.includes("acTL"); }
    else if (kind === "image/gif") { r.w = b.readUInt16LE(6); r.h = b.readUInt16LE(8); }
    else if (kind === "image/bmp" && b.length > 26) { r.w = Math.abs(b.readInt32LE(18)); r.h = Math.abs(b.readInt32LE(22)); }
    else if (kind === "image/webp" && b.length > 30) {
      const c = ascii(b, 12, 16);
      if (c === "VP8X") { r.w = b.readUIntLE(24, 3) + 1; r.h = b.readUIntLE(27, 3) + 1; r.moves = !!(b[20] & 2); }
      else if (c === "VP8L") { const v = b.readUInt32LE(21); r.w = (v & 0x3fff) + 1; r.h = ((v >>> 14) & 0x3fff) + 1; }
      else if (c === "VP8 ") { r.w = b.readUInt16LE(26) & 0x3fff; r.h = b.readUInt16LE(28) & 0x3fff; }
    } else if (kind === "image/avif") {
      for (let i = b.indexOf("ispe"); i > 0 && i + 16 <= b.length; i = b.indexOf("ispe", i + 4)) { const w = b.readUInt32BE(i + 8), h = b.readUInt32BE(i + 12); if (w * h > r.w * r.h) { r.w = w; r.h = h; } }
      r.moves = ascii(b, 8, 12) === "avis";
    } else if (kind === "image/jpeg") {
      // From one marker to the next: photos can carry megabytes of other data before the size.
      for (let pos = 2, n = 0; n < 2000; n++) {
        const s = await at(pos, 9); if (s.length < 9 || s[0] !== 0xff) break;
        if (s[1] === 0xff) { pos++; continue; }
        if (s[1] >= 0xc0 && s[1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(s[1])) { r.h = s.readUInt16BE(5); r.w = s.readUInt16BE(7); break; }
        if (s[1] === 0xda || s[1] === 0xd9) break; pos += 2 + s.readUInt16BE(2);
      }
    }
    return r;
  } finally { await f.close(); }
}

// Unfolds into more than any screen or camera needs.
export const tooManyPixels = (p) => p.w * p.h > MAX_PIXELS;
// Good enough to be let over the usual limit: a known kind, a known size, and no more bytes than so many pixels can
// take (8 each, with room for the photo's own notes). Moving pictures have many frames, so only the cap holds them.
export const bigIsFine = (p, bytes, mime) => p.kind === mime && p.w > 0 && p.h > 0 && !tooManyPixels(p) && (p.moves || bytes <= p.w * p.h * 8 + 20 * 1024 * 1024);
