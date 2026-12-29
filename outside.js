// What other services say about a link or a game: Spotify and YouTube links in chats, and the games friends play.
// The server asks, so the services see the server and not the reader. A device talks to Spotify or YouTube only once
// somebody presses play there. Used by mountV2 (v2.js); the privacy page names each service.
const KEY = /^(?:sp:(track|album|playlist|episode|show|artist):([A-Za-z0-9]{22})|sl:([A-Za-z0-9]{6,20})|yt:v:([\w-]{11})|yt:l:((?:PL|OL|RD|UU|FL|LL|VL)[\w-]{8,64}))$/;
const PIC = /^https:\/\/(?:i\.scdn\.co|mosaic\.scdn\.co|image-cdn-[a-z]{2,4}\.spotifycdn\.com|i\.ytimg\.com)\/[\w\-./]{5,300}$/;
const UA = { "User-Agent": "Mozilla/5.0 (compatible; DialogBot/1.0)" };
// Steam's names for our languages; without one Steam answers in English.
const STEAM_LANG = { ru: "russian", de: "german", es: "spanish", fr: "french", it: "italian", ja: "japanese", ko: "koreana", nl: "dutch", pl: "polish", "pt-BR": "brazilian", ro: "romanian", tr: "turkish", uk: "ukrainian", vi: "vietnamese", "zh-CN": "schinese", id: "indonesian", ar: "arabic" };
const WIKI = { "pt-BR": "pt", "zh-CN": "zh" }, LANGS = new Set(["en", "ru", "de", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt-BR", "ro", "tr", "uk", "vi", "zh-CN", "id", "ar", "hy", "he", "hi", "fa"]);

const words = (s) => String(s || "").replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
const cut = (s, n) => { s = words(s); if (s.length <= n) return s; const c = s.slice(0, n), at = Math.max(c.lastIndexOf(" "), n - 30); return c.slice(0, at).replace(/[\s,;:.]+$/, "") + "…"; };
// The whole sentences that fit, or as many words as do.
const whole = (s, n, lang) => { s = words(s); if (s.length <= n) return s; let o = ""; for (const x of new Intl.Segmenter(lang, { granularity: "sentence" }).segment(s)) { if ((o + x.segment).trimEnd().length > n) break; o += x.segment; } return o.trim() || cut(s, n); };
const same = (s) => words(s).normalize("NFKD").toLowerCase().replace(/[™®©]/g, "").replace(/[^\p{L}\p{N}]+/gu, "");

// Remembers answers, and lets everybody who asks at the same moment share one question.
function memory(max, ttl) {
  const m = new Map();
  return { has: (k) => (m.get(k)?.till || 0) > Date.now(), get(k, ask) {
    const h = m.get(k); if (h && h.till > Date.now()) return h.p; m.delete(k); if (m.size >= max) m.delete(m.keys().next().value);
    const e = { till: Date.now() + ttl, p: ask().catch(() => { e.till = Date.now() + 60e3; return null; }) }; m.set(k, e);
    void e.p.then((v) => { if (!v) e.till = Math.min(e.till, Date.now() + 3600e3); }); return e.p;   // "nothing" is asked again in an hour
  } };
}

export function mountOutside(route, d) {
  const get = async (url) => { const r = await d.safeFetch(url, { signal: AbortSignal.timeout(7000), headers: UA }); if (!r?.ok) { void r?.body?.cancel?.().catch(() => {}); if (r && [400, 401, 403, 404].includes(r.status)) return null; throw new Error("answer " + r?.status); } return r; };
  const json = async (url) => { const r = await get(url); return r ? r.json() : null; };
  const head = async (r, max) => { let s = ""; const t = new TextDecoder(); if (r) for await (const c of r.body) { s += t.decode(c, { stream: true }); if (s.length > max) break; } return s; };
  // How many new questions one person may cause in a minute.
  const asked = new Map(); setInterval(() => asked.clear(), 60e3).unref(); const may = (me) => { const n = (asked.get(me.login) || 0) + 1; asked.set(me.login, n); return n <= 90; };

  // ---------- links to music and videos ----------
  const embeds = memory(2000, 864e5);
  const pic = (u) => (PIC.test(String(u || "").split("?")[0]) ? "/api/v2/embed-pic?u=" + encodeURIComponent(String(u).split("?")[0]) : "");
  async function embed(key) {
    const [, kind, id, short, video, list] = KEY.exec(key);
    if (short) {   // spotify.link/…, what a phone shares: its page names the real one
      const m = /open\.spotify\.com(?:%2F|\/)(?:intl-\w+(?:%2F|\/))?(track|album|playlist|episode|show|artist)(?:%2F|\/)([A-Za-z0-9]{22})/.exec(await head(await get("https://spotify.link/" + short), 400e3)); return m ? embed(`sp:${m[1]}:${m[2]}`) : null;
    }
    if (kind) {
      const url = `https://open.spotify.com/${kind}/${id}`, [o, page] = await Promise.all([json("https://open.spotify.com/oembed?url=" + encodeURIComponent(url)), ["track", "album", "episode"].includes(kind) ? get(url).then((r) => head(r, 60e3)).catch(() => "") : ""]); if (!o?.title) return null;
      const by = words((/<meta property="og:description" content="([^"]*)"/.exec(page) || [])[1]).split(" · ")[0];
      return { key, title: cut(o.title, 160), by: cut(by, 100), pic: pic(o.thumbnail_url) };
    }
    const o = await json("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(video ? "https://www.youtube.com/watch?v=" + video : "https://www.youtube.com/playlist?list=" + list)); if (!o?.title) return null;
    return { key, title: cut(o.title, 160), by: cut(String(o.author_name || "").replace(/ - Topic$/, ""), 100), pic: pic(o.thumbnail_url) };
  }
  route("get", "/api/v2/embed", async (req, res, me) => {
    const key = String(req.query.key || ""); if (!KEY.test(key)) return res.status(400).json({ error: "bad_link" });
    if (!embeds.has(key) && !may(me)) return res.status(429).json({ error: "slow_down" });
    res.json((await embeds.get(key, () => embed(key))) || {});
  });
  route("get", "/api/v2/embed-pic", async (req, res) => {
    const u = String(req.query.u || ""); if (!PIC.test(u) || u.includes("..")) return res.status(400).end();
    const r = await get(u).catch(() => null), type = r?.headers.get("content-type") || ""; if (!r || !/^image\/(jpeg|png|webp)$/.test(type)) { void r?.body?.cancel().catch(() => {}); return res.status(404).end(); }
    const l = []; let n = 0; for await (const c of r.body) { if ((n += c.length) > 2e6) return res.status(404).end(); l.push(c); }
    res.set({ "Content-Type": type, "Cache-Control": "private, max-age=604800", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" }).end(Buffer.concat(l));
  });

  // ---------- games ----------
  // In Steam: what Steam says and its number, so the game can be opened there. Not in Steam: two sentences from Wikipedia.
  const games = memory(3000, 14 * 864e5), numbers = memory(3000, 7 * 864e5);
  const onSteam = (name) => numbers.get(same(name), async () => { const j = await json(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(name)}&l=english&cc=US`), hit = (j?.items || []).find((x) => x.type === "app" && same(x.name) === same(name)); return hit ? { id: hit.id } : null; });
  async function fromSteam(id, lang) {
    const o = (await json(`https://store.steampowered.com/api/appdetails?appids=${id}&l=${STEAM_LANG[lang] || "english"}`))?.[id]; if (!o?.success || o.data?.type !== "game") return null;
    return { steam: Number(id), text: whole(o.data.short_description, 280, lang), free: !!o.data.is_free, from: "Steam" };
  }
  // Wikipedia asks for one question at a time, and says so with a 429.
  let line = Promise.resolve(); const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const slowly = (f) => { const p = line.then(async () => { try { return await f(); } catch { await nap(3000); return f(); } }); line = p.catch(() => {}).then(() => nap(500)); return p; };
  async function fromWiki(name, lang) {
    const ask = (l, t, more = "") => slowly(() => json(`https://${l}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=extracts%7Cdescription%7Clanglinks&exintro=1&explaintext=1${more}&titles=${encodeURIComponent(t)}`)).then((j) => j?.query?.pages?.[0]);
    const l = WIKI[lang] || lang, game = (p) => p && !p.missing && /\bgame|\bgaming/i.test(p.description || "");
    let p = await ask("en", name, "&lllang=" + l); if (!game(p)) p = await ask("en", name + " (video game)", "&lllang=" + l); if (!game(p)) return null;
    const own = l !== "en" && p.langlinks?.[0]?.title ? await ask(l, p.langlinks[0].title).catch(() => null) : null;
    return { text: whole(words(own?.extract || p.extract).replace(/^(.{1,80}?)\s*\([^)]*\)/, "$1"), 280, own ? lang : "en"), from: "Wikipedia" };   // without "(how it is pronounced)"
  }
  route("get", "/api/v2/game", async (req, res, me) => {
    const name = words(req.query.name).slice(0, 64), given = Number(req.query.steam), steam = Number.isInteger(given) && given > 0 && given < 4294967296 ? given : 0, lang = LANGS.has(req.query.lang) ? req.query.lang : "en"; if (!name && !steam) return res.status(400).json({ error: "bad_game" });
    const key = `${lang} ${steam || same(name)}`; if (!games.has(key) && !may(me)) return res.status(429).json({ error: "slow_down" });
    res.json((await games.get(key, async () => { const id = steam || (await onSteam(name))?.id, s = id ? await fromSteam(id, lang) : null; return s || (name ? fromWiki(name, lang) : null); })) || {});
  });
}
