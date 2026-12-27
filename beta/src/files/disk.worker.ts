// Writes downloads to the browser's own disk space. A worker, because only there a file can be written piece by
// piece in any order and picked up again after a restart.
type Handle = { read(b: Uint8Array, o: { at: number }): number; write(b: Uint8Array, o: { at: number }): number; truncate(n: number): void; flush(): void; close(): void; getSize(): number };
const files = new Map<string, Handle>();
const root = () => navigator.storage.getDirectory();
const act: Record<string, (a: any) => Promise<any>> = {
  async open({ id, size }) { if (files.has(id)) return true; const f = await (await root()).getFileHandle(id, { create: true }), h: Handle = await (f as any).createSyncAccessHandle(), had = h.getSize() === size; if (!had) h.truncate(size); files.set(id, h); return had; },
  async write({ id, at, buf }) { const h = files.get(id)!, b = new Uint8Array(buf); if (h.write(b, { at }) !== b.length) throw new Error("full"); h.flush(); },
  async read({ id, at, len }) { const b = new Uint8Array(len); files.get(id)!.read(b, { at }); return b.buffer; },
  async close({ id }) { files.get(id)?.close(); files.delete(id); },
  async remove({ id }) { files.get(id)?.close(); files.delete(id); await (await root()).removeEntry(id).catch(() => {}); },
};
self.onmessage = async (e: MessageEvent) => {
  const { n, op, ...a } = e.data; try { const r = await act[op](a); (self as any).postMessage({ n, r }, r instanceof ArrayBuffer ? [r] : []); } catch (x) { (self as any).postMessage({ n, error: String((x as Error)?.name || x) + ": " + String((x as Error)?.message || "") }); }
};
export {};
