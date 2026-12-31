// This browser's own key (server side: device-key.js). It is made here once, kept in IndexedDB "dialog-key" and marked as
// not exportable: pages can sign with it, nobody can read it out. The server ties every sign-in to it, so a copied cookie
// is useless elsewhere. Loaded first, by both designs and by the service worker; it wraps fetch, so nothing else has to know.
(() => {
  const S = self, page = typeof window !== "undefined", real = S.fetch.bind(S); if (S.DialogKey) return;
  const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const can = !!(S.crypto && crypto.subtle && S.indexedDB);
  const ask = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const open = () => { const r = indexedDB.open("dialog-key", 1); r.onupgradeneeded = () => r.result.createObjectStore("k"); return ask(r); };
  let mine = null;
  // Written first, then read back: a key that can't be kept must never be tied to a sign-in. Two tabs at once: the first one wins.
  const key = () => (mine ||= (async () => {
    const db = await open(); try {
      const get = () => ask(db.transaction("k").objectStore("k").get("key")); let k = await get();
      if (!k) { const p = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]), j = await crypto.subtle.exportKey("jwk", p.publicKey); await ask(db.transaction("k", "readwrite").objectStore("k").add({ priv: p.privateKey, pub: j.x + "." + j.y }, "key")).catch(() => {}); k = await get(); }
      if (!k || !k.priv) throw new Error("no key"); return k;
    } finally { db.close(); }
  })().catch((e) => { mine = null; throw e; }));
  const sign = async (text) => b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, (await key()).priv, new TextEncoder().encode(text)));

  let due = 0, off = 0, running = null, timer = 0;
  try { due = Number(localStorage.getItem("dialog_proof_due")) || 0; off = Number(localStorage.getItem("dialog_proof_off")) || 0; } catch {}
  const keep = () => { try { localStorage.setItem("dialog_proof_due", due); localStorage.setItem("dialog_proof_off", off); } catch {} };
  const token = () => { try { return localStorage.getItem("dialog_token"); } catch { return null; } };
  // true: proven. false: these sign-ins aren't this browser's. Throws when the server can't be reached.
  const prove = () => (running ||= (async () => {
    if (!can) return false; let k; try { k = await key(); } catch { return false; }
    for (let i = 0; i < 2; i++) {
      const t = Date.now() + off, tk = page && token(), r = await real("/api/session/prove", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", ...(tk ? { Authorization: "Bearer " + tk } : {}) }, body: JSON.stringify({ k: k.pub, t, s: await sign("dialog-prove\n" + location.host + "\n" + t), a: page && !!window.Android }) });
      if (r.status >= 500) throw new TypeError("Failed to fetch"); const x = await r.json().catch(() => ({}));
      if (x.clock) { off = x.clock - Date.now(); continue; }   // this device's clock is wrong
      due = x.ok ? Date.now() + x.ttl * 0.75 : 0; keep(); plan(); return !!x.ok;
    }
    return false;
  })().finally(() => { running = null; }));
  // While a page is open the proof never runs out.
  function plan() { if (!page || !due) return; clearTimeout(timer); timer = setTimeout(() => void fresh().catch(() => { timer = setTimeout(plan, 5000); }), Math.max(1000, due - Date.now())); }
  const fresh = async () => { if (due && Date.now() >= due) await prove(); };
  if (page) { for (const e of ["focus", "online", "pageshow"]) addEventListener(e, () => void fresh().catch(() => {})); addEventListener("storage", (e) => { if (e.key === "dialog_proof_due") { due = Number(e.newValue) || 0; plan(); } }); if (due) { if (Date.now() >= due) void fresh().catch(() => {}); else plan(); } }

  S.fetch = async (input, init) => {
    let u; try { u = new URL(typeof input === "string" ? input : input.url || String(input), location.href); } catch { return real(input, init); }
    if (!can || u.origin !== location.origin || !u.pathname.startsWith("/api/")) return real(input, init);
    if (running || (due && Date.now() >= due)) await (running || prove()).catch(() => {});
    const again = input instanceof Request ? input.clone() : input, r = await real(input, init), h = r.headers.get("X-Dialog-Prove");
    if (h === "new") void prove().catch(() => {});
    if (h !== "1" || !(r.status === 401 || (init?.method || again.method || "GET") === "GET")) return r;
    return (await prove()) ? real(again, init) : r;   // no connection right now: an error like any other, not "signed out"
  };
  S.DialogKey = { fresh, prove, answer: (n) => sign("dialog-socket\n" + n) };
})();
