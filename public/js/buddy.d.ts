export type Answers = Record<string, { q: string; a: string; k?: string }>;
export function search(text: Answers, ask: string): string[];
export function look(el: HTMLElement, x: number, y: number): void;
export type Plush = "squeeze" | "release" | "tap" | "hit";
export function plush(c: BaseAudioContext, kind: Plush, force?: number, vol?: number): void;
export type Body = { x: number; y: number; vx: number; vy: number; readonly held: boolean };
export type Thrown = { wake(): void; place(x: number, y: number): void; hop(): void; stop(): void; pose(x: number, y: number, turn: number, squash: number): void; readonly at: Body };
export function throwable(el: HTMLElement, o: {
  room: () => { w: number; h: number; top?: number; floor: (x: number, feet: number) => number }; zoom?: () => number; still?: boolean;
  onTap?: () => void; onHit?: (speed: number) => void; onMove?: (s: Body) => void; onHold?: (held: boolean) => void; onSqueeze?: (down: boolean) => void;
}): Thrown;
