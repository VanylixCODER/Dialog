// Heavy pictures: the sender's device makes a smaller copy, chats show that one, and the original (up to 300 MB) is
// only fetched when somebody asks for it. The server keeps the copy next to the original (v2.js, "preview").
import type { Msg } from "./types";

export const HEAVY = 8 * 1048576;
const SIDE = 2048;
export async function smaller(f: Blob): Promise<Blob | null> {
  if (f.type === "image/gif") return null;
  try {
    const b = await createImageBitmap(f, { imageOrientation: "from-image" }), k = Math.min(1, SIDE / Math.max(b.width, b.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
    const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = "high"; g.drawImage(b, 0, 0, c.width, c.height); b.close();
    return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.86));
  } catch { return null; }   // more than this device can unpack
}
export const heavy = (m: Msg) => m.type === "image" && (m.mediaSize || 0) > HEAVY && /^\/uploads\/[a-f0-9]{64}\./.test(m.media || "");
export const smallOf = (m: Msg) => m.media!.replace(/\.\w+$/, ".thumb");
