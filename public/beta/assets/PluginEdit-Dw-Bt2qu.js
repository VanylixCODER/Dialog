import{r as e}from"./rolldown-runtime-BLXQ4ufn.js";import{t}from"./react-CNRqPlEJ.js";import{S,m,y}from"./Emoji-DqJtjjt8.js";import{d,i,l,s,u,w as n,x}from"./ui-WasJa2AX.js";import{E,x as p}from"./Stickers-CUGOnyRk.js";import{C as ee,Dn as te,E as M,Ft as ne,Ht as b,Jt as o,S as _,_ as re,b as ie,c as ae,d as oe,f,g,h,in as a,m as se,qt as A,s as ce,v as le,w,x as ue,y as de,zt as C}from"./Keys-CXqA9OZS.js";import{K as et,en as tt,f as T,on as v,q as nt}from"./store-CCiypWAL.js";import{o as rt,r as D,t as O}from"./api-hyTYKVpz.js";import{i as k}from"./router-laeIjMB5.js";import{J as it}from"./engine-B3k64BzP.js";import{c,t as j}from"./format-ClPsA2Ed.js";import{t as r}from"./jsx-runtime-DXfvUiC4.js";var N={name:`file-up`,size:24,node:[[`path`,{d:`M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z`,key:`1oefj6`}],[`path`,{d:`M14 2v5a1 1 0 0 0 1 1h5`,key:`wfsgrz`}],[`path`,{d:`M12 12v6`,key:`3ahymv`}],[`path`,{d:`m15 15-3-3-3 3`,key:`15xj92`}]]};N.node;var P=n(N),F=e(t(),1),I=[{key:`dice`,files:{main:`// Type /roll 2d6 in any chat.
dialog.command("roll", "Roll dice: /roll 2d6", (args) => {
  const [, n = 1, sides = 6] = /^(\\d*)d(\\d+)$/i.exec(args.trim() || "1d6") || [];
  const count = Math.min(20, Number(n) || 1), max = Math.min(1000, Number(sides) || 6);
  const rolls = Array.from({ length: count }, () => 1 + Math.floor(Math.random() * max));
  const sum = rolls.reduce((a, b) => a + b, 0);
  // What a command gives back is sent to the chat in its place.
  return "🎲 " + count + "d" + max + ": " + (count > 1 ? rolls.join(" + ") + " = " : "") + sum;
});
`,style:``,panel:``}},{key:`look`,files:{main:`// Colours and shapes, with settings people can change.
start();

async function start() {
  const set = await dialog.settings({
    color: { type: "color", label: "Bubble colour", value: "#7c5cff" },
    round: { type: "slider", label: "Roundness", value: 18, min: 0, max: 28 },
  }, paint);
  paint(set);
}
function paint(set) {
  dialog.style.set(\`
    .msg.mine .bub:not(.bare) { background: \${set.color}; color: #fff; }
    .msg .bub { border-radius: \${set.round}px; }
  \`);
}
`,style:``,panel:``}},{key:`timer`,files:{main:`// A little focus timer you can drag anywhere.
let left = 25 * 60, going = false;
const time = () => String(Math.floor(left / 60)).padStart(2, "0") + ":" + String(left % 60).padStart(2, "0");

const box = dialog.ui.put("float", () => dialog.ui.row([
  dialog.ui.text(time(), { size: 22, bold: true, mono: true }),
  dialog.ui.button("", () => { going = !going; box.update(); }, { icon: going ? "pause" : "play", tip: "Start or pause" }),
  dialog.ui.button("", () => { left = 25 * 60; going = false; box.update(); }, { icon: "refresh", tip: "Start again" }),
], { gap: 8, align: "center" }));

setInterval(() => {
  if (!going) return;
  left--; box.update();
  if (left <= 0) { going = false; left = 25 * 60; dialog.notify("Time for a break", "25 minutes are over"); box.update(); }
}, 1000);
`,style:``,panel:``}},{key:`people`,files:{main:`// Who is in the call, over the game you play. Needs the computer app.
let shown = null;
const row = (p) => dialog.ui.row([
  dialog.ui.icon(p.mic ? "mic" : "mic-off", { color: p.speaking ? "good" : "dim", size: 15 }),
  dialog.ui.text(p.name, { bold: p.speaking, color: p.speaking ? "good" : "text" }),
], { gap: 6, align: "center" });

dialog.calls.on((call) => {
  if (!call.on) { shown?.remove(); shown = null; return; }
  const list = dialog.ui.col(call.people.map(row), { gap: 4 });
  if (shown) shown.update(list); else shown = dialog.overlay.show(list, { at: "tl" });
});
`,style:``,panel:``}},{key:`words`,files:{main:`// Marks messages that have one of your words in them.
let list = [];
const read = (set) => { list = set.words.toLowerCase().split(",").map((w) => w.trim()).filter(Boolean); };

dialog.settings({ words: { type: "text", label: "Words, with commas between", value: "important, meeting" } }, (set) => { read(set); mark(); })
  .then((set) => { read(set); mark(); });

function mark() {
  dialog.messages.show((m) => {
    if (list.some((w) => m.text.toLowerCase().includes(w))) return { color: "#ffb020" };
  });
}
`,style:``,panel:``}},{key:`page`,files:{main:`// A page of your own (panel.html) in a window. Needs the computer app.
dialog.ui.put("side.bottom", dialog.ui.button("Open the board", () => dialog.panel.open({ title: "Board", width: 640, height: 420 }), { icon: "edit" }));
dialog.panel.on((x) => { if (x.saved) dialog.storage.set("lines", x.saved); });
`,style:``,panel:`<canvas id="c" style="display:block;width:100vw;height:100vh;touch-action:none"></canvas>
<script>
  const c = document.getElementById("c"), g = c.getContext("2d");
  c.width = innerWidth; c.height = innerHeight; g.lineWidth = 4; g.lineCap = "round";
  g.strokeStyle = dialog.theme.accent || "#00ff88";
  c.onpointermove = (e) => {
    if (!e.buttons) return;
    g.beginPath(); g.moveTo(e.offsetX - e.movementX, e.offsetY - e.movementY); g.lineTo(e.offsetX, e.offsetY); g.stroke();
  };
<\/script>
`}}],L=r(),R={name:``,about:``,news:``,tags:[],files:{main:``,style:``,panel:``},extra:[],hosts:``,ports:``,shots:[],v:0},z=[[`main`,`main.js`,`.js,.mjs,.txt`],[`style`,`style.css`,`.css,.txt`],[`panel`,`panel.html`,`.html,.htm,.txt`]];function B({id:e}){let t=v(),n=`~draft/${nt(e=>e.me.login)}/${e||`new`}`,[r,y]=F.useState(null),[u,S]=F.useState(`main`),[o,f]=F.useState(!1),[a,j]=F.useState(``),N=F.useRef(null),B=F.useRef(null),ot=F.useRef(null),U=F.useRef(!1),W=F.useRef(null);if(W.current=r,F.useEffect(()=>{let t=!0;return(async()=>{let r=await b(n).catch(()=>void 0);if(!e)return void(t&&y(r||R));try{let n=await D(`/api/v2/plugins/${e}/source`),d=n.plugin,i={name:d.name,about:d.about,news:d.status===`live`?``:d.news||``,tags:d.tags,files:n.files||R.files,extra:d.perms.filter(e=>!M(n.files).includes(e)),hosts:d.hosts.join(` `),ports:d.ports.join(` `),shots:d.shots,v:d.v};t&&y(r&&r.v===d.v?r:i)}catch(e){r&&!(e instanceof O&&e.status===404)?t&&y(r):(T(e),k(`/app/plugins/mine`,{replace:!0}))}})(),()=>{t=!1}},[n]),F.useEffect(()=>{if(!r||!U.current)return;let e=setTimeout(()=>void A(n,r).catch(()=>{}),500);return()=>clearTimeout(e)},[r]),F.useEffect(()=>()=>{U.current&&W.current&&A(n,W.current).catch(()=>{})},[n]),!r)return L.jsx(`div`,{className:`page-body`,children:L.jsx(s,{})});let G=e=>{U.current=!0,j(``),y(t=>({...t,...e}))},K=(e,t)=>G({files:{...r.files,[e]:t}}),q=M(r.files),J=Object.keys(g).filter(e=>q.includes(e)||r.extra.includes(e)),Y=de([...ue(r.files),...r.hosts.split(/[\s,]+/)]),X=ie([...w(r.files),...r.ports.split(/[\s,]+/).filter(Boolean)]),Z=[`main`,`style`,`panel`].reduce((e,t)=>e+new Blob([r.files[t]]).size,0),Q={name:r.name,about:r.about,news:r.news,tags:r.tags,files:r.files,perms:J,hosts:Y,ports:X},$=le(Q),st=async e=>{let t=e?.[0];if(!t)return;let n=u;if(t.size>h[n])return T(new O(`pl_big`,0,null));K(n,await t.text())},ct=e=>{let t=e.filter(e=>/^image\/(png|jpeg|webp|gif)$/.test(e.type)&&e.size<8388608);t.length<e.length&&T(new O(`bad_image`,0,null)),G({shots:[...r.shots,...t].slice(0,h.shots)})};async function lt(){if($.error)return j($.error);if(r.shots.length<h.shotsMin)return j(`pl_shots`);f(!0),j(``);try{let y=[];for(let e of r.shots)y.push(typeof e==`string`?e:(await rt(e,{name:`shot.png`}).done).id);await D(`/api/v2/plugins`,{...Q,shots:y,...e&&{id:e}}),await A(n,void 0),U.current=!1,C().then(e=>e.stopTry()),et({kind:`ok`,title:t(`pl_sent`),body:t(`pl_sent_d`)},7e3),k(`/app/plugins/mine`,{replace:!0})}catch(e){let t=e instanceof O?e.code:`server_error`;j(t)}finally{f(!1)}}return L.jsxs(`div`,{className:`page-body pl-edit`,children:[L.jsxs(`div`,{className:`pl-form stack`,children:[L.jsx(ne,{label:t(`pl_name`),value:r.name,maxLength:h.name,onChange:e=>G({name:e.target.value})}),L.jsxs(`label`,{className:`pl-area`,children:[L.jsxs(`span`,{children:[t(`about`),L.jsxs(`small`,{children:[r.about.trim().length,`/`,h.about]})]}),L.jsx(`textarea`,{className:`plain`,rows:6,maxLength:h.about,value:r.about,placeholder:t(`pl_about_ph`),onChange:e=>G({about:e.target.value})})]}),!!e&&L.jsxs(`label`,{className:`pl-area`,children:[L.jsx(`span`,{children:t(`pl_news`)}),L.jsx(`textarea`,{className:`plain`,rows:2,maxLength:h.news,value:r.news,onChange:e=>G({news:e.target.value})})]}),L.jsxs(`div`,{children:[L.jsx(`h4`,{children:t(`pl_tags`)}),L.jsx(`div`,{className:`pills wrap`,children:re.map(e=>{let n=r.tags.includes(e);return L.jsx(`button`,{type:`button`,role:`checkbox`,"aria-checked":n,disabled:!n&&r.tags.length>=h.tags,onClick:()=>G({tags:n?r.tags.filter(t=>t!==e):[...r.tags,e]}),children:t(`pt_`+e)},e)})})]}),L.jsxs(`div`,{children:[L.jsx(`h4`,{children:t(`pl_shots`)}),L.jsxs(`div`,{className:`pl-ups`,children:[r.shots.map((e,n)=>L.jsxs(`span`,{children:[L.jsx(at,{s:e}),n?L.jsx(`button`,{type:`button`,"aria-label":t(`pl_cover`),title:t(`pl_cover`),onClick:()=>G({shots:[e,...r.shots.filter((e,t)=>t!==n)]}),children:L.jsx(p,{size:13})}):null,L.jsx(`button`,{type:`button`,"aria-label":t(`remove`),onClick:()=>G({shots:r.shots.filter((e,t)=>t!==n)}),children:L.jsx(x,{size:14})})]},n)),r.shots.length<h.shots&&L.jsx(`button`,{type:`button`,className:`pl-addpic`,"aria-label":t(`pl_shots`),onClick:()=>B.current?.click(),children:L.jsx(E,{size:22})})]}),L.jsx(`p`,{className:`dim small`,children:t(`pl_shots_d`)})]}),L.jsxs(`div`,{children:[L.jsx(`h4`,{children:t(`pl_does`)}),L.jsx(`p`,{className:`dim small`,children:t(`pl_rights_d`)}),L.jsx(oe,{perms:J,hosts:Y,ports:X}),L.jsxs(`details`,{className:`pl-more`,children:[L.jsx(`summary`,{children:t(`pl_rights_more`)}),Object.keys(g).filter(e=>!q.includes(e)).map(e=>{let n=ae[e];return L.jsxs(`label`,{children:[L.jsx(`input`,{type:`checkbox`,checked:r.extra.includes(e),onChange:t=>G({extra:t.target.checked?[...r.extra,e]:r.extra.filter(t=>t!==e)})}),L.jsx(n,{size:16}),L.jsx(`span`,{children:t(`pp_`+e)})]},e)})]}),J.includes(`net`)&&L.jsxs(`label`,{className:`pl-area`,children:[L.jsx(`span`,{children:t(`pl_hosts`)}),L.jsx(`input`,{className:`plain`,dir:`ltr`,value:r.hosts,placeholder:`api.example.com`,spellCheck:!1,onChange:e=>G({hosts:e.target.value})})]}),J.includes(`local`)&&L.jsxs(`label`,{className:`pl-area`,children:[L.jsx(`span`,{children:t(`pl_ports`)}),L.jsx(`input`,{className:`plain`,dir:`ltr`,value:r.ports,placeholder:`2999`,inputMode:`numeric`,onChange:e=>G({ports:e.target.value})})]}),L.jsxs(`p`,{className:`row pl-sum`,children:[L.jsx(ce,{level:_(J),bytes:Z,big:!0}),L.jsx(`span`,{className:`dim small`,children:t(ee(J)?`pl_both`:`pl_pc`)})]})]})]}),L.jsxs(`div`,{className:`pl-code stack`,children:[L.jsxs(`div`,{className:`pl-files`,children:[L.jsx(`div`,{role:`tablist`,children:z.map(([e,t])=>L.jsxs(`button`,{type:`button`,role:`tab`,"aria-selected":u===e,dir:`ltr`,onClick:()=>S(e),children:[t,r.files[e].trim()&&e!==`main`?` •`:``]},e))}),L.jsxs(`button`,{type:`button`,className:`btn small`,"aria-haspopup":`menu`,onClick:e=>d(e.currentTarget,I.map(e=>({label:t(`pl_ex_`+e.key),run:async()=>{(!r.files.main.trim()&&!r.files.style.trim()||await l(t(`pl_ex_q`),t(`pl_ex_yes`),!1))&&(G({files:e.files}),S(`main`))}}))),children:[L.jsx(te,{size:16}),t(`pl_tpl`)]}),L.jsx(i,{label:t(`pl_import`),onClick:()=>N.current?.click(),children:L.jsx(P,{size:18})})]}),L.jsx(`textarea`,{ref:ot,className:`pl-ed`,dir:`ltr`,value:r.files[u],spellCheck:!1,autoCapitalize:`none`,autoComplete:`off`,wrap:`off`,"aria-label":z.find(e=>e[0]===u)[1],onKeyDown:e=>{e.key!==`Tab`||e.shiftKey||e.ctrlKey||e.altKey||(e.preventDefault(),document.execCommand(`insertText`,!1,`  `))},onChange:e=>K(u,e.target.value)},u),L.jsxs(`div`,{className:`row`,children:[L.jsxs(`small`,{className:`dim`,dir:`ltr`,children:[c(new Blob([r.files[u]]).size)||`0 B`,` / `,c(h[u])]}),L.jsx(`a`,{className:`btn ghost small`,style:{marginInlineStart:`auto`},href:`/plugins`,target:`_blank`,rel:`noopener`,children:t(`pl_guide`)}),L.jsx(V,{run:async()=>{let e=location.pathname;(await C()).tryOut({name:r.name.trim()||`main.js`,perms:J,hosts:Y,ports:X,files:r.files,size:Z,level:_(J)},e)},can:!!r.files.main.trim()||!!r.files.style.trim()})]}),L.jsx(H,{desk:J.some(e=>se.includes(e))&&!it})]}),L.jsxs(`div`,{className:`pl-send`,children:[a&&L.jsx(`p`,{className:`field-err`,role:`alert`,children:tt(a)}),L.jsx(`span`,{className:`dim small`,children:t(`pl_rules`)}),L.jsxs(`button`,{type:`button`,className:`btn primary`,disabled:o,onClick:()=>void lt(),children:[o?L.jsx(s,{}):L.jsx(m,{size:17}),t(e?`pl_send_up`:`pl_send`)]})]}),L.jsx(`input`,{ref:N,type:`file`,hidden:!0,accept:z.find(e=>e[0]===u)[2],onChange:e=>{st(e.target.files),e.target.value=``}}),L.jsx(`input`,{ref:B,type:`file`,hidden:!0,multiple:!0,accept:`image/png,image/jpeg,image/webp,image/gif`,onChange:e=>{ct([...e.target.files||[]]),e.target.value=``}})]})}function at({s:e}){let t=F.useMemo(()=>typeof e==`string`?e:URL.createObjectURL(e),[e]);return F.useEffect(()=>()=>{typeof e!=`string`&&setTimeout(()=>URL.revokeObjectURL(t),1e3)},[t]),L.jsx(`img`,{src:t,alt:``})}function V({run:e,can:t}){let n=v(),r=o(e=>e.list.find(e=>e.test)),d=!!r&&!!o.getState().state[r.key];return o(e=>e.state),L.jsxs(L.Fragment,{children:[L.jsxs(`button`,{type:`button`,className:`btn small`,disabled:!t,onClick:()=>void e(),children:[L.jsx(y,{size:16}),n(d?`pl_again`:`pl_try`)]}),d&&L.jsxs(`button`,{type:`button`,className:`btn small`,onClick:()=>void C().then(e=>e.stopTry()),children:[L.jsx(a,{size:14}),n(`pl_stop`)]})]})}function H({desk:e}){let t=v(),{list:n,log:r,state:y}=o(),d=n.find(e=>e.test),i=F.useRef(null),l=d?r.filter(e=>e.id===d.key):[];return F.useEffect(()=>{i.current?.scrollTo(0,1e6)},[l.length]),d?L.jsxs(`div`,{className:`pl-log`,children:[L.jsxs(`header`,{children:[y[d.key]?.run===`on`?L.jsx(S,{size:15}):L.jsx(x,{size:15}),L.jsx(`b`,{children:t(`pl_log`)}),e&&L.jsx(`small`,{children:t(`pl_try_desk`)})]}),L.jsx(`div`,{ref:i,dir:`ltr`,children:l.map((e,n)=>L.jsxs(`p`,{className:u(e.k===`error`&&`bad`,e.k===`warn`&&`warn`),children:[L.jsx(`time`,{children:j(e.at)}),e.k===`ready`?t(`pl_runs`):e.x]},n))}),Object.keys(d.settings||{}).length>0&&L.jsx(f,{k:d.key})]}):null}export{B as n,V as r,H as t};