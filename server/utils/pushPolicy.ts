/** Who gets a device alert, when, and where tapping it goes. Pure, so the rules are easy to test. */

export const PUSH_TYPES = ["order", "delivery", "shop", "payment", "support", "system"] as const;
export type PushType = (typeof PUSH_TYPES)[number];

export type PushPrefs = { muted?: string[]; quiet?: { enabled?: boolean; from?: string; to?: string; tz?: number } };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

/** Cleans what the browser sends for the settings form. Unknown types and bad times are dropped. */
export function cleanPrefs(input: any): Required<Pick<PushPrefs, "muted">> & { quiet: { enabled: boolean; from: string; to: string; tz: number } } {
  const muted = Array.isArray(input?.muted) ? [...new Set(input.muted.filter((t: any) => PUSH_TYPES.includes(t)))] as string[] : [];
  const q = input?.quiet || {};
  const tz = Number.isFinite(Number(q.tz)) ? Math.max(-720, Math.min(840, Math.round(Number(q.tz)))) : 330;
  return {
    muted,
    quiet: { enabled: q.enabled === true, from: HHMM.test(q.from) ? q.from : "22:00", to: HHMM.test(q.to) ? q.to : "07:00", tz },
  };
}

/** Is it inside the person's quiet hours right now? (Handles windows that cross midnight, e.g. 22:00-07:00.) */
export function inQuietHours(quiet: PushPrefs["quiet"], now: Date): boolean {
  if (!quiet?.enabled || !HHMM.test(quiet.from || "") || !HHMM.test(quiet.to || "")) return false;
  const local = (((now.getUTCHours() * 60 + now.getUTCMinutes() + (quiet.tz ?? 330)) % 1440) + 1440) % 1440;
  const from = minutes(quiet.from!), to = minutes(quiet.to!);
  if (from === to) return false;
  return from < to ? local >= from && local < to : local >= from || local < to;
}

/** Shops, drivers and admins depend on their alerts, so quiet hours never silence them (they can still mute a type). */
const WORK_ROLES = new Set(["shop_owner", "delivery_partner", "admin"]);

export function shouldPush({ prefs, type, role, now }: { prefs?: PushPrefs | null; type: string; role?: string; now: Date }): boolean {
  if (prefs?.muted?.includes(type)) return false;
  if (!WORK_ROLES.has(role || "") && inQuietHours(prefs?.quiet, now)) return false;
  return true;
}

/** Where tapping the alert opens. */
export function linkFor(type: string, data: any, role?: string): string {
  if (role === "shop_owner" || role === "delivery_partner") return "/workspace";
  if (role === "admin") return "/";
  if (type === "support") return "/support";
  if (data?.orderId || data?.orderIds || data?.checkoutId) return "/orders";
  return "/notifications";
}

/** The small JSON the service worker receives. Kept short: titles and bodies are cut so the message always fits. */
export function pushMessage(p: { type: string; title: string; body?: string; data?: any }, role?: string) {
  const clip = (s: string | undefined, n: number) => (s || "").slice(0, n);
  const key = p.data?.orderId || p.data?.checkoutId || p.data?.shopId || "";
  return { title: clip(p.title, 90), body: clip(p.body, 180), url: linkFor(p.type, p.data, role), tag: `${p.type}${key ? `-${key}` : ""}`, type: p.type };
}
