// Placeholders in the shape of what's coming. They fade in after a moment, so a fast answer never
// flashes one; the light passes over all of them as one surface.
import { useT } from "../lib/i18n";
const W = [62, 44, 71, 53, 66, 38, 58, 48, 74, 42];
const Bar = ({ w, h = 11 }: { w: number | string; h?: number }) => <i className="sk" style={{ width: typeof w === "number" ? w + "%" : w, height: h }} />;
const Wrap = ({ className, children }: { className: string; children: React.ReactNode }) => { const t = useT(); return <div className={"sks " + className} role="status" aria-label={t("loading")}>{children}</div>; };
const Dot = ({ s }: { s: number }) => <i className="sk sk-o" style={{ width: s, height: s }} />;

export const SkRows = ({ n = 7, size = 46 }: { n?: number; size?: number }) => <Wrap className="sk-rows">{Array.from({ length: n }, (_, i) => <div key={i}><Dot s={size} /><span><Bar w={W[i % 10] * 0.75} h={12} /><Bar w={W[(i + 3) % 10]} /></span></div>)}</Wrap>;
// mine?, lines, width of the last line
const TALK: [boolean, number[], boolean?][] = [[false, [210, 150]], [false, [120]], [true, [180]], [false, [260, 230, 90]], [true, [240, 130]], [true, [90]], [false, [170], true], [true, [220]], [false, [140, 200]], [true, [160, 70]], [false, [110]]];
export const SkMsgs = () => <Wrap className="sk-msgs msgs-box">{TALK.map(([mine, lines, pic], i) => <div key={i} data-mine={mine || undefined}>{!mine && (TALK[i + 1]?.[0] !== false ? <Dot s={34} /> : <s />)}<span>{pic && <i className="sk sk-pic" />}{lines.map((w, k) => <Bar key={k} w={w + "px"} />)}</span></div>)}</Wrap>;
export const SkOlder = () => <Wrap className="sk-msgs few">{TALK.slice(3, 6).map(([mine, lines], i) => <div key={i} data-mine={mine || undefined}>{!mine && <Dot s={34} />}<span>{lines.map((w, k) => <Bar key={k} w={w + "px"} />)}</span></div>)}</Wrap>;
export const SkCards = ({ n = 6, h = 150 }: { n?: number; h?: number }) => <Wrap className="sk-cards">{Array.from({ length: n }, (_, i) => <i key={i} className="sk" style={{ height: h }} />)}</Wrap>;
export const SkProfile = () => <Wrap className="sk-prof"><i className="sk" /><Dot s={104} /><div><Bar w="150px" h={18} /><Bar w="110px" /><Bar w="80%" h={26} /><Bar w="60%" /><Bar w="100%" h={44} /></div></Wrap>;
export const SkHead = () => <Wrap className="sk-head"><Dot s={42} /><span><Bar w="140px" h={13} /><Bar w="80px" h={10} /></span></Wrap>;
export const SkComp = () => <div className="sk-comp"><i className="sk" /></div>;
export const SkChat = () => <section className="chat panel"><header className="chat-head"><SkHead /></header><SkMsgs /><SkComp /></section>;
export const SkPage = () => <section className="page panel"><header className="page-head"><Wrap className="sk-head"><Bar w="150px" h={20} /></Wrap></header><SkRows n={8} /></section>;
// The whole app, before the first answer from the server.
export const SkApp = ({ phone }: { phone: boolean }) => <div className={"app" + (phone ? " phone" : "")} style={{ "--side": "332px", "--call": "0px" } as React.CSSProperties}><aside className="side panel"><header className="side-head"><Wrap className="sk-head"><Dot s={38} /><span><Bar w="110px" h={12} /><Bar w="60px" h={10} /></span></Wrap></header><div className="sk-comp"><i className="sk" /></div><SkRows n={9} /></aside>{!phone && <main className="main">{/^\/beta\/(dm|g)\//.test(location.pathname) ? <SkChat /> : <section className="panel" />}</main>}</div>;
