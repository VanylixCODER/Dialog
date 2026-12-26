"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("loader", { on: (f) => ipcRenderer.on("state", (_e, s) => f(s)), act: (id) => ipcRenderer.send("loader", id) });
