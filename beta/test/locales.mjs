// Every language has every key, with the same {placeholders} as English. Part of `npm run build`.
import { readdirSync, readFileSync } from "fs";
const dir = new URL("../locales/", import.meta.url), read = (f) => JSON.parse(readFileSync(new URL(f, dir), "utf8")), en = read("en.json"), marks = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
let bad = 0; const no = (...a) => { bad++; console.error(...a); };
for (const f of readdirSync(dir)) {
  const d = read(f);
  for (const k in en) { if (!d[k]?.trim()) no(f, "missing", k); else if (marks(d[k]) !== marks(en[k])) no(f, k, "placeholders differ:", d[k]); }
  for (const k in d) if (!(k in en)) no(f, "unknown key", k);
}
if (bad) process.exit(1); console.log("locales ok:", readdirSync(dir).length, "languages,", Object.keys(en).length, "strings");
