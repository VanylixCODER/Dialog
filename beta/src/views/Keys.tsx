// Settings, Keybinds: which key does what, and whether it also works in other programs. KeyPick is used on the sound page too.
import { useEffect, useRef, useState } from "react";
import { Download, RotateCcw, ShieldCheck, X } from "lucide-react";
import { bindOf, catchKey, DEF, GROUPS, keyNames, keyShell, resetBind, setBind, useBinds, type Action, type KeyState } from "../lib/binds";
import { useT, type Key } from "../lib/i18n";
import { toast } from "../lib/store";
import { appVersion } from "../lib/native";
import { cx, IconBtn } from "../ui/ui";
import { Card, Row } from "./Settings";

export const KEY_NAME: Record<Action, Key> = { talk: "ka_talk", mic: "ka_mic", deaf: "ka_deaf", answer: "ka_answer", decline: "decline", leave: "ka_leave", cam: "ka_cam", share: "ka_share", palette: "k_search", settings: "settings", buddy: "k_buddy", next: "ka_next", prev: "ka_prev", show: "ka_show" };
export function Caps({ bind }: { bind: string }) { const t = useT(); return <span className="caps">{keyNames(bind, t).map((k, i) => <kbd key={i}>{k}</kbd>)}</span>; }

export function KeyPick({ a }: { a: Action }) {
  const t = useT(), own = useBinds((s) => s.own), bind = bindOf(a, own), [held, setHeld] = useState<string[] | null>(null), stop = useRef<(() => void) | null>(null), name = t(KEY_NAME[a]);
  useEffect(() => () => stop.current?.(), []);
  const start = () => { if (held) return; setHeld([]); stop.current = catchKey((b) => { stop.current = null; setHeld(null); if (!b) return; const from = setBind(a, b); if (from) toast({ kind: "info", title: t("key_moved", { k: keyNames(b, t).join(" + "), name: t(KEY_NAME[from]) }) }); }, setHeld); };
  return (
    <span className="key-pick">
      {own[a] !== undefined && own[a] !== DEF[a] && <IconBtn label={`${t("key_reset")}: ${name}`} data-tip={t("key_reset")} className="small" onClick={() => resetBind(a)}><RotateCcw size={15} /></IconBtn>}
      {bind && !held && <IconBtn label={`${t("key_clear")}: ${name}`} data-tip={t("key_clear")} className="small" onClick={() => setBind(a, "")}><X size={15} /></IconBtn>}
      <button type="button" className={cx("key-set", held && "on")} aria-label={`${name}: ${held ? t("key_press") : bind ? keyNames(bind, t).join(" + ") : t("key_none")}`} onClick={start}>{held ? (held.length ? <Caps bind={[...held, "…"].join("+")} /> : <span>{t("key_press")}</span>) : bind ? <Caps bind={bind} /> : <span className="dim">{t("key_none")}</span>}</button>
    </span>
  );
}

// Do the chosen keys work while a game or another program is in front?
export function Outside() {
  const t = useT(), [s, setS] = useState<KeyState | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { if (!keyShell) return; let on = true; const f = () => void keyShell!.state().then((x) => on && setS(x), () => {}); f(); addEventListener("focus", f); return () => { on = false; removeEventListener("focus", f); }; }, []);
  if (!keyShell) return <Card title={t("keys_out")}><Row title={t(appVersion ? "keys_out_old" : "keys_out_web")} sub={t("keys_out_d")}><a className="btn small" href="/download" target="_blank" rel="noopener"><Download size={15} />{t("sc_apps")}</a></Row></Card>;
  if (!s) return null; const allow = async () => { setBusy(true); try { setS(await keyShell!.allow()); } catch { /* the state says it */ } setBusy(false); };
  return (
    <Card title={t("keys_out")}>
      <Row title={<span className="key-ok"><ShieldCheck size={17} />{t(s.failed ? "keys_out_no" : s.ask ? "keys_out_ask" : "keys_out_on")}</span>} sub={t(s.ask ? "keys_out_mac" : "keys_out_d")}>{s.ask && <button type="button" className="btn primary small" disabled={busy} onClick={allow}>{t("allow")}</button>}</Row>
      {s.wayland && <Row title={t("keys_way")} sub={t(s.portal ? (s.bound ? "keys_way_on" : "keys_way_d") : "keys_way_no")}>{s.portal && <button type="button" className="btn small" disabled={busy} onClick={allow}>{t(s.bound ? "cs_change" : "keys_way_go")}</button>}</Row>}
    </Card>
  );
}

export function Keys() {
  const t = useT(), title = { voice: "talk_title", call: "cs_more_calls", app: "keys_app" } as const satisfies Record<string, Key>;
  return (
    <>
      <p className="dim small key-note">{t("keys_d")}</p>
      {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => <Card key={g} title={t(title[g])}>{GROUPS[g].filter((a) => a !== "show" || keyShell).map((a) => <Row key={a} title={t(KEY_NAME[a])} sub={a === "talk" ? t("ka_talk_d") : undefined}><KeyPick a={a} /></Row>)}
        {g === "app" && ([["k_edit", ["↑"]], ["k_close", ["Esc"]], ["k_find", ["/"]]] as [Key, string[]][]).map(([k, x]) => <Row key={k} title={t(k)}><span className="caps fixed">{x.map((y) => <kbd key={y}>{y}</kbd>)}</span></Row>)}</Card>)}
      <Outside />
    </>
  );
}
