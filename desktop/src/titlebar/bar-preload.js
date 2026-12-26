"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("bar", {
  act: (what) => ipcRenderer.send("bar", what),
  on: (f) => ipcRenderer.on("bar-state", (_e, s) => f(s))
});
