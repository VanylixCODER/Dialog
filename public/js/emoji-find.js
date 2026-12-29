// Finding emoji by word and by :name:, for both designs. The names are the ones Discord and GitHub use; the words also come in the
// reader's language. Loaded the first time somebody needs it (public/emoji/, made by dev/emoji-names.cjs).
export const TABS = ["😀", "👍", "🐶", "🍔", "🚗", "⚽", "💡", "❤️", "🏳️"];
const json = (l) => fetch(`/emoji/${l}.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
let list = null, codes = new Map(), going = null, lang = "", sure = true;

// Newer emoji are left out where the system can't draw them (they would be empty boxes).
const known = {};
function drawn(v) {
  if (!v) return true; if (known[v] !== undefined) return known[v];
  const sample = v >= 16 ? "\u{1FAE9}" : v > 15 ? "🙂‍↔️" : v >= 15 ? "\u{1FAE8}" : "\u{1FAE1}";
  try {
    const c = document.createElement("canvas"); c.width = c.height = 32; const x = c.getContext("2d", { willReadFrequently: true }); x.font = "24px sans-serif"; x.fillStyle = "#000"; x.textBaseline = "top"; x.fillText(sample, 0, 2);
    const d = x.getImageData(0, 0, 32, 32).data; let color = false; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 60 && Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 40) { color = true; break; }
    return (known[v] = color && x.measureText(sample).width <= x.measureText("😀").width * 1.3);
  } catch { return (known[v] = true); }
}
// check: only what this system can draw (false when the pictures are ours, which go up to Emoji 15). → [{ e, g, codes: [], words }]
export function load(l = "en", check = true) {
  const same = lang === l && sure === check; if (list && same) return Promise.resolve(list); if (going && same) return going; lang = l; sure = check;
  return (going = Promise.all([json("en"), l === "en" ? [] : json(l)]).then(([en, own]) => {
    const got = en.map((x, i) => ({ e: x[0], g: x[1], codes: x[2] ? x[2].split(" ") : [], words: (x[3] + " " + (own[i] || "")).toLowerCase(), v: x[4] || 0 })).filter((x) => (!check && x.v <= 15) || drawn(x.v));
    if (got.length) { list = got; codes = new Map(); for (const x of got) for (const c of x.codes) if (!codes.has(c)) codes.set(c, x.e); } going = null; return got;
  }));
}
export const ready = () => !!list;
const clean = (q) => q.toLowerCase().replace(/^:|:$/g, "").trim();
export function find(q, n = 60) {
  const s = clean(q), under = s.replace(/[\s-]+/g, "_"), parts = s.split(/[\s_]+/).filter(Boolean); if (!list || !s) return [];
  const rank = (x) => {
    if (x.codes.includes(under)) return 0; if (x.codes.some((c) => c.startsWith(under))) return 1; if (x.codes.some((c) => c.includes("_" + under))) return 2;
    const w = " " + x.words; if (parts.every((p) => w.includes(" " + p))) return 3; return s.length > 2 && parts.every((p) => w.includes(p) || x.codes.some((c) => c.includes(p))) ? 4 : 9;
  };
  const near = (x) => Math.min(...x.codes.filter((c) => c.startsWith(under)).map((c) => c.length));   // ":fir" → fire before firefighter
  return list.map((x, i) => [rank(x), i, x]).filter((r) => r[0] < 9).sort((a, b) => a[0] - b[0] || (a[0] === 1 ? near(a[2]) - near(b[2]) : 0) || a[1] - b[1]).slice(0, n).map((r) => r[2]);
}
export const byName = (c) => codes.get(c.toLowerCase());
// ":saluting_face:" → 🫡, wherever such a name stands in the text. Code between backticks is left alone.
export const swap = (text) => (list && text.includes(":") ? text.split(/(`+[^`]*`+)/).map((p, i) => (i % 2 ? p : p.replace(/:([a-z0-9_+-]{2,40}):/gi, (all, c) => byName(c) || all))).join("") : text);
