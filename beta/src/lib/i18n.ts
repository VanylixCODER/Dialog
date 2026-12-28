// Text lives in locales/<code>.json. English is the source and the fallback; the chosen language
// is a separate file loaded once. General Translation's CLI fills the other files (README.md).
import { useSyncExternalStore } from "react";
import en from "../../locales/en.json";

export type Key = keyof typeof en;
type Dict = Partial<Record<Key, string>>;
export const LANGS = { en: "English", ru: "Русский", es: "Español", "pt-BR": "Português (Brasil)", de: "Deutsch", fr: "Français", it: "Italiano", pl: "Polski", tr: "Türkçe", hy: "Հայերեն", uk: "Українська", nl: "Nederlands", ro: "Română", id: "Bahasa Indonesia", vi: "Tiếng Việt", hi: "हिन्दी", "zh-CN": "简体中文", ja: "日本語", ko: "한국어", ar: "العربية", he: "עברית", fa: "فارسی" } as const;
const RTL: string[] = ["ar", "he", "fa"];   // written from right to left: the whole layout is mirrored
export const mirrored = () => RTL.includes(lang);
export type Lang = keyof typeof LANGS;
const files = import.meta.glob<{ default: Dict }>(["../../locales/*.json", "!../../locales/en.json"]);

const isLang = (l: string | null): l is Lang => !!l && l in LANGS;
function pick(): Lang {
  // The classic app only knows en/ru and shares `dialog_lang`; a language it lacks is kept apart.
  const own = localStorage.getItem("dialog_beta_lang") || localStorage.getItem("dialog_lang");
  if (isLang(own)) return own;
  for (const n0 of navigator.languages) { const n = n0.replace(/^iw\b/, "he").replace(/^in\b/, "id"); const hit = (Object.keys(LANGS) as Lang[]).find((l) => l.toLowerCase() === n.toLowerCase() || l.split("-")[0] === n.split("-")[0].toLowerCase()); if (hit) return hit; }
  return "en";
}
let lang: Lang = "en", dict: Dict = en;
const subs = new Set<() => void>();
async function load(l: Lang) {
  let d: Dict = en;
  if (l !== "en") { try { d = (await files[`../../locales/${l}.json`]()).default; } catch { l = "en"; } }
  lang = l; dict = d; document.documentElement.lang = l; document.documentElement.dir = RTL.includes(l) ? "rtl" : "ltr";
}
await load(pick());

export const getLang = () => lang;
export async function setLang(l: Lang) {
  localStorage.setItem("dialog_beta_lang", l); if (l === "en" || l === "ru") localStorage.setItem("dialog_lang", l);
  await load(l); subs.forEach((f) => f());
}
export function t(k: Key, v?: Record<string, string | number>): string {
  let s: string = dict[k] || en[k];
  if (v) for (const [a, b] of Object.entries(v)) s = s.split(`{${a}}`).join(String(b));
  return s;
}
// Subscribes the component to language changes and hands back t.
export function useT() { useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), getLang); return t; }
export function plural(n: number, one: Key, few: Key, many: Key) {
  const c = new Intl.PluralRules(lang).select(n);
  return t(c === "one" ? one : c === "few" || c === "two" ? few : many, { n });
}
// A server error code → a sentence. Unknown codes fall back to a general one.
export function errText(code: string): string {
  const k = ("e_" + code.split(":")[0]) as Key;
  return k in en ? t(k) : t("e_server_error");
}
