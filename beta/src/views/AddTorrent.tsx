import { useEffect, useRef, useState } from "react";
import { Folder, Magnet, Play } from "lucide-react";
import { go } from "../lib/router";
import { useT } from "../lib/i18n";
import { size } from "../lib/format";
import { Sheet, Spinner } from "../ui/ui";
import { toast } from "../lib/store";
import { kindOf } from "../files/open";
import { canWatch, more, torrents, useAdding, watchTorrent, type Adding, type Peek, type TFile } from "../files/torrents";

const shut = () => useAdding.setState({ a: null });
export function AddTorrent() { const a = useAdding((s) => s.a), t = useT(); return <Sheet open={!!a} onClose={shut} title={t(a?.src && "key" in a.src ? "tor_inside" : "tor_add")} className="tor-add">{a && (torrents() ? <Form src={a.src} /> : <Need />)}</Sheet>; }
function Need() { const t = useT(); return <><p><b>{t("tor_need")}</b></p><p className="dim">{t("tor_need_sub")}</p><div className="row end"><a className="btn primary" href="/download" target="_blank" rel="noopener">{t("tor_get")}</a></div></>; }
function Form({ src }: { src?: NonNullable<Adding>["src"] }) {
  const t = useT(), inList = !!src && "key" in src, box = useRef<HTMLInputElement>(null), [magnet, setMagnet] = useState(""), [p, setP] = useState<Peek | null>(() => { const x = src && "key" in src && more.get(src.key); return x ? { key: x.key, name: x.name, size: x.size, files: x.files, have: true, folder: x.folder } : null; }), [busy, setBusy] = useState(false), [bad, setBad] = useState(false), [to, setTo] = useState<{ id: string; path: string } | null>(null), turn = useRef(0);
  const look = async (get: () => Promise<string | ArrayBuffer>) => { const n = ++turn.current; setBusy(true); setBad(false); setP(null); try { const r = await torrents()!.peek(await get()); if (n === turn.current) setP(r); } catch { if (n === turn.current) setBad(true); } if (n === turn.current) setBusy(false); };
  useEffect(() => { if (src && !("key" in src)) void look(() => ("file" in src ? src.file.arrayBuffer() : fetch(src.url).then((r) => { if (!r.ok) throw new Error(); return r.arrayBuffer(); }))); return () => { turn.current++; }; }, []);
  const start = async () => { setBusy(true); try { await torrents()!.add(p!.key, to?.id); shut(); go("/app/downloads"); } catch { setBad(true); setBusy(false); } };
  const [opening, setOpening] = useState(-1), watch = async (i: number) => { setOpening(i); try { await watchTorrent(p!.key, i, p!.files[i].name); } catch { toast({ kind: "error", title: t("tor_bad") }); } setOpening(-1); };
  const playBtn = (f: TFile, i: number) => canWatch(p!.key, f.name) && <button type="button" className="btn small" disabled={opening >= 0} onClick={() => void watch(i)}>{opening === i ? <Spinner /> : <Play size={14} />} {t(kindOf({ name: f.name, mime: "" }) === "audio" ? "play" : "view_watch")}</button>;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (p) { if (!inList) void start(); else shut(); } else if (magnet.trim()) void look(async () => magnet.trim()); }}>
      {!src && !p && <><input className="plain" data-autofocus value={magnet} onChange={(e) => setMagnet(e.target.value)} placeholder={t("tor_ph")} aria-label={t("tor_ph")} spellCheck={false} /><button type="button" className="btn small" style={{ justifySelf: "start" }} onClick={() => box.current?.click()}>{t("tor_file")}</button><input ref={box} type="file" accept=".torrent" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void look(() => f.arrayBuffer()); e.target.value = ""; }} /></>}
      {busy && !p && <p className="tor-wait"><Spinner />{t("tor_reading")}</p>}{bad && <p className="note bad" role="alert">{t("tor_bad")}</p>}
      {p && <><div className="tor-what"><Magnet size={20} /><span><b>{p.name}</b><small>{size(p.size)} · {t("tor_files", { n: p.files.length })}</small></span>{p.files.length === 1 && playBtn(p.files[0], 0)}</div>
        {p.files.length > 1 && <ul className="tor-list">{p.files.slice(0, 500).map((f, i) => <li key={f.path}><span>{f.path.split(/[\\/]/).slice(1).join("/") || f.name}</span><small>{size(f.size) || "0 B"}</small>{playBtn(f, i)}</li>)}</ul>}
        {!inList && <><div className="tor-to"><Folder size={18} /><span><small>{t("tor_to")}</small><b>{to?.path || p.folder}</b></span><button type="button" className="btn small" onClick={async () => { const f = await torrents()!.folder(); if (f) setTo(f); }}>{t("dl_change")}</button></div>
        <p className="dim small">{t("tor_rights")}</p></>}</>}
      <div className="row end" style={{ marginTop: 0 }}><button type="button" className="btn ghost" onClick={shut}>{t(inList ? "close" : "cancel")}</button>{!inList && <button type="submit" className="btn primary" disabled={busy || (!p && !magnet.trim())}>{t(p ? "download" : "open")}</button>}</div>
    </form>
  );
}
