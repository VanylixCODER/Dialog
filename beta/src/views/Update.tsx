// "A new version is there". On Android this opens by itself, unless the phone updates Dialog alone. In the
// computer app it opens from Settings, the tray or the title bar, and once after an update with what's new.
import { Download, RotateCw } from "lucide-react";
import { android, desktop, useDesk, useUpdate } from "../lib/native";
import { useCall } from "../call/state";
import { useT } from "../lib/i18n";
import { Sheet } from "../ui/ui";

export const UpdateAsk = () => (desktop?.update ? <Desk /> : <Phone />);
const Bar = ({ pct }: { pct: number }) => <div className="upd-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}><i style={{ width: pct + "%" }} /></div>;
const Logo = ({ still }: { still?: boolean }) => <img src={still ? "/src/lil_dialog.webp" : "/src/3Dialog.gif"} alt="" width={still ? 84 : 132} height={still ? 84 : 132} />;

function Notes({ text = "" }: { text?: string }) {
  const t = useT(), l = text.split("\n").filter((x) => x.trim()); if (!l.length) return null;
  return <div className="upd-notes" tabIndex={0}><h4>{t("up_whats")}</h4>{l.map((p, i) => <p key={i}>{p.split("**").map((x, j) => (j % 2 ? <b key={j}>{x}</b> : x))}</p>)}</div>;
}
function Phone() {
  const t = useT(), u = useUpdate(), busy = useCall((s) => s.phase !== "idle" || !!s.ring), load = u.state === "downloading", say = u.state === "installing" ? t("up_inst") : u.state === "needperm" ? t("up_perm") : u.state === "error" ? t("up_fail") : t("up_why");
  const shut = () => useUpdate.setState({ ask: false });
  return (
    <Sheet open={u.ask && !!u.version && !busy} onClose={shut} title={t("up_new", { v: u.version })} className="ask upd">
      <Logo />
      <p role="status">{load ? t("up_down", { n: u.pct }) : say}</p>{load && <Bar pct={u.pct} />}<Notes text={u.notes} />
      <div className="row"><button type="button" className="btn ghost" onClick={shut}>{t("not_now")}</button><button type="button" data-autofocus className="btn primary" disabled={load || u.state === "installing"} onClick={() => android?.installUpdate?.(u.apk)}><Download size={17} />{t("update_now")}</button></div>
    </Sheet>
  );
}

const mb = (n = 0) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
function Desk() {
  const t = useT(), { s, open } = useDesk(), call = useCall((c) => c.phase !== "idle" || !!c.ring), p = s.phase, news = ["loading", "ready", "manual", "done"].includes(p);
  const shut = () => { useDesk.setState({ open: false }); if (p === "done") { desktop!.update!.act("seen"); useDesk.setState({ s: { phase: "idle" } }); } };
  const say = { idle: "", checking: t("up_check"), loading: t("up_back"), ready: t(s.ask ? "up_pass" : "up_ready"), manual: t("up_manual"), latest: t("version", { v: s.v || "" }), failed: t("up_off"), flatpak: t("up_flat"), done: "" }[p];
  return (
    <Sheet open={open && p !== "idle" && !(p === "done" && call)} onClose={shut} title={p === "done" ? t("up_done", { v: s.v || "" }) : news ? t("up_new", { v: s.v || "" }) : t(p === "latest" ? "up_latest" : "check_update")} className="ask upd upd-desk">
      <div className="upd-head"><Logo still={p !== "checking" && p !== "loading"} /></div>
      {say && <p role="status">{say}</p>}
      {p === "loading" && <><Bar pct={s.pct || 0} /><p className="upd-num"><span>{s.pct || 0} %</span>{!!s.total && <span>{mb(s.done)} / {mb(s.total)} MB</span>}{!!s.speed && <span>{mb(s.speed)} MB/s</span>}</p></>}
      {news && <Notes text={s.notes} />}
      <div className="row">
        {p === "ready" || p === "manual" ? <><button type="button" className="btn ghost" onClick={shut}>{t("not_now")}</button>
          {p === "ready" ? <button type="button" data-autofocus className="btn primary" disabled={call} title={call ? t("on_call") : undefined} onClick={() => desktop!.update!.act("install")}><RotateCw size={17} />{t(s.ask ? "up_install" : "up_restart")}</button> : <button type="button" data-autofocus className="btn primary" onClick={() => { desktop!.update!.act("site"); shut(); }}><Download size={17} />{t("download")}</button>}</>
          : <button type="button" data-autofocus className={p === "loading" || p === "checking" ? "btn" : "btn primary"} onClick={shut}>{t("close")}</button>}
      </div>
    </Sheet>
  );
}
