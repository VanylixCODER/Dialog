/* ============================================================================
   Languages of the public site (landing, downloads, invite, reset, Dial OS).
   Text is public/locales/<code>.json: English is the source, General Translation's
   CLI can fill the rest (`npm run i18n:translate`), `npm run i18n:check` compares them.

   Load it in <head>, before anything visible: it picks the language and starts
   loading the text right away.
     <span class="lang-pick" id="langPick"></span>       the picker mounts here
     <h1 data-t="hL1"></h1>                              textContent
     <ul data-t-html="roadS"></ul>                       innerHTML
     DialogI18n.init("landing", (lang, dict) => {})      a section of the files, plus "common"
     DialogI18n.init({ en: {…}, ru: {…} }, …)            a page with its own text (Dial OS)

   Language: what somebody picked here or in the app, else the browser's own.
   ========================================================================= */
window.DialogI18n = (function () {
  var LANGS = { en: "English", ru: "Русский", hy: "Հայերեն", es: "Español", fr: "Français", de: "Deutsch", "pt-BR": "Português (Brasil)", it: "Italiano", pl: "Polski", tr: "Türkçe", uk: "Українська", nl: "Nederlands", ro: "Română", id: "Bahasa Indonesia", vi: "Tiếng Việt", hi: "हिन्दी", "zh-CN": "简体中文", ja: "日本語", ko: "한국어", ar: "العربية", he: "עברית", fa: "فارسی" };
  var side = function (l) { return /^(ar|he|fa)$/.test(l) ? "rtl" : "ltr"; };   // written from right to left: the page is mirrored
  var root = document.documentElement, files = {}, get = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };

  function browser() {
    var want = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || "en"];
    for (var i = 0; i < want.length; i++) { var w = want[i].split("-")[0].toLowerCase(); w = { iw: "he", in: "id" }[w] || w; for (var l in LANGS) if (l.split("-")[0] === w) return l; }
    return "en";
  }
  function pick() {
    var own = get("dialog_beta_lang"), old = get("dialog_lang"), b = browser(); if (LANGS[own]) return own;
    // This site used to write "en" for everybody without Russian, so on its own that says nothing.
    if (LANGS[old] && !(old === "en" && b !== "en" && b !== "ru")) return old;
    return b;
  }
  function load(l) {
    return files[l] = files[l] || fetch("/locales/" + l + ".json").then(function (r) { if (!r.ok) throw r.status; return r.json(); }).catch(function (e) { delete files[l]; throw e; });
  }
  function save(l) { try { localStorage.setItem("dialog_beta_lang", l); if (l === "en" || l === "ru") localStorage.setItem("dialog_lang", l); } catch (e) { /* private mode */ } }

  var lang = pick(), show = function () { root.classList.remove("wait"); };
  root.lang = lang; root.dir = side(lang); load(lang).catch(function () {});
  // The page is written in English: another language stays hidden until its text is in, but never for long.
  if (lang !== "en") { root.classList.add("wait"); setTimeout(show, 1500); }

  function init(source, onApply) {
    var box = document.getElementById("langPick"), inline = typeof source === "object", known = inline ? source : LANGS, sel, code, turn = 0;
    if (box) {
      box.innerHTML = '<b aria-hidden="true"></b><svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg><select aria-label="Language"></select>';
      sel = box.querySelector("select"); code = box.querySelector("b");
      for (var l in LANGS) if (known[l]) sel.add(new Option(LANGS[l], l));
      sel.onchange = function () { choose(sel.value); };
    }
    function put(l, dict) {
      lang = root.lang = l; root.dir = side(l); if (sel) { sel.value = l; code.textContent = l.split("-")[0].toUpperCase(); }
      document.querySelectorAll("[data-t]").forEach(function (el) { var v = dict[el.getAttribute("data-t")]; if (v != null) el.textContent = v; });
      document.querySelectorAll("[data-t-html]").forEach(function (el) { var v = dict[el.getAttribute("data-t-html")]; if (v != null) el.innerHTML = v; });
      const title = dict.title || dict.join || dict.h; if (title) document.title = dict.title ? title : title + " | Dialog";
      if (onApply) onApply(l, dict); show();
    }
    function apply(l) {
      if (inline) return put(source[l] ? l : "en", source[l] || source.en);
      var me = ++turn; load(l).then(function (d) { if (me === turn) put(l, Object.assign({}, d.common, d[source])); }, function () { if (me === turn && l !== "en") apply("en"); else show(); });
    }
    choose = function (l) { save(l); apply(l); };
    apply(lang);
  }
  var choose = function () {};

  return { init: init, LANGS: LANGS, set: function (l) { choose(l); }, lang: function () { return lang; } };
})();
