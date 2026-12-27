// Every language has every key, with the same {placeholders} as English: the app's text and the public site's
// (nested, with HTML in it, so its tags are compared too), and the help answers. Part of `npm run build`.
import { readdirSync, readFileSync } from "fs";
let bad = 0; const no = (...a) => { bad++; console.error(...a); }, set = (s, re) => (s.match(re) || []).sort().join();
const flat = (o, at = "", out = {}) => { for (const k in o) typeof o[k] === "object" ? flat(o[k], at + k + ".", out) : (out[at + k] = o[k]); return out; };
for (const [name, path] of [["app", "../locales/"], ["site", "../../public/locales/"], ["help", "../../public/locales/help/"]]) {
  const dir = new URL(path, import.meta.url), read = (f) => flat(JSON.parse(readFileSync(new URL(f, dir), "utf8"))), en = read("en.json");
  const all = readdirSync(dir).filter((f) => f.endsWith(".json"));
  for (const f of all) {
    const d = read(f);
    for (const k in en) {
      if (!d[k]?.trim()) no(name, f, "missing", k);
      else if (set(d[k], /\{\w+\}/g) !== set(en[k], /\{\w+\}/g)) no(name, f, k, "placeholders differ:", d[k]);
      else if (name !== "app" && set(d[k], /<(?!\/?span)[^>]+>/g) !== set(en[k], /<(?!\/?span)[^>]+>/g)) no(name, f, k, "tags differ:", d[k]);
      if (name !== "app" && /[—–]/.test(d[k])) no(name, f, k, "has a long dash:", d[k]);
    }
    for (const k in d) if (!(k in en) && !/\.(few|many)$/.test(k)) no(name, f, "unknown key", k);
  }
  if (!bad) console.log(name, "locales ok:", all.length, "languages,", Object.keys(en).length, "strings");
}
if (bad) process.exit(1);
