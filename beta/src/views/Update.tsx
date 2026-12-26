// Android: "a new version is there", right after the app opens. Phones that update by themselves
// (Android 12+, once allowed) never see it. The desktop app does this in its own start window.
import { Download } from "lucide-react";
import { android, useUpdate } from "../lib/native";
import { useCall } from "../call/state";
import { useT } from "../lib/i18n";
import { Sheet } from "../ui/ui";

export function UpdateAsk() {
  const t = useT(), u = useUpdate(), busy = useCall((s) => s.phase !== "idle" || !!s.ring), load = u.state === "downloading", say = u.state === "installing" ? t("up_inst") : u.state === "needperm" ? t("up_perm") : u.state === "error" ? t("up_fail") : t("up_why");
  const shut = () => useUpdate.setState({ ask: false });
  return (
    <Sheet open={u.ask && !!u.version && !busy} onClose={shut} title={t("up_new", { v: u.version })} className="ask upd">
      <img src="/src/3Dialog.gif" alt="" width={132} height={132} />
      <p role="status">{load ? t("up_down", { n: u.pct }) : say}</p>{load && <div className="upd-bar"><i style={{ width: u.pct + "%" }} /></div>}
      <div className="row"><button type="button" className="btn ghost" onClick={shut}>{t("not_now")}</button><button type="button" data-autofocus className="btn primary" disabled={load || u.state === "installing"} onClick={() => android?.installUpdate?.(u.apk)}><Download size={17} />{t("update_now")}</button></div>
    </Sheet>
  );
}
