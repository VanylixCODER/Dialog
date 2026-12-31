// All HTTP goes through here. The session is an HttpOnly cookie the page can't read; only the
// native shells (one trusted origin) also carry it as a Bearer token.
import type { AndroidShell, DesktopShell } from "./native";
declare global { interface Window { Android?: AndroidShell; dialogDesktop?: DesktopShell; DialogKey?: { fresh: () => Promise<void>; prove: () => Promise<boolean>; answer: (n: string) => Promise<string> } } }
export const NATIVE = !!(window.Android || window.dialogDesktop) || /DialogApp|Electron/i.test(navigator.userAgent);
let bearer: string | null = NATIVE ? localStorage.getItem("dialog_token") : null;
export const getBearer = () => bearer;
export function setBearer(t: string | null) {
  if (!NATIVE) return;
  bearer = t; if (t) localStorage.setItem("dialog_token", t); else localStorage.removeItem("dialog_token");
}

export class ApiError extends Error {
  code: string; status: number; data: any;
  constructor(code: string, status: number, data: any) { super(code); this.code = code; this.status = status; this.data = data; }
}
let onSignedOut = () => {};
export const whenSignedOut = (f: () => void) => { onSignedOut = f; };

export async function api<T = any>(path: string, body?: unknown, method?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: method || (body === undefined ? "GET" : "POST"), credentials: "same-origin",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(bearer ? { Authorization: "Bearer " + bearer } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new ApiError("network", 0, null); }
  let data: any = null; try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401 && data?.error === "unauth") onSignedOut();
  if (!res.ok || (data && data.ok === false && data.error)) throw new ApiError(String(data?.error || "server_error"), res.status, data);
  return data as T;
}

export type Uploaded = { id: string; type: string; size: number; name: string; media: string };
// Raw bytes over XHR (fetch still has no upload progress). `cancel` aborts it.
export async function uploadPreview(id: string, b: Blob) { try { return (await fetch(`/api/v2/upload/${id}/preview`, { method: "POST", body: b, headers: { "Content-Type": "application/octet-stream", ...(bearer ? { Authorization: "Bearer " + bearer } : {}) } })).ok; } catch { return false; } }
export function upload(file: Blob, o: { name: string; type?: string; voice?: boolean; asFile?: boolean; onProgress?: (p: number) => void }) {
  const xhr = new XMLHttpRequest();
  const q = new URLSearchParams({ name: o.name, type: o.type || file.type || "" });
  if (o.voice) q.set("voice", "1"); if (o.asFile) q.set("file", "1");
  const done = new Promise<Uploaded>((ok, no) => {
    xhr.open("POST", "/api/v2/upload?" + q);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    if (bearer) xhr.setRequestHeader("Authorization", "Bearer " + bearer);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) o.onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let d: any = null; try { d = JSON.parse(xhr.responseText); } catch { /* proxy error page */ }
      xhr.status === 200 && d?.id ? ok(d) : no(new ApiError(d?.error || "save_failed", xhr.status, d));
    };
    xhr.onerror = () => no(new ApiError("network", 0, null));
    xhr.onabort = () => no(new ApiError("aborted", 0, null));
    void Promise.resolve(window.DialogKey?.fresh()).catch(() => {}).then(() => { if (xhr.readyState === 1) xhr.send(file); });
  });
  return { done, cancel: () => xhr.abort() };
}
