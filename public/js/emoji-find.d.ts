export type E = { e: string; g: number; codes: string[]; words: string; v: number };
export const TABS: string[];
export function load(lang?: string, check?: boolean): Promise<E[]>;
export function ready(): boolean;
export function find(q: string, n?: number): E[];
export function byName(code: string): string | undefined;
export function swap(text: string): string;
