// Something to start from on the create page. Each is a whole little plugin that works as it is.
import type { PFiles } from "../../../plugin-rules.js";
const dice = `// Type /roll 2d6 in any chat.
dialog.command("roll", "Roll dice: /roll 2d6", (args) => {
  const [, n = 1, sides = 6] = /^(\\d*)d(\\d+)$/i.exec(args.trim() || "1d6") || [];
  const count = Math.min(20, Number(n) || 1), max = Math.min(1000, Number(sides) || 6);
  const rolls = Array.from({ length: count }, () => 1 + Math.floor(Math.random() * max));
  const sum = rolls.reduce((a, b) => a + b, 0);
  // What a command gives back is sent to the chat in its place.
  return "🎲 " + count + "d" + max + ": " + (count > 1 ? rolls.join(" + ") + " = " : "") + sum;
});
`;
const look = `// Colours and shapes, with settings people can change.
start();

async function start() {
  const set = await dialog.settings({
    color: { type: "color", label: "Bubble colour", value: "#7c5cff" },
    round: { type: "slider", label: "Roundness", value: 18, min: 0, max: 28 },
  }, paint);
  paint(set);
}
function paint(set) {
  dialog.style.set(\`
    .msg.mine .bub:not(.bare) { background: \${set.color}; color: #fff; }
    .msg .bub { border-radius: \${set.round}px; }
  \`);
}
`;
const timer = `// A little focus timer you can drag anywhere.
let left = 25 * 60, going = false;
const time = () => String(Math.floor(left / 60)).padStart(2, "0") + ":" + String(left % 60).padStart(2, "0");

const box = dialog.ui.put("float", () => dialog.ui.row([
  dialog.ui.text(time(), { size: 22, bold: true, mono: true }),
  dialog.ui.button("", () => { going = !going; box.update(); }, { icon: going ? "pause" : "play", tip: "Start or pause" }),
  dialog.ui.button("", () => { left = 25 * 60; going = false; box.update(); }, { icon: "refresh", tip: "Start again" }),
], { gap: 8, align: "center" }));

setInterval(() => {
  if (!going) return;
  left--; box.update();
  if (left <= 0) { going = false; left = 25 * 60; dialog.notify("Time for a break", "25 minutes are over"); box.update(); }
}, 1000);
`;
const people = `// Who is in the call, over the game you play. Needs the computer app.
let shown = null;
const row = (p) => dialog.ui.row([
  dialog.ui.icon(p.mic ? "mic" : "mic-off", { color: p.speaking ? "good" : "dim", size: 15 }),
  dialog.ui.text(p.name, { bold: p.speaking, color: p.speaking ? "good" : "text" }),
], { gap: 6, align: "center" });

dialog.calls.on((call) => {
  if (!call.on) { shown?.remove(); shown = null; return; }
  const list = dialog.ui.col(call.people.map(row), { gap: 4 });
  if (shown) shown.update(list); else shown = dialog.overlay.show(list, { at: "tl" });
});
`;
const words = `// Marks messages that have one of your words in them.
let list = [];
const read = (set) => { list = set.words.toLowerCase().split(",").map((w) => w.trim()).filter(Boolean); };

dialog.settings({ words: { type: "text", label: "Words, with commas between", value: "important, meeting" } }, (set) => { read(set); mark(); })
  .then((set) => { read(set); mark(); });

function mark() {
  dialog.messages.show((m) => {
    if (list.some((w) => m.text.toLowerCase().includes(w))) return { color: "#ffb020" };
  });
}
`;
const page = `// A page of your own (panel.html) in a window. Needs the computer app.
dialog.ui.put("side.bottom", dialog.ui.button("Open the board", () => dialog.panel.open({ title: "Board", width: 640, height: 420 }), { icon: "edit" }));
dialog.panel.on((x) => { if (x.saved) dialog.storage.set("lines", x.saved); });
`;
const pageHtml = `<canvas id="c" style="display:block;width:100vw;height:100vh;touch-action:none"></canvas>
<script>
  const c = document.getElementById("c"), g = c.getContext("2d");
  c.width = innerWidth; c.height = innerHeight; g.lineWidth = 4; g.lineCap = "round";
  g.strokeStyle = dialog.theme.accent || "#00ff88";
  c.onpointermove = (e) => {
    if (!e.buttons) return;
    g.beginPath(); g.moveTo(e.offsetX - e.movementX, e.offsetY - e.movementY); g.lineTo(e.offsetX, e.offsetY); g.stroke();
  };
</script>
`;
export const EXAMPLES: { key: "dice" | "look" | "timer" | "people" | "words" | "page"; files: PFiles }[] = [
  { key: "dice", files: { main: dice, style: "", panel: "" } }, { key: "look", files: { main: look, style: "", panel: "" } }, { key: "timer", files: { main: timer, style: "", panel: "" } },
  { key: "people", files: { main: people, style: "", panel: "" } }, { key: "words", files: { main: words, style: "", panel: "" } }, { key: "page", files: { main: page, style: "", panel: pageHtml } },
];
