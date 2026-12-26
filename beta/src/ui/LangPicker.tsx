import { Languages } from "lucide-react";
import { getLang, LANGS, setLang, useT, type Lang } from "../lib/i18n";
import { cx } from "./ui";

export function LangPicker({ className }: { className?: string }) {
  const t = useT();
  return (
    <label className={cx("pick", className)}>
      <Languages size={17} aria-hidden="true" />
      <select aria-label={t("language")} value={getLang()} onChange={(e) => void setLang(e.target.value as Lang)}>
        {Object.entries(LANGS).map(([k, n]) => <option key={k} value={k} lang={k}>{n}</option>)}
      </select>
    </label>
  );
}
