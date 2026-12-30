"use strict";
// What plugins (beta/src/plugins/) can do only on a computer. The page has already checked that a plugin may use the port;
// here it is made sure that nothing but this very computer is ever reached, and that no website can speak to a plugin.
//   request: ask a program on this computer, e.g. the live data a game offers on 127.0.0.1.
//   listen:  wait on a port for what a game sends by itself (Counter-Strike's game state).
//   the layer over a game: a window as big as the screen that is see-through and takes no clicks (main.js opens it).
const http = require("http"), https = require("https");
const { screen } = require("electron");
const MAX = 2 * 1048576, okPort = (p) => Number.isInteger(p) && p >= 1024 && p <= 65535;
let ctx = null; const open = new Map();                 // port → { server, keys }

function request(o) {
  return new Promise((ok, no) => {
    const port = Number(o?.port), body = typeof o.body === "string" ? o.body.slice(0, 1e6) : "", post = o.method === "POST"; if (!okPort(port)) return no(new Error("no such port"));
    const headers = {}; for (const [k, v] of Object.entries(o.headers || {}).slice(0, 20)) if (/^[\w-]{1,60}$/.test(k) && !/^(host|connection|content-length|transfer-encoding|upgrade)$/i.test(k) && /^[\x20-\x7e]{0,2000}$/.test(String(v))) headers[k] = String(v);
    if (post) { headers["Content-Length"] = Buffer.byteLength(body); if (!Object.keys(headers).some((k) => /^content-type$/i.test(k))) headers["Content-Type"] = "application/json"; }
    const path = "/" + String(o.path || "").replace(/^\/+/, "").replace(/[^\x21-\x7e]/g, encodeURIComponent);
    // Games sign their local page themselves, so its certificate can't be checked; it never leaves this computer.
    const r = (o.https ? https : http).request({ host: "127.0.0.1", port, path, method: post ? "POST" : "GET", headers, timeout: 4000, ...(o.https && { rejectUnauthorized: false }) }, (res) => {
      const l = []; let n = 0; res.on("data", (d) => { n += d.length; if (n > MAX) { r.destroy(new Error("the answer is too big (2 MB)")); return; } l.push(d); });
      res.on("end", () => ok({ status: res.statusCode, type: String(res.headers["content-type"] || ""), body: Buffer.concat(l).toString("utf8") })); res.on("error", no);
    });
    r.setTimeout(4000, () => r.destroy(new Error("no answer"))); r.on("error", (e) => no(new Error(e.code === "ECONNREFUSED" ? "nothing answers on that port" : e.message))); r.end(post ? body : undefined);
  });
}
function listen(port, key) {
  port = Number(port); if (!okPort(port)) return false; const had = open.get(port); if (had) { had.keys.add(key); return true; } if (open.size >= 12) return false;
  return new Promise((ok) => {
    const server = http.createServer((req, res) => {
      const end = (c) => { res.writeHead(c, { Connection: "close" }); res.end(); };
      // A website open in a browser could send here too; it always says where it comes from.
      if (req.method !== "POST" || req.headers.origin || req.headers["sec-fetch-site"] || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || "")) return end(403);
      const l = []; let n = 0; req.on("data", (d) => { n += d.length; if (n > 1048576) { end(413); req.destroy(); } else l.push(d); });
      req.on("end", () => { if (n > 1048576) return; end(200); const s = Buffer.concat(l).toString("utf8"); let x = s; try { x = JSON.parse(s); } catch {} ctx.toPage("plugin-local", port, { path: req.url, body: x }); });
    });
    server.on("error", () => { open.delete(port); ok(false); }); server.listen(port, "127.0.0.1", () => { open.set(port, { server, keys: new Set([key]) }); ok(true); });
  });
}
function unlisten(port, key) { const o = open.get(Number(port)); if (!o) return; o.keys.delete(key); if (!o.keys.size) { o.server.close(); o.server.closeAllConnections?.(); open.delete(Number(port)); } }
const closeAll = () => { for (const [p, o] of open) { o.server.close(); o.server.closeAllConnections?.(); open.delete(p); } };

const overlayOptions = () => { const b = screen.getPrimaryDisplay().bounds; return { ...b, show: false, frame: false, transparent: true, backgroundColor: "#00000000", hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, title: "Dialog" }; };
function watchOverlay(w) {
  w.setMenu(null); w.setIgnoreMouseEvents(true); w.setAlwaysOnTop(true, "screen-saver"); w.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
  const fit = () => { if (!w.isDestroyed()) w.setBounds(screen.getPrimaryDisplay().bounds); }; fit(); w.showInactive();
  screen.on("display-metrics-changed", fit); w.on("closed", () => screen.removeListener("display-metrics-changed", fit));
}
function setup(c, ipcMain) {
  ctx = c; ipcMain.handle("plugins", (e, what, a, b) => { if (!c.mine(e)) return null; if (what === "request") return request(a || {}); if (what === "listen") return listen(a, String(b)); if (what === "unlisten") return unlisten(a, String(b)); return null; });
}
module.exports = { setup, closeAll, overlayOptions, watchOverlay };
