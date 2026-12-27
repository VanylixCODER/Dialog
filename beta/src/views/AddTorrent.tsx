import { useEffect, useRef, useState } from "react";
import { Folder, Magnet } from "lucide-react";
import { go } from "../lib/router";
import { useT } from "../lib/i18n";
import { size } from "../lib/format";
import { Sheet, Spinner } from "../ui/ui";
import { torrents, useAdding, type Peek } from "../files/torrents";

const shut = () => useAdding.setState({ a: null });
export function AddTorrent() { const a = useAdding((s) => s.a), t = useT(); return <Sheet open={!!a} onClose={shut} title={t("tor_add")} className="tor-add">{a && (torrents() ? <Form src={a.src} /> : <Need />)}</Sheet>; }
function Need() { const t = useT(); return <><p><b>{t("tor_need")}</b></p><p className="dim">{t("tor_need_sub")}</p><div className="row end"><a className="btn primary" href="/download" target="_blank" rel="noopener">{t("tor_get")}</a></div></>; }
function Form({ src }: { src?: { url: string } | { file: File } }) {
  const t = useT(), box = useRef<HTMLInputElement>(null), [magnet, setMagnet] = useState(""), [p, setP] = useState<Peek | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState(false), [to, setTo] = useState<{ id: string; path: string } | null>(null), turn = useRef(0);
  const look = async (get: () => Promise<string | ArrayBuffer>) => { const n = ++turn.current; setBusy(true); setBad(false); setP(null); try { const r = await torrents()!.peek(await get()); if (n === turn.current) setP(r); } catch { if (n === turn.current) setBad(true); } if (n === turn.current) setBusy(false); };
  useEffect(() => { if (src) void look(() => ("file" in src ? src.file.arrayBuffer() : fetch(src.url).then((r) => { if (!r.ok) throw new Error(); return r.arrayBuffer(); }))); return () => { turn.current++; }; }, []);
  const start = async () => { setBusy(true); try { await torrents()!.add(p!.key, to?.id); shut(); go("/app/downloads"); } catch { setBad(true); setBusy(false); } };
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (p) void start(); else if (magnet.trim()) void look(async () => magnet.trim()); }}>
      {!src && !p && <><input className="plain" data-autofocus value={magnet} onChange={(e) => setMagnet(e.target.value)} placeholder={t("tor_ph")} aria-label={t("tor_ph")} spellCheck={false} /><button type="button" className="btn small" style={{ justifySelf: "start" }} onClick={() => box.current?.click()}>{t("tor_file")}</button><input ref={box} type="file" accept=".torrent" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void look(() => f.arrayBuffer()); e.target.value = ""; }} /></>}
      {busy && !p && <p className="tor-wait"><Spinner />{t("tor_reading")}</p>}{bad && <p className="note bad" role="alert">{t("tor_bad")}</p>}
      {p && <><div className="tor-what"><Magnet size={20} /><span><b>{p.name}</b><small>{size(p.size)} · {t("tor_files", { n: p.files.length })}</small></span></div>
        {p.files.length > 1 && <ul className="tor-list">{p.files.slice(0, 200).map((f) => <li key={f.path}><span>{f.path.split(/[\\/]/).slice(1).join("/") || f.name}</span><small>{size(f.size) || "0 B"}</small></li>)}</ul>}
        <div className="tor-to"><Folder size={18} /><span><small>{t("tor_to")}</small><b>{to?.path || p.folder}</b></span><button type="button" className="btn small" onClick={async () => { const f = await torrents()!.folder(); if (f) setTo(f); }}>{t("dl_change")}</button></div>
        <p className="dim small">{t("tor_rights")}</p></>}
      <div className="row end" style={{ marginTop: 0 }}><button type="button" className="btn ghost" onClick={shut}>{t("cancel")}</button><button type="submit" className="btn primary" disabled={busy || (!p && !magnet.trim())}>{t(p ? "download" : "open")}</button></div>
    </form>
  );
}
