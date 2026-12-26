"use strict";

const { Tray, Menu, app, nativeImage } = require("electron");
const path = require("path");
const { t } = require("./text");

let tray = null;
let ctx = null;
let state = {
  connectivity: "connecting", // offline | connecting | authenticating | online
  presence: "online", // online | dnd | invisible
  unread: 0,
  muted: false,
  update: false // a new version is downloaded and waiting
};

function iconPath(name) {
  return path.join(__dirname, "..", "assets", "tray", name);
}

// Pick a tray icon variant for the current state.
function currentIcon() {
  let file = "normal.png";
  if (state.connectivity === "offline") file = "offline.png";
  else if (state.presence === "dnd") file = "dnd.png";
  else if (state.unread > 0) file = "unread.png";

  const img = nativeImage.createFromPath(iconPath(file));
  if (img.isEmpty()) {
    // Fallback: app icon so the tray is never blank if variants are missing.
    return nativeImage.createFromPath(
      path.join(__dirname, "..", "assets", "icon.png")
    );
  }
  if (process.platform === "darwin") img.setTemplateImage(false);
  return img;
}

function buildMenu() {
  const win = ctx.getMainWindow && ctx.getMainWindow();
  const visible = !!(win && win.isVisible());

  const items = [
    { label: state.unread > 0 ? `Dialog — ${state.unread} ${t("unread")}` : "Dialog", enabled: false },
    { type: "separator" },
    { label: visible ? t("hide") : t("open"), click: () => { if (visible) win.hide(); else ctx.onOpen(); } },
    { label: t("status"), submenu: [radio("online"), radio("dnd"), radio("invisible")] },
    // The same two switches as in Settings → Notifications.
    { label: t("mute"), type: "checkbox", checked: state.muted, click: (item) => ctx.onMute(item.checked) },
    { label: t("startup"), type: "checkbox", checked: ctx.startup(), click: (item) => { ctx.onStartup(item.checked); refresh(); } },
    { type: "separator" },
    { label: t("reload"), click: () => ctx.onReload() },
    state.update ? { label: t("restart"), click: () => ctx.onInstall() } : { label: t("update"), click: () => ctx.onUpdate() },
    { type: "separator" },
    { label: t("quit"), click: () => ctx.onQuit() }
  ];
  return Menu.buildFromTemplate(items);
}

function radio(value) {
  return { label: t(value), type: "radio", checked: state.presence === value, click: () => { state.presence = value; ctx.onPresence(value); refresh(); } };
}

function refresh() {
  if (!tray) return;
  tray.setImage(currentIcon());
  tray.setContextMenu(buildMenu());
  const label =
    state.connectivity === "offline"
      ? "Dialog — " + t("offline")
      : state.unread > 0
        ? `Dialog — ${state.unread} ${t("unread")}`
        : "Dialog";
  tray.setToolTip(label);
}

function createTray(context) {
  ctx = context;
  tray = new Tray(currentIcon());
  tray.setToolTip("Dialog");
  tray.setContextMenu(buildMenu());

  // Left-click toggles the window (no-op on platforms that only do menus).
  tray.on("click", () => {
    const win = ctx.getMainWindow && ctx.getMainWindow();
    if (win && win.isVisible()) win.hide();
    else ctx.onOpen();
  });

  return tray;
}

function updateTrayState(partial) {
  Object.assign(state, partial);
  refresh();
}

module.exports = { createTray, updateTrayState };
