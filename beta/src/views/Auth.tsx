import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { api, ApiError } from "../lib/api";
import { errText, useT, type Key } from "../lib/i18n";
import { LangPicker } from "../ui/LangPicker";
import { go, useRoute } from "../lib/router";
import { accounts, signedIn, switchAccount } from "../lib/store";
import { Avatar, useMedia } from "../ui/ui";
import { currentTheme, doorTheme, leaveDoor, THEMES } from "../lib/theme";
import { Terminal, type TermRow } from "./Terminal";
import { Field } from "../bencho/Field";
import { Code } from "../bencho/Code";

const FIELD: Record<string, string> = { bad_login: "login", login_taken: "login", pass_short: "password", bad_email: "email", email_taken: "email", password_mismatch: "again" };
export function Auth() {
  const t = useT(), r = useRoute(), mode = r.view === "auth" ? r.mode : "login", next = r.view === "auth" ? r.next : "";
  const [f, setF] = useState<Record<string, string>>({}), [err, setErr] = useState<{ code: string; at?: string } | null>(null), [busy, setBusy] = useState(false), [code, setCode] = useState(0), [sent, setSent] = useState(false), [accs, setAccs] = useState(accounts);
  const to = (m: string) => { setErr(null); setSent(false); setCode(0); go(`/app/${m}${next ? "?next=" + encodeURIComponent(next) : ""}`, { replace: true }); };
  const field = (k: string, label: Key, p: object = {}) => <Field label={t(label)} name={k} value={f[k] || ""} required onChange={(e) => { setF({ ...f, [k]: e.target.value }); if (err?.at === k) setErr(null); }} error={err?.at === k ? text(err.code) : undefined} {...p} />;
  const text = (c: string) => { const [k, v] = c.split(/:(.*)/s); const s = k === "password_mismatch" ? t("password_mismatch") : errText(k); return v && k === "account_banned" ? `${s}: ${v}` : v && k === "report_banned" ? `${s} (${new Date(Number(v)).toLocaleString()})` : s; };

  async function submit(e?: FormEvent, otp?: string) {
    e?.preventDefault(); if (busy) return; setErr(null);
    if (mode === "signup" && f.password !== f.again) return setErr({ code: "password_mismatch", at: "again" });
    setBusy(true);
    try {
      if (mode === "forgot") { await api("/api/forgot", { email: f.email }); setSent(true); return; }
      const res = mode === "signup" ? await api("/api/register", { login: (f.login || "").trim().toLowerCase(), name: f.name, email: f.email, password: f.password }) : await api("/api/login", { login: (f.login || "").trim().toLowerCase(), password: f.password, code: otp });
      await signedIn(res.token, next);
    } catch (x) {
      const c = x instanceof ApiError ? x.code : "server_error";
      if (c === "totp_required") setCode(1); else if (c === "totp_invalid") { setCode((n) => n + 1); setErr({ code: c }); } else setErr({ code: c, at: mode === "signup" ? FIELD[c] : undefined });
    } finally { setBusy(false); }
  }
  const wide = useMedia("(min-width: 1000px) and (min-height: 560px)"), row = (k: string, label: Key, mask?: boolean): TermRow => ({ k, label: t(label), mask });
  const rows = mode === "signup" ? [row("name", "display_name"), row("login", "username"), row("email", "email"), row("password", "password", true), row("again", "password_again", true)] : mode === "forgot" ? [row("email", "email")] : [row("login", "username"), row("password", "password", true)];
  const title = code ? t("code_title") : mode === "signup" ? t("reg_title") : mode === "forgot" ? t("forgot") : t("auth_title");
  return (
    <div className="auth">
      <div className="auth-top"><ThemeTabs /><LangPicker className="auth-lang" /></div>
      <div className="auth-stage">
      <div className="auth-card">
        <img src="/src/lil_dialog.webp" alt="Dialog" width={64} height={64} />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={code ? "code" : mode} initial={{ opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -18 }} transition={{ duration: 0.16 }}>
            <h1>{title}</h1><p className="dim">{code ? t("code_sub") : next ? t("link_wait") : t("auth_sub")}</p>
            {code ? <Code label={t("code_title")} busy={busy} wrong={code > 1 ? code : 0} onDone={(c) => void submit(undefined, c)} /> : sent ? <p className="note ok">{t("forgot_done")}</p> : (
              <form onSubmit={submit} noValidate={false}>
                {mode === "signup" && field("name", "display_name", { maxLength: 32, autoComplete: "name", autoFocus: true })}
                {mode !== "forgot" && field("login", mode === "login" ? "login_ph" : "username", { autoComplete: "username", autoCapitalize: "none", spellCheck: false, maxLength: mode === "login" ? 190 : 24, autoFocus: mode === "login" })}
                {mode !== "login" && field("email", "email", { type: "email", autoComplete: "email", maxLength: 190, autoFocus: mode === "forgot" })}
                {mode !== "forgot" && field("password", "password", { type: "password", autoComplete: mode === "login" ? "current-password" : "new-password" })}
                {mode === "signup" && field("again", "password_again", { type: "password", autoComplete: "new-password" })}
                {err && !err.at && <p className="note bad" role="alert">{text(err.code)}</p>}
                {mode === "signup" && <p className="auth-agree">{t("signup_agree").split(/(\{\w+\})/).map((x, i) => x === "{terms}" ? <a key={i} href="/terms" target="_blank" rel="noopener">{t("l_terms")}</a> : x === "{privacy}" ? <a key={i} href="/privacy" target="_blank" rel="noopener">{t("l_privacy")}</a> : x)}</p>}
                <button className="btn primary big" disabled={busy}>{busy ? <span className="spin" /> : t(mode === "signup" ? "sign_up" : mode === "forgot" ? "forgot_send" : "sign_in")}</button>
              </form>
            )}
            {!!code && err && <p className="note bad" role="alert">{text(err.code)}</p>}
            {mode === "login" && !code && accs.length > 0 && <div className="auth-accs">{accs.map((a) => <button key={a.login} type="button" className="chip" onClick={async () => { if (!(await switchAccount(a.login))) { setAccs(accounts()); setF({ ...f, login: a.login }); } }}><Avatar login={a.login} name={a.name} size={24} />{a.name}</button>)}</div>}
            <div className="auth-links">
              {mode === "login" && !code && <><button type="button" onClick={() => to("forgot")}>{t("forgot")}</button><span>{t("no_account")} <button type="button" onClick={() => to("signup")}>{t("sign_up")}</button></span></>}
              {mode === "signup" && <span>{t("have_account")} <button type="button" onClick={() => to("login")}>{t("sign_in")}</button></span>}
              {(mode === "forgot" || !!code) && <button type="button" onClick={() => to("login")}>{t("back_to_login")}</button>}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
      {wide && <Terminal cmd={code ? "verify" : mode === "signup" ? "signup" : mode === "forgot" ? "recover" : "login"} rows={code || sent ? [] : rows} f={f} set={(k, v) => { setF((x) => ({ ...x, [k]: v })); if (err?.at === k) setErr(null); }} enter={() => document.querySelector<HTMLFormElement>(".auth-card form")?.requestSubmit()} log={err ? text(err.code) : busy ? t("loading") : sent ? t("forgot_done") : code ? t("code_sub") : ""} bad={!!err} />}
      </div>
    </div>
  );
}
// Only the built-in themes: a theme of one's own belongs to the account behind this page.
function ThemeTabs() {
  const t = useT(), [cur, setCur] = useState(currentTheme);
  useLayoutEffect(() => { doorTheme(); setCur(currentTheme()); return leaveDoor; }, []);
  useEffect(() => { const o = new MutationObserver(() => setCur(currentTheme())); o.observe(document.body, { attributes: true, attributeFilter: ["data-theme"] }); return () => o.disconnect(); }, []);
  return <div className="auth-themes" role="radiogroup" aria-label={t("theme")}>{THEMES.map((x) => <button key={x.key} type="button" role="radio" aria-checked={cur === x.key} aria-label={t(x.name)} title={t(x.name)} onClick={() => doorTheme(x.key)}><i style={{ background: `linear-gradient(135deg, ${x.swatch[0]} 50%, ${x.swatch[1]} 50%)` }} /><span>{t(x.name)}</span></button>)}</div>;
}
