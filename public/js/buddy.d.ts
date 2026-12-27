export type Answers = Record<string, { q: string; a: string; k?: string }>;
export function search(text: Answers, ask: string): string[];
export function look(el: HTMLElement, x: number, y: number): void;
export type Body = { x: number; y: number; vx: number; vy: number };
export function throwable(el: HTMLElement, o: {
  room: () => { w: number; h: number; top?: number; floor: (x: number) => number }; zoom?: () => number; still?: boolean;
  onTap?: () => void; onHit?: (speed: number) => void; onMove?: (s: Body) => void; onHold?: (held: boolean) => void;
}): { wake(): void; place(x: number, y: number): void; hop(): void; stop(): void; readonly at: Body };
