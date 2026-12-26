"use strict";
// "Share the computer's sound" without the call in it, so nobody hears themselves back.
// Windows and macOS leave our own sound out by themselves: the page asks for `restrictOwnAudio` and
// Electron hands over the system's sound minus this app's (needs Electron 44+, see canLoopback).
// Linux has no such switch, so we build it: a virtual microphone that every program's output is also
// connected to, except our own processes. The page then records that microphone (preload.js).
// Nothing the person hears changes: their programs stay connected to their speakers too.
const { app } = require("electron");
const { execFile, spawn } = require("child_process");
const os = require("os");

const NAME = "dialog_share", LABEL = "Dialog-screen-sound";
const run = (cmd, args) => new Promise((ok, no) => execFile(cmd, args, { maxBuffer: 64e6, timeout: 4000 }, (e, out) => (e ? no(e) : ok(out))));

let mod = 0, watch = null, timer = null, busy = null, again = false;
const made = new Set();                                       // "out:in" links we created

// Unload ours, also one that a crash left behind.
async function sweep() {
  const list = await run("pactl", ["list", "short", "modules"]);
  for (const l of list.split("\n")) if (new RegExp(`sink_name=${NAME}(\\s|$)`).test(l)) await run("pactl", ["unload-module", l.split("\t")[0]]).catch(() => {});
}
async function start() {
  if (process.platform !== "linux") return "";
  if (mod) return LABEL;
  try {
    await sweep(); await run("pw-link", ["--version"]);
    // Lowest priority: it must never become somebody's default microphone.
    mod = Number((await run("pactl", ["load-module", "module-null-sink", "media.class=Audio/Source/Virtual", `sink_name=${NAME}`, "channel_map=front-left,front-right", `sink_properties=device.description=${LABEL} priority.session=1 priority.driver=1`])).trim());
    if (!mod) throw new Error("no module");
    for (let i = 0; i < 20 && !(await sync()); i++) await new Promise((r) => setTimeout(r, 100));
    // A program that starts to play later has to be connected as well.
    watch = spawn("pactl", ["subscribe"], { stdio: ["ignore", "pipe", "ignore"] });
    watch.on("error", () => {}); watch.stdout.on("data", (d) => { if (/'(new|change)' on sink-input/.test(d)) { clearTimeout(timer); timer = setTimeout(() => void sync().catch(() => {}), 120); } });
    return LABEL;
  } catch (e) { console.error("share sound:", e.message); await stop(); return ""; }
}
async function stop() {
  clearTimeout(timer); if (watch) { watch.kill(); watch = null; } made.clear();
  if (mod) { const m = mod; mod = 0; await run("pactl", ["unload-module", String(m)]).catch(() => {}); }
}

// Connect whatever plays now. True once the virtual microphone exists.
async function sync() {
  if (busy) { again = true; return busy; }
  busy = (async () => {
    const all = JSON.parse(await run("pw-dump", [])), props = (o) => (o.info && o.info.props) || {}, of = (t) => all.filter((o) => o.type === "PipeWire:Interface:" + t);
    const nodes = of("Node"), ports = of("Port"), clients = new Map(of("Client").map((c) => [c.id, props(c)]));
    const to = nodes.find((n) => props(n)["node.name"] === NAME); if (!to) return false;
    const inputs = ports.filter((p) => props(p)["node.id"] === to.id && props(p)["port.direction"] === "in"), side = (p) => String(props(p)["audio.channel"] || "");
    const inL = inputs.find((p) => side(p) === "FL"), inR = inputs.find((p) => side(p) === "FR"); if (!inL || !inR) return false;
    for (const n of nodes) {
      if (props(n)["media.class"] !== "Stream/Output/Audio" || !wanted(props(n), clients.get(props(n)["client.id"]) || {})) continue;
      for (const p of ports) {
        if (props(p)["node.id"] !== n.id || props(p)["port.direction"] !== "out" || props(p)["port.monitor"]) continue;
        for (const i of /^(FL|SL|RL|FLC|TFL|TRL)$/.test(side(p)) ? [inL] : /^(FR|SR|RR|FRC|TFR|TRR)$/.test(side(p)) ? [inR] : [inL, inR]) {
          const k = p.id + ":" + i.id; if (made.has(k)) continue; made.add(k);
          await run("pw-link", [String(p.id), String(i.id)]).catch((e) => { if (!/exists/i.test(e.message)) made.delete(k); });
        }
      }
    }
    return true;
  })();
  try { return await busy; } finally { busy = null; if (again) { again = false; void sync().catch(() => {}); } }
}
// Programs, but not us, and not the plumbing (loopbacks, equalisers): that carries everybody's sound,
// ours included.
function wanted(p, c) {
  if (p["node.link-group"] || p["node.virtual"] || /easyeffects|jamesdsp|pulseeffects/i.test(`${p["application.id"] || c["application.id"] || ""} ${p["node.name"] || ""}`)) return false;
  const pid = Number(p["application.process.id"] || c["application.process.id"] || c["pipewire.sec.pid"] || 0);
  return !app.getAppMetrics().some((m) => m.pid === pid) && pid !== process.pid;
}

// Where the system can leave this app out: Windows 10 2004 and later, macOS 14.2 and later. On older
// ones we share without sound, which beats an echo.
function canLoopback() {
  const [a, b, c] = os.release().split(".").map(Number);
  if (process.platform === "win32") return a > 10 || (a === 10 && c >= 19041);
  return process.platform === "darwin" && (a > 23 || (a === 23 && b >= 2));
}
module.exports = { start, stop, canLoopback };
