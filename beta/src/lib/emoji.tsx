// The emoji people see: Material ones (Google Noto Emoji), flat ones (Twemoji, the set Discord uses) or the device's own.
// Pictures where they are big or many (messages, reactions, the picker); everywhere else, also in text fields, the same set as a
// font, "Dialog Emoji", first in every font list of the app. Files: public/emoji/, made by dev/emoji-pictures.mjs and emoji-font.py.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { motionOff } from "./theme";

export const SETS = ["material", "flat", "own"] as const;
export type Set3 = (typeof SETS)[number];
const KEY = "dialog_emoji", read = (): Set3 => { const v = localStorage.getItem(KEY) as Set3; return SETS.includes(v) ? v : "material"; };
export const useEmoji = create<{ set: Set3 }>(() => ({ set: read() }));
export function setEmoji(set: Set3) { localStorage.setItem(KEY, set); useEmoji.setState({ set }); }
addEventListener("storage", (e) => { if (e.key === KEY) useEmoji.setState({ set: read() }); });

// The Material font is made of shapes. Safari can't draw those, so it has one made of pictures: it skips what it doesn't know in the
// second "src" (an old one skips all of it and keeps the first).
const RANGE = "U+200D,U+231A-231B,U+23E9-23EC,U+23F0,U+23F3,U+25FD-25FE,U+2600-2603,U+2614-2615,U+261D,U+2620,U+2639-263A,U+2648-2653,U+267F,U+2693,U+26A0-26A1,U+26AA-26AB,U+26BD-26BE,U+26C4-26C5,U+26CE,U+26D4,U+26EA,U+26F2-26F3,U+26F5,U+26FA,U+26FD,U+2705,U+2708,U+270A-270D,U+2728,U+2744,U+274C,U+274E,U+2753-2755,U+2757,U+2763-2764,U+2795-2797,U+27B0,U+27BF,U+2B1B-2B1C,U+2B50,U+2B55,U+1F004,U+1F0CF,U+1F170-1F171,U+1F17E-1F17F,U+1F18E,U+1F191-1F19A,U+1F1E6-1F1FF,U+1F201-1F202,U+1F21A,U+1F22F,U+1F232-1F23A,U+1F250-1F251,U+1F300-1F64F,U+1F680-1F6FC,U+1F7E0-1F7F0,U+1F90C-1F9FF,U+1FA70-1FAF8,U+FE0F,U+E0062-E007F";
const at = (f: string, tech = "") => `url("/emoji/${f}.woff2") format("woff2")${tech}`;
const SRC = { flat: `src:${at("flat")}`, material: `src:${at("material")};src:${at("material-colr", " tech(color-COLRv1)")},${at("material")}` };
function font(set: Set3) {
  let el = document.getElementById("emoji-font"); if (!el) { el = document.createElement("style"); el.id = "emoji-font"; document.head.appendChild(el); }
  el.textContent = set === "own" ? "" : `@font-face{font-family:"Dialog Emoji";${SRC[set]};font-weight:100 900;font-display:swap;unicode-range:${RANGE}}`;
}
font(useEmoji.getState().set); useEmoji.subscribe((s, o) => { if (s.set !== o.set) font(s.set); });

const TAIL = "(?:\\uFE0F|\\p{Emoji_Modifier})?", PIC = "\\p{Extended_Pictographic}";
const ONE = `(?:\\p{RI}\\p{RI}|[0-9#*]\\uFE0F?\\u20E3|(?:\\p{Emoji_Presentation}|[\\u2764\\u263A\\u2639\\u270C\\u261D\\u270D\\u2620\\u2600\\u2601\\u2744\\u26A0\\u2708]|${PIC}(?=\\uFE0F|\\p{Emoji_Modifier}|\\u200D))(?!\\uFE0E)${TAIL}[\\u{E0020}-\\u{E007F}]*(?:\\u200D${PIC}${TAIL})*)`;
const ALL = new RegExp(ONE, "gu"), FEW = new RegExp(`^(?:${ONE}\\s?){1,3}$`, "u"), ALONE = new RegExp(`^${ONE}$`, "u");
// One to three emoji on their own are drawn big; one alone also moves.
export const bigEmoji = (s: string) => s.length < 60 && FEW.test(s.trim());
export const loneEmoji = (s: string) => s.length < 40 && ALONE.test(s.trim());

const file = (e: string) => [...e].map((c) => c.codePointAt(0)!).filter((c) => c !== 0xfe0f && c !== 0xe007f).map((c) => c.toString(16)).join("-");
export const emojiSrc = (e: string, set: Set3) => `/emoji/${set}/${file(e)}.${set === "material" ? "webp" : "svg"}`;
const none = new Set<string>();   // what a set has no picture of: the other set's, then the letter itself
export function Emo({ e, lazy = true }: { e: string; lazy?: boolean }): ReactNode {
  const set = useEmoji((s) => s.set), [, again] = useState(0); if (set === "own") return e;
  const use = none.has(set + e) ? (set === "material" && !none.has("flat" + e) ? "flat" : null) : set; if (!use) return e;
  return <img className="em" src={emojiSrc(e, use)} alt={e} draggable={false} loading={lazy ? "lazy" : undefined} decoding="async" onError={() => { if (!navigator.onLine) return; none.add(use + e); again((n) => n + 1); }} />;
}
// Text with its emoji as pictures.
export function emo(s: string): ReactNode {
  if (useEmoji.getState().set === "own" || !/[\u200D\uFE0F\u20E3\u2300-\u2BFF\u3030-\u3299\u{1F000}-\u{1FAFF}]/u.test(s)) return s;
  const out: ReactNode[] = []; let at = 0;
  for (const m of s.matchAll(ALL)) { if (m.index > at) out.push(s.slice(at, m.index)); out.push(<Emo key={m.index} e={m[0]} />); at = m.index + m[0].length; }
  if (!at) return s; if (at < s.length) out.push(s.slice(at)); return out;
}

// ---------- one emoji alone moves ----------
// Once when it comes into view, and again whenever it is touched. The film ends on its last picture by itself; to start it anew it
// needs an address of its own each time. What has no film (and the flat set) gets a little jump instead.
let films: Promise<Set<string>> | null = null;
const moving = () => (films ||= fetch("/emoji/pictures.json").then((r) => r.json()).then((j) => new Set<string>(j.move), () => { films = null; return new Set<string>(); }));
const got = new Map<string, Promise<Blob | null>>();
function film(e: string) {
  const k = file(e); let p = got.get(k); if (p) return p;
  p = moving().then(async (l) => { if (!l.has(k)) return null; const r = await fetch(`/emoji/film/${k}.avif`); return r.ok ? r.blob() : null; }).catch(() => { got.delete(k); return null; });
  got.set(k, p); if (got.size > 60) got.delete(got.keys().next().value!); return p;
}
export function Lone({ e }: { e: string }) {
  const set = useEmoji((s) => s.set), box = useRef<HTMLSpanElement>(null), [url, setUrl] = useState(""), busy = useRef(0), was = useRef("");
  const play = async (asked: boolean) => {
    const now = Date.now(); if (now - busy.current < (asked ? 900 : 1500) || (!asked && motionOff())) return; busy.current = now;
    const b = set === "material" ? await film(e) : null; if (!box.current) return;
    if (b) { const u = URL.createObjectURL(b); setUrl(u); return; }
    box.current.animate([{ transform: "none" }, { transform: "scale(1.18, .84) translateY(4%)", offset: 0.2 }, { transform: "scale(.92, 1.1) translateY(-14%)", offset: 0.5 }, { transform: "scale(1.06, .95)", offset: 0.78 }, { transform: "none" }], { duration: 620, easing: "ease-in-out" });
  };
  useEffect(() => { const old = was.current; was.current = url; if (old) setTimeout(() => URL.revokeObjectURL(old), 500); }, [url]);
  useEffect(() => () => { if (was.current) URL.revokeObjectURL(was.current); }, []);
  useEffect(() => { setUrl(""); busy.current = 0; const o = new IntersectionObserver(([x]) => { if (x.isIntersecting) void play(false); else busy.current = 0; }, { threshold: 0.6 }); o.observe(box.current!); return () => o.disconnect(); }, [e, set]);
  return <span ref={box} className="lone" onClick={() => void play(true)} onPointerEnter={(x) => { if (x.pointerType === "mouse") void play(true); }}><Emo e={e} lazy={false} />{url && <img className="em film" src={url} alt="" draggable={false} onLoad={(x) => { x.currentTarget.parentElement!.dataset.on = ""; }} onError={() => setUrl("")} />}</span>;
}
