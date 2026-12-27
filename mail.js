// Transactional email via Resend (https://resend.com), using the plain REST API
// (no SDK needed — Node 18+ global fetch). Guarded by RESEND_API_KEY: if it's
// unset, sending is a no-op so registration keeps working before mail is wired.
const KEY = process.env.RESEND_API_KEY || "";
const FROM = process.env.MAIL_FROM || "Dialog <noreply@dialogmsg.xyz>";

export const mailEnabled = () => !!KEY;

async function send(to, { subject, html, text }) {
  if (!KEY) { console.warn("[mail] RESEND_API_KEY unset — skipping email to", to); return { skipped: true }; }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to: [to], subject, html, text })
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error("Resend " + res.status + ": " + body.slice(0, 300));
  }
  return res.json();
}

// The letters. Tables and inline styles, because mail programs ignore most CSS.
const C = { page: "#060a08", card: "#0d1410", line: "#1f2d25", text: "#ecf4ef", muted: "#a9bbb0", dim: "#84978c", accent: "#00ff5a", onAccent: "#00240d", link: "#3df58a" };
const FONT = "Geist,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SITE = "https://dialogmsg.xyz";
const IMG = SITE + "/src/mail";   // PNG and JPEG on purpose: some mail programs can't show WebP
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const p = (html, style = "") => `<p style="margin:0 0 24px;font-size:16px;line-height:1.55;color:${C.muted};${style}">${html}</p>`;
const button = (text, url) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.accent}" style="border-radius:999px;background:${C.accent}"><a href="${url}" style="display:inline-block;padding:15px 30px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:700;color:${C.onAccent};text-decoration:none;border-radius:999px;white-space:nowrap">${text}</a></td></tr></table>`;
const row = (title, text) => `<tr><td style="padding:0 0 18px;font-size:15px;line-height:1.5;color:${C.muted}"><strong style="display:block;font-size:16px;color:${C.text}">${title}</strong>${text}</td></tr>`;

function letter({ preview, title, body, foot }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>${title}</title>
<style>:root{color-scheme:dark}body{margin:0}a{color:${C.link}}@media(max-width:520px){.pad{padding:28px 22px 26px!important}.h{font-size:25px!important}.side{padding-left:18px!important;padding-right:18px!important}}</style></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.page}">${preview}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};font-family:${FONT}"><tr><td align="center" style="padding:32px 12px 40px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;text-align:left">
<tr><td class="side" style="padding:0 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle"><a href="${SITE}" style="text-decoration:none;color:${C.link};font-size:22px;font-weight:700"><img src="${IMG}/logo.png" width="132" height="57" alt="Dialog" style="display:block;border:0"></a></td>
<td valign="bottom" align="right"><img src="${IMG}/buddy.png" width="88" alt="" style="display:block;border:0"></td></tr></table></td></tr>
<tr><td class="pad" bgcolor="${C.card}" style="padding:36px 32px 32px;background:${C.card};border:1px solid ${C.line};border-radius:18px">
<h1 class="h" style="margin:0 0 12px;font-size:28px;line-height:1.2;letter-spacing:-.02em;font-weight:700;color:${C.text}">${title}</h1>
${body}
</td></tr>
<tr><td class="side" style="padding:22px 32px 0;font-size:13px;line-height:1.55;color:${C.dim}">${foot}<br><br><a href="${SITE}" style="color:${C.dim}">dialogmsg.xyz</a> &nbsp; <a href="${SITE}/help" style="color:${C.dim}">Help</a> &nbsp; <a href="${SITE}/privacy" style="color:${C.dim}">Privacy</a></td></tr>
</table></td></tr></table></body></html>`;
}

const linkBelow = (link) => `<p style="margin:26px 0 0;font-size:13px;line-height:1.5;color:${C.dim}">Button not working? Open this link:<br><a href="${link}" style="color:${C.link};word-break:break-all">${link}</a></p>`;

export const verifyLetter = (name, link) => ({
  subject: "Confirm your email for Dialog",
  text: `Hi ${name}, open this link to confirm your email address:\n${link}\n\nThe link works for 24 hours. If you didn't create a Dialog account, you can ignore this email.`,
  html: letter({ title: "Confirm your email", preview: "One tap and your address is confirmed.",
    body: p(`Hi ${esc(name)}, press the button to confirm this address. If you ever forget your password, this is where we'll send the reset link.`) + button("Confirm email", link) + linkBelow(link),
    foot: "The link works for 24 hours. If you didn't create a Dialog account, you can ignore this email." })
});
export const resetLetter = (name, link) => ({
  subject: "Reset your Dialog password",
  text: `Hi ${name}, someone asked to reset the password of your Dialog account. If that was you, choose a new one here:\n${link}\n\nThe link works for 1 hour. If you didn't ask for this, ignore this email and your password stays the same.`,
  html: letter({ title: "Choose a new password", preview: "The link works for 1 hour.",
    body: p(`Hi ${esc(name)}, someone asked to reset the password of your Dialog account. If that was you, choose a new one here.`) + button("Reset password", link) + linkBelow(link),
    foot: "The link works for 1 hour. If you didn't ask for this, ignore this email and your password stays the same." })
});
export const welcomeLetter = (name) => ({
  subject: "Welcome to Dialog",
  text: `Welcome, ${name}. Your Dialog account is ready.\n\nOpen Dialog: ${SITE}/app\nGet the app: ${SITE}/download\n\nYou got this email because someone signed up for Dialog with this address.`,
  html: letter({ title: `Welcome, ${esc(name)}`, preview: "Your account is ready.",
    body: p("Your account is ready. Find your friends by their username, or send them an invite link.") + button("Open Dialog", SITE + "/app") +
      `<img src="${IMG}/call.jpg" width="494" alt="A group call in Dialog with a shared screen" style="display:block;width:100%;height:auto;border:0;border-radius:12px;margin:30px 0 26px">` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">` +
      row("Call the whole group", "Voice, video and screen sharing, right from the chat.") +
      row("Send big files", "Anything over 75 MB goes from your device to theirs and is never stored on our server.") +
      row("Take it with you", `Works in the browser, or <a href="${SITE}/download" style="color:${C.link}">get the app</a> for Windows, macOS, Linux and Android.`) + `</table>` +
      `<p style="margin:6px 0 0;font-size:15px;line-height:1.5;color:${C.muted}">Stuck? Press <strong style="color:${C.text}">Ctrl+B</strong> in Dialog and ask Buddy, the green one up there.</p>`,
    foot: "You got this email because someone signed up for Dialog with this address." })
});

export const sendVerifyEmail = (to, name, link) => send(to, verifyLetter(name, link));
export const sendResetEmail = (to, name, link) => send(to, resetLetter(name, link));
export const sendWelcomeEmail = (to, name) => send(to, welcomeLetter(name));
