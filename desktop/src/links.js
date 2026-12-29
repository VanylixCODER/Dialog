"use strict";
// Where an address opens. Only the messenger itself lives in this window; everything else (other
// sites, and our own site's pages such as /terms or an uploaded file) goes to the person's browser.
const { app, shell } = require("electron");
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
// A game in Steam's shop and anything in Spotify open in those programs when they are on this computer. Only these two, and
// only addresses put together here from a number: a page can't start a program with words of its own.
function inProgram(url) {
  let u; try { u = new URL(url); } catch { return ""; } if (u.protocol !== "https:") return "";
  const p = u.pathname; let m;
  if (u.hostname === "store.steampowered.com" && (m = /^\/app\/(\d{1,10})(?:\/|$)/.exec(p))) return "steam://store/" + m[1];
  if (u.hostname !== "open.spotify.com") return "";
  if ((m = /^\/(?:intl-\w+\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]{22})\/?$/.exec(p))) return `spotify:${m[1]}:${m[2]}`;
  if ((m = /^\/search\/([^/]{1,300})$/.exec(p))) try { return "spotify:search:" + encodeURIComponent(decodeURIComponent(m[1])); } catch { /* the site takes it */ }
  return "";
}
async function openOut(url) {
  const to = inProgram(url); let there = false; try { there = !!to && !!app.getApplicationNameForProtocol(to); } catch { /* then the browser */ }
  try { if (there) return await shell.openExternal(to); } catch (e) { console.error("openExternal", e.message); }
  await shell.openExternal(url).catch((e) => console.error("openExternal", e.message));
}

// dialog://join/<code>, dialog://go/dm/<login> → an address in the app, or null.
function fromDeepLink(url) {
  try {
    const u = new URL(url); if (u.protocol !== "dialog:") return null;
    if (u.hostname === "go") return config.APP_ORIGIN + "/go" + u.pathname + u.search;
    const code = u.pathname.replace(/^\/+/, "") || (u.hostname !== "join" && u.hostname !== "invite" ? u.hostname : "");
    return code ? config.APP_ORIGIN + "/login?invite=" + encodeURIComponent(decodeURIComponent(code)) : null;
  } catch { return null; }
}
module.exports = { decide, openOut, inProgram, fromDeepLink };
