"use strict";
// Where an address opens. Only the messenger itself lives in this window; everything else (other
// sites, and our own site's pages such as /terms or an uploaded file) goes to the person's browser.
const { shell } = require("electron");
const config = require("./config");

const APP = /^\/(?:app|login|signup|register|beta|go|en|ru)(?:\/|$)/;

// → { app: url } | { popup: true } | { out: url } | {} (refused)
function decide(url) {
  if (!url || url === "about:blank") return { popup: true };
  let u; try { u = new URL(url); } catch { return {}; }
  if (u.origin === config.APP_ORIGIN) {
    const inv = /^\/(?:invite|join)\/([^/]{1,80})\/?$/.exec(u.pathname);
    if (inv) return { app: config.APP_ORIGIN + "/login?invite=" + inv[1] };
    if (config.MARKETING_PATHS.includes(u.pathname)) return u.pathname === "/" ? { app: config.APP_URL } : { out: u.href };
    return APP.test(u.pathname) ? { app: u.href } : { out: u.href };
  }
  if (u.protocol === "blob:" && url.startsWith("blob:" + config.APP_ORIGIN + "/")) return { popup: true };
  // Only kinds of link a browser, mail or phone app handles: never file:, smb:, or other programs.
  return ["http:", "https:", "mailto:", "tel:"].includes(u.protocol) ? { out: u.href } : {};
}
const openOut = (url) => shell.openExternal(url).catch((e) => console.error("openExternal", e.message));

// dialog://join/<code>, dialog://go/dm/<login> → an address in the app, or null.
function fromDeepLink(url) {
  try {
    const u = new URL(url); if (u.protocol !== "dialog:") return null;
    if (u.hostname === "go") return config.APP_ORIGIN + "/go" + u.pathname + u.search;
    const code = u.pathname.replace(/^\/+/, "") || (u.hostname !== "join" && u.hostname !== "invite" ? u.hostname : "");
    return code ? config.APP_ORIGIN + "/login?invite=" + encodeURIComponent(decodeURIComponent(code)) : null;
  } catch { return null; }
}
module.exports = { decide, openOut, fromDeepLink };
