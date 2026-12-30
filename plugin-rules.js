// What a plugin may be, for the server (plugins.js) and the app (beta/src/plugins/): the rights it can ask for, the tags,
// the limits, and how much it changes. No imports in here: both sides load this very file.

// The version of plugin-host.html: devices keep that page for a month (so plugins start without a connection), so count up when it changes.
export const HOST_V = 1;
// right → how much it changes (1 a little … 3 a lot). The app enforces every one of them (beta/src/plugins/engine.ts).
export const PERMS = { ui: 1, style: 2, page: 3, panel: 1, read: 3, show: 3, send: 3, calls: 2, me: 1, games: 1, keys: 1, notify: 1, sound: 1, overlay: 2, net: 2, local: 3 };
// Only the computer app can do these, so a plugin with one of them isn't offered on a phone.
export const DESK_ONLY = ["panel", "games", "keys", "overlay", "local"];
export const TAGS = ["looks", "chat", "calls", "games", "music", "fun", "tools", "language", "access", "work"];
export const LIMITS = { name: 40, about: 2000, aboutMin: 20, news: 500, tags: 4, shotsMin: 3, shots: 4, main: 400e3, style: 100e3, panel: 400e3, hosts: 8, ports: 4 };

export const mobileOk = (perms) => !perms.some((p) => DESK_ONLY.includes(p));
// 1 light, 2 medium, 3 heavy.
export function levelOf(perms) { const n = perms.reduce((a, p) => a + (PERMS[p] || 0), 0), top = Math.max(0, ...perms.map((p) => PERMS[p] || 0)); return n >= 8 ? 3 : n >= 4 || top === 3 ? 2 : 1; }

const HOST = /^(?=.{4,100}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,30}$/;
export const cleanHosts = (l) => [...new Set((Array.isArray(l) ? l : []).map((h) => String(h).trim().toLowerCase().replace(/^\w+:\/\//, "").replace(/\/.*$/, "")).filter((h) => HOST.test(h)))].slice(0, LIMITS.hosts);
export const cleanPorts = (l) => [...new Set((Array.isArray(l) ? l : []).map(Number).filter((p) => Number.isInteger(p) && p >= 1024 && p <= 65535))].slice(0, LIMITS.ports);

// A style sheet may colour and move things, not load anything: an address in it would tell a stranger who reads what and when.
export function styleProblem(css) {
  const s = String(css || "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => { const n = parseInt(h, 16); return n && n < 0x110000 ? String.fromCodePoint(n) : ""; }).replace(/\\/g, "").toLowerCase();
  if (/@import|@namespace/.test(s)) return "import";
  if (/\b(?:-webkit-)?image-set\s*\(|\bsrc\s*\(|\bimage\s*\(|\belement\s*\(/.test(s)) return "url";
  for (const m of s.matchAll(/url\s*\(\s*(["']?)([^)]{0,40})/g)) if (!/^(data:|#)/.test(m[2].trim())) return "url";
  return "";
}

// Which rights the code uses. For the person writing it (they needn't tick anything) and as a warning for whoever checks it.
const USES = {
  ui: /\bdialog\s*\.\s*(?:ui\s*\.\s*(?:put|window)|menu|command)\b/, style: /\bdialog\s*\.\s*style\b/, page: /\bdialog\s*\.\s*page\b/, panel: /\bdialog\s*\.\s*panel\b/, read: /\bdialog\s*\.\s*messages\s*\.\s*(?:on|list|chat)\b/,
  show: /\bdialog\s*\.\s*messages\s*\.\s*show\b/, send: /\bdialog\s*\.\s*messages\s*\.\s*(?:send|beforeSend)\b/, calls: /\bdialog\s*\.\s*calls\b/, me: /\bdialog\s*\.\s*me\b/, games: /\bdialog\s*\.\s*games\b/, keys: /\bdialog\s*\.\s*keys\b/,
  notify: /\bdialog\s*\.\s*notify\b/, sound: /\bdialog\s*\.\s*sound\b/, overlay: /\bdialog\s*\.\s*overlay\b/, net: /\b(?:fetch|WebSocket|XMLHttpRequest|EventSource)\b/, local: /\bdialog\s*\.\s*local\b/,
};
const bare = (s) => String(s || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1 ");
export function usesOf(files) {
  const code = bare(files.main), l = Object.keys(USES).filter((k) => USES[k].test(code));
  if (String(files.style || "").trim() && !l.includes("style")) l.push("style"); if (String(files.panel || "").trim() && !l.includes("panel")) l.push("panel"); if (!l.includes("net") && USES.net.test(bare(files.panel))) l.push("net");
  return Object.keys(PERMS).filter((p) => l.includes(p));
}
export const hostsIn = (files) => cleanHosts([...`${files.main}\n${files.panel || ""}`.matchAll(/\b(?:https|wss):\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]));
export const portsIn = (files) => cleanPorts([...bare(files.main).matchAll(/\bdialog\s*\.\s*local\s*\.\s*\w+\s*\(\s*(\d{4,5})/g)].map((m) => m[1]));

// Things worth a second look before a plugin is approved: [what, line].
const ODD = [["eval", /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(|importScripts|\bimport\s*\(/], ["hidden", /\batob\s*\(|fromCharCode|\\x[0-9a-f]{2}\\x[0-9a-f]{2}|\\u00[0-9a-f]{2}\\u00[0-9a-f]{2}|unescape\s*\(/i], ["constructor", /\.\s*constructor\b|\[\s*["'`]constructor/], ["rtc", /RTCPeerConnection|WebTransport|sendBeacon/], ["raw", /\bpostMessage\b/]];
export function oddities(files) {
  const out = [];
  for (const f of ["main", "panel", "style"]) String(files[f] || "").split("\n").forEach((l, i) => { for (const [k, r] of ODD) if (f !== "style" && r.test(l)) out.push({ file: f, line: i + 1, what: k }); if (l.length > 1500) out.push({ file: f, line: i + 1, what: "long" }); });
  return out.slice(0, 60);
}

// What somebody sends in → { ok: the plugin } or { error }.
export function checkPlugin(b) {
  const text = (s, n) => String(s || "").replace(/\r\n?/g, "\n").trim().slice(0, n + 1), name = text(b.name, LIMITS.name).replace(/\s+/g, " "), about = text(b.about, LIMITS.about), news = text(b.news, LIMITS.news);
  if (name.length < 2 || name.length > LIMITS.name) return { error: "pl_name" };
  if (about.length < LIMITS.aboutMin || about.length > LIMITS.about) return { error: "pl_about" };
  const tags = [...new Set((Array.isArray(b.tags) ? b.tags : []).filter((t) => TAGS.includes(t)))]; if (!tags.length || tags.length > LIMITS.tags) return { error: "pl_tags" };
  const f = b.files || {}, files = { main: String(f.main || ""), style: String(f.style || ""), panel: String(f.panel || "") };
  if (!files.main.trim() && !files.style.trim()) return { error: "pl_empty" };
  for (const k of ["main", "style", "panel"]) if (new TextEncoder().encode(files[k]).length > LIMITS[k]) return { error: "pl_big" };
  if (styleProblem(files.style)) return { error: "pl_style" };
  const asked = new Set([...(Array.isArray(b.perms) ? b.perms : []), ...usesOf(files)]), perms = Object.keys(PERMS).filter((p) => asked.has(p)), hosts = perms.includes("net") ? cleanHosts(b.hosts) : [], ports = perms.includes("local") ? cleanPorts(b.ports) : [];
  if (perms.includes("net") && !hosts.length) return { error: "pl_hosts" }; if (perms.includes("local") && !ports.length) return { error: "pl_ports" };
  return { ok: { name, about, news: news.slice(0, LIMITS.news), tags, files, perms, hosts, ports, size: ["main", "style", "panel"].reduce((a, k) => a + new TextEncoder().encode(files[k]).length, 0), level: levelOf(perms) } };
}
