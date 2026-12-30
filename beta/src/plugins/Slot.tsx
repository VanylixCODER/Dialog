// A place where plugins may put something. Costs nothing while nobody does.
import { lazy, Suspense } from "react";
import { usePlug, type Node } from "./hooks";
const In = lazy(() => import("./places")), LayerIn = lazy(() => import("./places").then((m) => ({ default: m.Layer })));
export function Slot({ at, className }: { at: string; className?: string }) { const any = usePlug((s) => s.parts.some((p) => p.place === at) && !s.safe); return any ? <div className={"plg-slot " + (className || "")} data-at={at}><Suspense fallback={null}><In at={at} /></Suspense></div> : null; }
export function PlugLayer() { const on = usePlug((s) => s.on); return on ? <Suspense fallback={null}><LayerIn /></Suspense> : null; }
const NotesIn = lazy(() => import("./places").then((m) => ({ default: m.NotesIn })));
export const Notes = ({ l }: { l: { plug: string; node: Node }[] }) => <Suspense fallback={null}><NotesIn l={l} /></Suspense>;
