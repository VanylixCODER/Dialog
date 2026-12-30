// The plugin workshop. A plugin's code never runs here: the server keeps what people send in, shows it to an admin, and hands
// out what the admin let through. What may be in one: plugin-rules.js. How one runs on a device: beta/src/plugins/.
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import {
  addPluginVersion, adminPlugins, countInstall, decidePlugin, deletePlugin, getPlugin, listPlugins, newPlugin, pluginCount, pluginFiles, pluginsOf, pluginStates, pluginVersion, removePlugin, versionsOf,
} from "./db.js";
import { checkPlugin, cleanHosts, LIMITS, mobileOk, oddities, TAGS } from "./plugin-rules.js";

const MAX_OWN = 20, HOST_PAGE = join(dirname(fileURLToPath(import.meta.url)), "plugin-host.html");

// The page every plugin runs in: no origin of its own (sandbox), so no cookies, no storage and no way to ask this server
// anything as the person; it may only talk to the addresses the plugin was let through with. It is kept outside public/,
// where it would be served without these headers.
export function mountPluginHost(app) {
  app.get("/plugin-host", (req, res) => {
    const hosts = cleanHosts(String(req.query.net || "").split(","));
    res.removeHeader("X-Frame-Options");
    res.set({ "Content-Security-Policy": `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:${hosts.map((h) => " https://" + h).join("")}; media-src data: blob:; font-src data:; connect-src ${hosts.length ? hosts.map((h) => `https://${h} wss://${h}`).join(" ") : "'none'"}; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`,
      "Cache-Control": req.query.v ? "public, max-age=2592000, immutable" : "no-cache", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Permissions-Policy": "camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=()" });
    res.sendFile(HOST_PAGE, { cacheControl: false });
  });
}

export function mountPlugins(route, admin, d, uploads) {
  const id = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }, no = (res, code, error) => res.status(code).json({ error });
  // What everybody may see of a published one.
  const card = ({ vid, status, note, news, removed, live, decidedAt, at, ...x }) => ({ ...x, at: decidedAt || at });
  const news = (vid) => d.tellAdmins("admin-news", { what: "plugin", id: vid });

  route("get", "/api/v2/plugins", async (req, res) => {
    const q = req.query, offset = Math.max(0, Math.min(5000, Number(q.offset) || 0)), l = await listPlugins({ q: String(q.q || "").trim().slice(0, 60), tag: TAGS.includes(q.tag) ? q.tag : "", sort: String(q.sort || ""), mobile: q.mobile === "1", offset });
    res.json({ items: l.slice(0, 24).map((x) => ({ ...card(x), about: x.about.slice(0, 180) })), more: l.length > 24 });
  });
  route("get", "/api/v2/plugins/mine", async (req, res, me) => {
    const by = new Map(); for (const x of await pluginsOf(me.login)) by.set(x.id, [...(by.get(x.id) || []), x]);
    res.json({ items: [...by.values()], max: MAX_OWN });
  });
  // Which of the installed ones have an update, and which were taken down.
  route("post", "/api/v2/plugins/state", async (req, res) => {
    const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(id).filter(Boolean))].slice(0, 100), l = await pluginStates(ids);
    res.json({ items: ids.map((i) => l.find((x) => x.id === i && x.v) || { id: i, v: 0, removed: true }) });
  });
  route("get", "/api/v2/plugins/:id(\\d+)", async (req, res, me) => {
    const p = await getPlugin(id(req.params.id)), mine = p && (p.owner === me.login || d.isAdmin(me.login)), l = p && (p.live || mine) ? await versionsOf(p.id) : [], x = l.find((v) => v.vid === p.live && (!p.removed || mine));
    if (!x) return no(res, 404, "not_found"); res.json({ plugin: { ...card(x), news: x.news, removed: x.removed, mine: p.owner === me.login } });
  });
  const counted = new Map(); setInterval(() => counted.clear(), 864e5).unref();   // one person counts once a day per plugin
  route("get", "/api/v2/plugins/:id(\\d+)/files", async (req, res, me) => {
    const p = await getPlugin(id(req.params.id)); if (!p?.live || p.removed) return no(res, 404, "not_found");
    const x = await pluginVersion(p.live), files = await pluginFiles(p.live); if (!x || !files) return no(res, 404, "not_found");
    const k = me.login + ":" + p.id; if (!req.query.update && p.owner !== me.login && !counted.has(k)) { counted.set(k, 1); await countInstall(p.id); }
    res.json({ plugin: card(x), files });
  });
  // The maker's own copy of the newest version, to go on working on it.
  route("get", "/api/v2/plugins/:id(\\d+)/source", async (req, res, me) => {
    const p = await getPlugin(id(req.params.id)); if (!p || p.owner !== me.login) return no(res, 404, "not_found");
    const x = (await versionsOf(p.id))[0]; res.json({ plugin: x, files: x && (await pluginFiles(x.vid)) });
  });

  // Sending one in, or a new version of one. It waits for an admin; the published version stays up meanwhile.
  route("post", "/api/v2/plugins", async (req, res, me) => {
    const b = req.body || {}, r = checkPlugin(b); if (r.error) return no(res, 400, r.error);
    const was = b.id ? await getPlugin(id(b.id)) : null; if (b.id && was?.owner !== me.login) return no(res, 404, "not_found"); if (was?.removed) return no(res, 403, "pl_removed");
    // Pictures: just uploaded (by their id), or already part of this plugin.
    const old = was ? new Set((await versionsOf(was.id)).flatMap((v) => v.shots)) : new Set(), shots = [], ups = [];
    for (const s of (Array.isArray(b.shots) ? b.shots : []).slice(0, LIMITS.shots).map(String)) {
      if (old.has(s)) { shots.push(s); continue; } const u = uploads.get(s);
      if (!u || u.login !== me.login || u.exp < Date.now()) return no(res, 400, "upload_gone"); if (u.type !== "image" || u.size > 8 * 1048576) return no(res, 400, "bad_image"); shots.push(u.media); ups.push(u);
    }
    if (new Set(shots).size < LIMITS.shotsMin) return no(res, 400, "pl_shots");
    if (!was && (await pluginCount(me.login)) >= MAX_OWN) return no(res, 400, "pl_many"); if (d.limited("plugin:" + me.login, 15, 36e5)) return no(res, 429, "rate_limited");
    const pid = was ? was.id : await newPlugin(me.login), x = await addPluginVersion(pid, { ...r.ok, shots: [...new Set(shots)], mobile: mobileOk(r.ok.perms) });
    for (const u of ups) u.used = true; news(x.vid); res.json({ ok: true, id: pid, v: x.v });
  });
  route("delete", "/api/v2/plugins/:id(\\d+)", async (req, res, me) => {
    const p = await getPlugin(id(req.params.id)); if (!p || p.owner !== me.login) return no(res, 404, "not_found"); await deletePlugin(p.id); news(0); res.json({ ok: true });
  });

  // ---------- the admin ----------
  admin("get", "/api/v2/admin/plugins", async (req, res) => {
    const s = ["pending", "live", "declined", "removed"].includes(req.query.status) ? req.query.status : "pending"; res.json(await adminPlugins({ status: s, q: String(req.query.q || "").trim().slice(0, 60), offset: Math.max(0, Math.min(5000, Number(req.query.offset) || 0)) }));
  });
  admin("get", "/api/v2/admin/plugins/:vid(\\d+)", async (req, res) => {
    const x = await pluginVersion(id(req.params.vid)); if (!x) return no(res, 404, "not_found"); const files = (await pluginFiles(x.vid)) || { main: "", style: "", panel: "" }, was = x.live && x.live !== x.vid ? await pluginVersion(x.live) : null;
    res.json({ plugin: x, files, odd: oddities(files), before: was && { v: was.v, perms: was.perms, hosts: was.hosts, ports: was.ports, files: await pluginFiles(was.vid) } });
  });
  const tell = (x, link, title, body) => d.alertUser(x.owner, { kind: "plugin", title: x.name, body, link }, { kind: "plugin", title: "Dialog", body: `${x.name}: ${title}${body ? "\n" + body : ""}` });
  admin("post", "/api/v2/admin/plugins/:vid(\\d+)", async (req, res, me) => {
    const x = await pluginVersion(id(req.params.vid)), ok = req.body?.ok === true, note = String(req.body?.note || "").trim().slice(0, 1000); if (!x) return no(res, 404, "not_found");
    if (!ok && note.length < 3) return no(res, 400, "pl_note"); if (!(await decidePlugin(x.vid, x.id, ok, note, me.login))) return no(res, 409, "pl_decided");
    await tell(x, ok ? "/go/plugins/" + x.id : "/go/plugins/mine", ok ? "published in the workshop ✓" : "not published", note); news(x.vid); res.json({ ok: true });
  });
  // Taking a published one down stops it on every device it is installed on.
  admin("post", "/api/v2/admin/plugins/:id(\\d+)/remove", async (req, res) => {
    const p = await getPlugin(id(req.params.id)), on = req.body?.on !== false, note = String(req.body?.note || "").trim().slice(0, 1000); if (!p?.live) return no(res, 404, "not_found"); if (on && note.length < 3) return no(res, 400, "pl_note");
    await removePlugin(p.id, on, on ? note : ""); const x = await pluginVersion(p.live); if (on) await tell(x, "/go/plugins/mine", "taken down", note); d.everyone("plugin-state", { id: p.id }); news(0); res.json({ ok: true });
  });
}
