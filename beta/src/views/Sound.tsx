// Settings, Sound & calls: what you speak and hear with, when the microphone is on, and every sound in one list.
import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, Camera, ChevronDown, Headphones, Hand, Mic, Play, RotateCcw, Scissors, Square, ToggleRight, type LucideIcon } from "lucide-react";
import { devices, level, noise, noiseOn, setDevice, testMic, type Test } from "../call/engine";
import { PLACES, setPlace, setTalk, usePlace, useTalk, type Place, type Talk } from "../call/state";
import { ALERTS, CALLS, dropClip, RINGS, useClips, type Slot } from "../lib/clips";
import { useT, type Key } from "../lib/i18n";
import { listen, setSoundPrefs, soundPrefs, type SoundPrefs, type VolKey } from "../lib/sound";
import { clock } from "../lib/cut";
import { Switch } from "../bencho/Switch";
import { cx, IconBtn, Sheet, usePhone } from "../ui/ui";
import { Card, Row } from "./Settings";
import { Cutter, SOUND_NAME } from "./SoundCut";
import { KeyPick, Outside } from "./Keys";
import { canSpeech, dropFiles, fetchAll, look, setSpeech, SIZES, useSpeech, type Size } from "../lib/speech";
import { LANGS } from "../speech/whisper";
import { size } from "../lib/format";

const canSpk = "setSinkId" in HTMLMediaElement.prototype;
export function Sound() { return <><Voice /><HowTalk /><Sounds /><Speech /></>; }

// ---------- microphone and headphones ----------
const BARS = 28;
function Voice() {
  const t = useT(), [d, setD] = useState<MediaDeviceInfo[]>([]), [cur, setCur] = useState(devices), [nz, setNz] = useState(noiseOn), [on, setOn] = useState(false), [ms, setMs] = useState(0), [loud, setLoud] = useState(false), bars = useRef<HTMLSpanElement>(null), test = useRef<Test | null>(null), turn = useRef(0);
  useEffect(() => { const f = () => navigator.mediaDevices?.enumerateDevices().then(setD, () => {}); void f(); navigator.mediaDevices?.addEventListener("devicechange", f); return () => { navigator.mediaDevices?.removeEventListener("devicechange", f); turn.current++; test.current?.stop(); }; }, []);
  useEffect(() => {
    if (!on) return; let r = 0, top = 0; const f = () => { const v = level("~test") * BARS; top = Math.max(v, top - 0.25); const l = bars.current?.children; if (l) for (let i = 0; i < l.length; i++) (l[i] as HTMLElement).dataset.on = i < v ? "1" : Math.floor(top) === i ? "2" : ""; r = requestAnimationFrame(f); }; f();
    const i = setInterval(() => setMs(test.current?.delay() || 0), 700); return () => { cancelAnimationFrame(r); clearInterval(i); for (const x of bars.current?.children || []) (x as HTMLElement).dataset.on = ""; };
  }, [on]);
  const stop = () => { turn.current++; test.current?.stop(); test.current = null; setOn(false); };
  const start = async () => { const n = ++turn.current; test.current?.stop(); test.current = null; setLoud(false); const x = await testMic({ moved: () => setCur(devices()), loud: () => setLoud(true) }); if (n !== turn.current) return x?.stop(); test.current = x; setOn(!!x); if (x) setD(await navigator.mediaDevices.enumerateDevices()); };
  const dev = (k: "mic" | "spk" | "cam", kind: MediaDeviceKind, l: Key, I: LucideIcon) => { const list = d.filter((x) => x.kind === kind && x.deviceId && x.deviceId !== "default"); return <label className="dev"><I size={18} /><b>{t(l)}</b><span className="dev-pick"><select value={list.some((x) => x.deviceId === cur[k]) ? cur[k] : ""} aria-label={t(l)} onChange={async (e) => { const id = e.target.value; setCur({ ...cur, [k]: id }); await setDevice(k, id); if (k !== "cam" && test.current) void start(); }}><option value="">{t("default_dev")}</option>{list.map((x) => <option key={x.deviceId} value={x.deviceId}>{x.label || t(l)}</option>)}</select><ChevronDown size={16} /></span></label>; };
  return (
    <Card title={t("snd_gear")}>
      <div className="devs">{dev("mic", "audioinput", "microphone", Mic)}{canSpk && dev("spk", "audiooutput", "speaker", Headphones)}{dev("cam", "videoinput", "camera", Camera)}</div>
      <div className="mic-test" data-on={on || undefined}><button type="button" className={cx("btn small", !on && "primary")} onClick={() => (on ? stop() : void start())}>{on ? <Square size={14} /> : <Mic size={15} />}{t(on ? "test_stop" : "test_mic")}</button><span ref={bars} aria-hidden="true">{Array.from({ length: BARS }, (_, i) => <i key={i} />)}</span></div>
      <p className="dim small" role="status">{loud ? t("test_loud") : on ? `${t("test_on")}${ms ? " " + t("test_ms", { n: ms }) : ""}` : t("test_d")}</p>
      <Row title={t("noise")} sub={t("noise_d")}><Switch on={nz} label={t("noise")} onChange={(v) => { setNz(v); void noise(v).then(() => { if (test.current) void start(); }); }} /></Row>
    </Card>
  );
}

// ---------- when the microphone is on ----------
const WAYS: [Talk, LucideIcon][] = [["open", AudioLines], ["hold", Hand], ["toggle", ToggleRight]];
function HowTalk() {
  const t = useT(), phone = usePhone(), { mode, wait } = useTalk(), keys = !phone && !window.Android;
  if (!keys) return null;
  return (
    <><Card title={t("talk_title")}>
      <div className="ways" role="radiogroup" aria-label={t("talk_title")}>{WAYS.map(([k, I]) => <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setTalk({ mode: k })}><I size={20} /><b>{t(("talk_" + k) as Key)}</b><small>{t(("talk_" + k + "_d") as Key)}</small></button>)}</div>
      {mode !== "open" && <Row title={t("talk_key")}><KeyPick a="talk" /></Row>}
      {mode === "hold" && <Row title={t("talk_wait")} sub={t("talk_wait_d")}><span className="range"><input type="range" min={0} max={1000} step={50} value={wait} aria-label={t("talk_wait")} style={{ "--at": wait / 10 + "%" } as React.CSSProperties} onChange={(e) => setTalk({ wait: Number(e.target.value) })} /><small>{(wait / 1000).toFixed(2)} s</small></span></Row>}
    </Card>{mode !== "open" && <Outside />}</>
  );
}

// ---------- every sound once: how loud, what it is, and your own instead ----------
const VOL = { ringtone: "volRing", ringback: "volRingback", message: "volMsg", mention: "volMention" } as const satisfies Partial<Record<Slot, VolKey>>;
function Sounds() {
  const t = useT(), place = usePlace((s) => s.at), phone = usePhone(), [p, setP] = useState(soundPrefs), list = useClips((s) => s.list), [cut, setCut] = useState<Slot | null>(null), [more, setMore] = useState(false), [on, setOn] = useState<Slot | null>(null), end = useRef<(() => void) | null>(null);
  const put = (x: Partial<SoundPrefs>) => { setSoundPrefs(x); setP(soundPrefs()); };
  useEffect(() => () => end.current?.(), []);
  const hear = (s: Slot) => { const was = on; end.current?.(); if (was === s) return; setOn(s); end.current = listen(s, devices().spk, () => setOn((x) => (x === s ? null : x))); };
  const vol = (k: VolKey, l: string) => <input type="range" min={0} max={1} step={0.05} disabled={!p.sound} value={p[k]} aria-label={`${t("volume")}: ${l}`} style={{ "--at": p[k] * 100 + "%" } as React.CSSProperties} onChange={(e) => put({ [k]: Number(e.target.value) })} />;
  const row = (s: Slot, k?: VolKey) => { const c = list[s], l = t(SOUND_NAME[s]); return (
    <div key={s} className="snd-row"><IconBtn label={`${t(on === s ? "cs_stop" : "play")}: ${l}`} tip={false} className="small snd-play" onClick={() => hear(s)}>{on === s ? <Square size={14} /> : <Play size={15} />}</IconBtn>
      <span className="snd-name"><b>{l}</b>{c && <small className="cs-mine"><AudioLines size={13} /><span>{c.name}</span> <bdi>{clock(c.sec).slice(0, -3)}</bdi></small>}</span>
      {k ? vol(k, l) : <i />}
      <span className="cs-acts">{c && <IconBtn label={`${t("cs_reset")}: ${l}`} data-tip={t("cs_reset")} className="small" onClick={() => { if (on === s) end.current?.(); void dropClip(s); }}><RotateCcw size={15} /></IconBtn>}<IconBtn label={`${t("cs_change")}: ${l}`} data-tip={t("cs_change")} className="small" onClick={() => { end.current?.(); setCut(s); }}><Scissors size={15} /></IconBtn></span></div>); };
  return (
    <>
      <Card title={t("snd_all")}>
        <Row title={t("snd_on")} sub={t("cs_sub")}><Switch on={p.sound} label={t("snd_on")} onChange={(sound) => put({ sound })} /></Row>
        <div className="snds" data-off={!p.sound || undefined}>{[...RINGS, ...ALERTS].map((s) => row(s, VOL[s]))}
          <div className="snd-row"><IconBtn label={t("cs_more")} tip={false} aria-expanded={more} className="small snd-play cs-more" onClick={() => setMore(!more)}><ChevronDown size={17} /></IconBtn><button type="button" className="snd-name" onClick={() => setMore(!more)}><b>{t("snd_call")}</b><small>{t("snd_call_d", { n: CALLS.length })}</small></button>{vol("volCall", t("snd_call"))}<span className="cs-acts" /></div>
          {more && <div className="snd-sub">{CALLS.map((s) => row(s))}</div>}</div>
      </Card>
      <Card title={t("snd_when")}>
        <Row title={t("snd_open")}><Switch on={p.sndOpenChat} label={t("snd_open")} onChange={(sndOpenChat) => put({ sndOpenChat })} /></Row>
        <Row title={t("snd_quiet_call")}><Switch on={p.sndQuietInCall} label={t("snd_quiet_call")} onChange={(sndQuietInCall) => put({ sndQuietInCall })} /></Row>
        <Row title={t("snd_ui")} sub={t("snd_ui_d")}><Switch on={p.sndUi} label={t("snd_ui")} onChange={(sndUi) => put({ sndUi })} /></Row>
        {!phone && <Row title={t("ring_place")}><select value={place} aria-label={t("ring_place")} onChange={(e) => setPlace(e.target.value as Place)}>{PLACES.map((k) => <option key={k} value={k}>{t(("ring_" + k) as Key)}</option>)}</select></Row>}
      </Card>
      <Sheet open={!!cut} onClose={() => setCut(null)} title={t("cs_cut")} wide className="cs-win">{cut && <Cutter first={cut} onDone={() => setCut(null)} />}</Sheet>
    </>
  );
}

// ---------- voice messages as text ----------
function Speech() {
  const t = useT(), { prefs, have, got } = useSpeech(), here = have[prefs.size], names = useMemo(() => { const d = new Intl.DisplayNames([document.documentElement.lang || "en"], { type: "language" }); return LANGS.map((l) => { let n = l; try { n = d.of(l) || l; } catch { /* its code will do */ } return [l, n[0].toUpperCase() + n.slice(1)] as const; }).filter(([l, n]) => n.toLowerCase() !== l).sort((a, b) => a[1].localeCompare(b[1])); }, []);
  useEffect(() => { void look(); }, []); if (!canSpeech) return null;
  return (
    <Card title={t("vt_title")}>
      <p className="dim small">{t("vt_d")}</p>
      <Row title={t("vt_size")} sub={t("vt_size_d")}><select value={prefs.size} aria-label={t("vt_size")} disabled={got !== null} onChange={(e) => setSpeech({ size: e.target.value as Size })}><option value="base">{t("vt_base")} · {size(SIZES.base.bytes)}</option><option value="tiny">{t("vt_tiny")} · {size(SIZES.tiny.bytes)}</option></select></Row>
      <Row title={t("vt_lang")}><select value={prefs.lang} aria-label={t("vt_lang")} onChange={(e) => setSpeech({ lang: e.target.value })}><option value="">{t("vt_auto_lang")}</option>{names.map(([l, n]) => <option key={l} value={l}>{n}</option>)}</select></Row>
      <Row title={t("vt_auto")} sub={t("vt_auto_d")}><Switch on={prefs.auto && !!here} label={t("vt_auto")} disabled={got !== null} onChange={async (v) => { if (!v || here || (await fetchAll(prefs.size))) setSpeech({ auto: v }); }} /></Row>
      <div className="row vt-files"><small className="dim" role="status">{got !== null ? `${t("loading")} ${Math.round(got * 100)}%` : t(here ? "vt_here" : "vt_not_here")}</small>{here ? <button type="button" className="btn ghost small" onClick={() => void dropFiles()}>{t("vt_drop")}</button> : <button type="button" className="btn small" disabled={got !== null} onClick={() => void fetchAll(prefs.size)}>{t("vt_get")}</button>}</div>
    </Card>
  );
}
