// Opens the camera or the editor from anywhere; the window itself (Studio.tsx) is only loaded then.
import { create } from "zustand";
import { moves } from "../ui/image";

export type Made = { file: File; caption: string; name: string; pack: string; once?: boolean };
// one: it may be sent to be seen once. send: there is a caption and a Send button; otherwise "Done". cam: the file comes from the camera, so closing goes back to it.
export type Job = { kind: "photo" | "video" | "sticker"; file: File | null; send?: string; one?: boolean; cam?: boolean; packs?: string[]; done: (m: Made) => void | Promise<void> };
export const useStudio = create<{ job: Job | null }>(() => ({ job: null }));
export const openStudio = (job: Job) => useStudio.setState({ job });
export const closeStudio = () => useStudio.setState({ job: null });
export const hasCamera = () => !!navigator.mediaDevices?.getUserMedia;
// A picture that moves would lose its movement, and an SVG isn't a photo.
export const canEdit = (f: { type: string }) => /^video\//.test(f.type) || (/^image\//.test(f.type) && !/gif|svg/.test(f.type));
export async function editable(f: File) { return canEdit(f) && !(f.type.startsWith("image/") && (await moves(f).catch(() => false))); }
