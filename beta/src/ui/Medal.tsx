// Medals, ranked by value: a coin whose metal is the tier, and a pill for lists of names.
import { getLang, t, type Key } from "../lib/i18n";

export type MedalT = { id: number; code: string; auto: boolean; name: string; icon: string; color: string; description: string; tier: number; owners: number; at?: number };
// The built-in ones have names in every language; the ones made by an admin say what was written.
export const medalName = (m: Pick<MedalT, "auto" | "code" | "name">) => (m.auto ? t(("ma_" + m.code) as Key) : m.name);
export const medalText = (m: Pick<MedalT, "auto" | "code" | "description">) => (m.auto ? t(("ma_" + m.code + "_d") as Key) : m.description);
export const tierName = (n: number) => t(("tier_" + n) as Key);
export const owned = (n: number) => t("md_owners", { n: new Intl.NumberFormat(getLang()).format(n) });

export const Coin = ({ m, size = 44, off }: { m: Pick<MedalT, "icon" | "tier">; size?: number; off?: boolean }) => <i className="coin" data-tier={m.tier} data-off={off || undefined} style={{ "--c": size + "px" } as React.CSSProperties} aria-hidden="true"><span>{m.icon}</span></i>;
export const Pill = ({ m, onClick }: { m: MedalT; onClick?: () => void }) => <button type="button" className="medal" data-tier={m.tier} style={{ "--mc": m.color } as React.CSSProperties} title={`${tierName(m.tier)} · ${medalText(m)}`} onClick={onClick}><span aria-hidden="true">{m.icon}</span>{medalName(m)}</button>;
