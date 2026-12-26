// A picked picture → a small data URL for avatars and covers (centre-cropped to `w`×`h`).
export async function cropped(f: File, w: number, h = w): Promise<string> {
  const b = await createImageBitmap(f), k = Math.max(w / b.width, h / b.height), c = document.createElement("canvas"); c.width = w; c.height = h;
  c.getContext("2d")!.drawImage(b, (w - b.width * k) / 2, (h - b.height * k) / 2, b.width * k, b.height * k); b.close();
  const x = c.toDataURL("image/webp", 0.88); return x.startsWith("data:image/webp") ? x : c.toDataURL("image/jpeg", 0.88);
}
export function pickImage(): Promise<File | null> {
  return new Promise((ok) => { const i = document.createElement("input"); i.type = "file"; i.accept = "image/*"; i.onchange = () => ok(i.files?.[0] || null); i.oncancel = () => ok(null); i.click(); });
}
