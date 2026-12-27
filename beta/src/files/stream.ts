// Playing before everything is here. A big file from somebody's device: the player reads /app/stream/<id>, the
// service worker (public/sw.js) passes the question on, swarm.ts fetches those pieces first and answers. A torrent:
// the desktop app streams it itself (desktop/src/torrents.js).
import type { Item } from "./library";
import { ext, MIME, openItem, useView } from "./open";
import { resume, stretch } from "./swarm";

export const canStream = () => !!navigator.serviceWorker?.controller;
export const streamUrl = (id: string) => "/app/stream/" + id;
navigator.serviceWorker?.addEventListener("message", (e) => {
  const d = e.data, port = e.ports[0]; if (d?.type !== "stream" || !port) return;
  // Only the tab that works on the file answers; the others keep quiet.
  void stretch(String(d.id), Number(d.at), Number(d.end)).then((r) => { if (!r) return; port.postMessage({ buf: r.buf, size: r.size, type: MIME[ext(r)] || "application/octet-stream" }, r.buf ? [r.buf] : []); }, () => port.postMessage({}));
});

// From a card or the Downloads page: starts the download if need be and shows what is there already.
export function watchItem(x: Item) {
  if (x.state === "done" || x.dir === "out") return openItem(x); if (x.state === "paused" || x.state === "error") void resume(x.id);
  useView.setState({ x, live: { url: streamUrl(x.id) } });
}
