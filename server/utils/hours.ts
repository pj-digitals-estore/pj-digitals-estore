// Shop opening hours: weekly periods (several per day, overnight allowed), holidays, temporary closures,
// the shop's own timezone, and the owner's manual "closed now" switch. Pure functions so the rules are tested;
// the same answer is used by the shop pages, the cart check and order placement.

export type Period = { open: string; close: string };
export type Holiday = { date: string; reason?: string; periods?: Period[] };
export type Closure = { from: string; to: string; reason?: string };
export type Schedule = { enabled: boolean; timezone: string; weekly: Period[][]; holidays: Holiday[]; closures: Closure[] };

export type HoursStatus = {
  open: boolean;
  reason: null | "manual" | "closure" | "holiday" | "outside";
  detail?: string;
  closesAt?: string;
  nextOpen?: string;
  text: string;
};

export const DEFAULT_TZ = "Asia/Kolkata";
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$|^24:00$/;
const MAX_PERIODS = 4, MAX_HOLIDAYS = 60, MAX_CLOSURES = 30;

const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const pad = (n: number) => String(n).padStart(2, "0");
const norm = (t: string) => { const [h, m] = t.split(":"); return t === "24:00" ? "24:00" : `${pad(Number(h))}:${m}`; };

// ---- time zone helpers (Intl only, no libraries) ----
const fmtCache = new Map<string, Intl.DateTimeFormat>();
const fmt = (tz: string) => {
  let f = fmtCache.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }); fmtCache.set(tz, f); }
  return f;
};
export const validTimezone = (tz: string) => { try { fmt(tz); return true; } catch { return false; } };

type Local = { y: number; m: number; d: number; h: number; mi: number; dow: number };
const localOf = (ms: number, tz: string): Local => {
  const p: Record<string, number> = {};
  for (const x of fmt(tz).formatToParts(new Date(ms))) if (x.type !== "literal") p[x.type] = Number(x.value);
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return { y: p.year, m: p.month, d: p.day, h: p.hour % 24, mi: p.minute, dow };
};
const offsetAt = (ms: number, tz: string) => { const l = localOf(ms, tz); return Date.UTC(l.y, l.m - 1, l.d, l.h, l.mi) - Math.floor(ms / 60000) * 60000; };
/** wall-clock time in a zone -> real instant (handles zones with daylight saving) */
const zonedToUtc = (y: number, m: number, d: number, minutes: number, tz: string) => {
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  return guess - offsetAt(guess - offsetAt(guess, tz), tz);
};
const ymd = (l: { y: number; m: number; d: number }) => `${l.y}-${pad(l.m)}-${pad(l.d)}`;
const addDays = (l: { y: number; m: number; d: number }, n: number) => { const t = new Date(Date.UTC(l.y, l.m - 1, l.d + n)); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), dow: t.getUTCDay() }; };

const periodsFor = (s: Schedule, day: { y: number; m: number; d: number; dow: number }): Period[] => {
  const h = s.holidays.find((x) => x.date === ymd(day));
  if (h) return h.periods || [];
  return s.weekly[day.dow] || [];
};
const span = (p: Period): [number, number] => {
  const o = mins(p.open); let c = mins(p.close);
  if (c === 0) c = 1440;
  return [o, c > o ? c : c + 1440]; // end past 1440 = runs into the next day
};

const closureAt = (s: Schedule, ms: number) => s.closures.find((c) => Date.parse(c.from) <= ms && ms < Date.parse(c.to));

/** Is the schedule (ignoring the manual switch) open at this instant? Returns when the current period ends. */
const openUnder = (s: Schedule, ms: number): { open: boolean; why?: "closure" | "holiday" | "outside"; detail?: string; endsAt?: number } => {
  const c = closureAt(s, ms);
  if (c) return { open: false, why: "closure", detail: c.reason };
  const l = localOf(ms, s.timezone);
  const nowMin = l.h * 60 + l.mi;
  const today = { y: l.y, m: l.m, d: l.d, dow: l.dow };
  const yday = addDays(today, -1);
  for (const p of periodsFor(s, yday)) {
    const [o, e] = span(p); void o;
    if (e > 1440 && nowMin < e - 1440) return { open: true, endsAt: zonedToUtc(today.y, today.m, today.d, e - 1440, s.timezone) };
  }
  for (const p of periodsFor(s, today)) {
    const [o, e] = span(p);
    if (nowMin >= o && nowMin < e) return { open: true, endsAt: zonedToUtc(today.y, today.m, today.d, e, s.timezone) };
  }
  const h = s.holidays.find((x) => x.date === ymd(today));
  if (h && !(h.periods && h.periods.length)) return { open: false, why: "holiday", detail: h.reason };
  return { open: false, why: "outside" };
};

/** First moment after `from` that the schedule opens (looks 15 days ahead). */
const nextOpening = (s: Schedule, from: number): number | undefined => {
  const here = closureAt(s, from);
  if (here && openUnder(s, Date.parse(here.to)).open) return Date.parse(here.to); // the closure ends mid-period
  const l = localOf(from, s.timezone);
  const starts: number[] = [];
  for (let k = 0; k <= 15; k++) {
    const day = addDays(l, k);
    for (const p of periodsFor(s, day)) starts.push(zonedToUtc(day.y, day.m, day.d, mins(p.open), s.timezone));
  }
  starts.sort((a, b) => a - b);
  for (const t of starts) {
    if (t <= from) continue;
    const c = closureAt(s, t);
    if (!c) return t;
    const end = Date.parse(c.to);
    if (openUnder(s, end).open) return end;
  }
  return undefined;
};

const clock = (ms: number, tz: string) => {
  const l = localOf(ms, tz);
  const h12 = l.h % 12 || 12;
  return `${h12}${l.mi ? ":" + pad(l.mi) : ""} ${l.h < 12 ? "AM" : "PM"}`;
};
const when = (ms: number, now: number, tz: string) => {
  const a = localOf(ms, tz), n = localOf(now, tz);
  const key = ymd(a);
  if (key === ymd(n)) return `today ${clock(ms, tz)}`;
  if (key === ymd(addDays(n, 1))) return `tomorrow ${clock(ms, tz)}`;
  return `${DAYS[a.dow].slice(0, 3)} ${clock(ms, tz)}`;
};

export const hoursStatus = (shop: { isOpen?: boolean; closedReason?: string; schedule?: Schedule | null }, nowMs = Date.now()): HoursStatus => {
  const s = shop.schedule && shop.schedule.enabled ? shop.schedule : null;
  const iso = (n?: number) => (n == null ? undefined : new Date(n).toISOString());
  if (shop.isOpen === false) return { open: false, reason: "manual", detail: shop.closedReason || undefined, text: shop.closedReason ? `Closed: ${shop.closedReason}` : "Closed right now" };
  if (!s) return { open: true, reason: null, text: "Open" };
  const r = openUnder(s, nowMs);
  if (r.open) return { open: true, reason: null, closesAt: iso(r.endsAt), text: r.endsAt ? `Open, closes ${when(r.endsAt, nowMs, s.timezone).replace(/^today /, "")}` : "Open" };
  const next = nextOpening(s, nowMs);
  const base = r.why === "holiday" ? `Closed for ${r.detail || "a holiday"}` : r.why === "closure" ? `Closed${r.detail ? `: ${r.detail}` : " temporarily"}` : "Closed";
  return { open: false, reason: r.why as any, detail: r.detail, nextOpen: iso(next), text: next ? `${base}, opens ${when(next, nowMs, s.timezone)}` : base };
};

/** Message for checkout when a shop cannot take orders. */
export const closedMessage = (name: string, st: HoursStatus) => `${name} is closed right now${st.nextOpen ? ` (${st.text.split(", ").slice(-1)[0]})` : ""}. ${st.reason === "manual" ? "Please try again later." : "You can order when it opens."}`;

// ---- validation of what the owner / admin submits ----
export const normalizeSchedule = (input: any): { schedule?: Schedule; error?: string } => {
  if (input == null || typeof input !== "object") return { error: "Opening hours are missing" };
  const timezone = String(input.timezone || DEFAULT_TZ);
  if (!validTimezone(timezone)) return { error: `Unknown timezone "${timezone}"` };

  const periods = (list: any, label: string): { periods?: Period[]; error?: string } => {
    if (list == null) return { periods: [] };
    if (!Array.isArray(list)) return { error: `${label}: hours are invalid` };
    if (list.length > MAX_PERIODS) return { error: `${label}: at most ${MAX_PERIODS} opening periods` };
    const out: Period[] = [];
    for (const p of list) {
      const open = String(p?.open ?? ""), close = String(p?.close ?? "");
      if (!HHMM.test(open) || open === "24:00" || !HHMM.test(close)) return { error: `${label}: use times like 09:00` };
      if (norm(open) === norm(close)) return { error: `${label}: opening and closing time are the same` };
      out.push({ open: norm(open), close: norm(close) });
    }
    return { periods: out.sort((a, b) => mins(a.open) - mins(b.open)) };
  };

  if (!Array.isArray(input.weekly) || input.weekly.length !== 7) return { error: "Weekly hours need all 7 days" };
  const weekly: Period[][] = [];
  for (let i = 0; i < 7; i++) { const r = periods(input.weekly[i], DAYS[i]); if (r.error) return { error: r.error }; weekly.push(r.periods!); }

  // overlaps across the whole week, including a period that runs past midnight into the next day
  const iv: [number, number, number][] = [];
  weekly.forEach((ps, d) => ps.forEach((p) => { const [o, e] = span(p); iv.push([d * 1440 + o, d * 1440 + e, d]); }));
  iv.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < iv.length; i++) {
    const next = iv[(i + 1) % iv.length];
    const nextStart = i + 1 < iv.length ? next[0] : next[0] + 10080;
    if (iv.length > 1 && iv[i][1] > nextStart) return { error: `${DAYS[iv[i][2]]}: opening periods overlap` };
    if (iv.length === 1 && iv[0][1] - iv[0][0] > 10080) return { error: "Opening period is too long" };
  }

  const holidays: Holiday[] = [];
  const seen = new Set<string>();
  for (const h of Array.isArray(input.holidays) ? input.holidays : []) {
    const date = String(h?.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return { error: `Holiday date "${date}" is not valid` };
    if (seen.has(date)) return { error: `Holiday ${date} is listed twice` };
    seen.add(date);
    const r = periods(h.periods, `Holiday ${date}`);
    if (r.error) return { error: r.error };
    holidays.push({ date, ...(h.reason ? { reason: String(h.reason).trim().slice(0, 80) } : {}), ...(r.periods!.length ? { periods: r.periods } : {}) });
  }
  if (holidays.length > MAX_HOLIDAYS) return { error: `At most ${MAX_HOLIDAYS} holidays` };
  holidays.sort((a, b) => a.date.localeCompare(b.date));

  const closures: Closure[] = [];
  const cutoff = Date.now() - 30 * 86400e3;
  for (const c of Array.isArray(input.closures) ? input.closures : []) {
    const from = Date.parse(c?.from), to = Date.parse(c?.to);
    if (Number.isNaN(from) || Number.isNaN(to)) return { error: "A temporary closure has an invalid date" };
    if (to <= from) return { error: "A temporary closure must end after it starts" };
    if (to < cutoff) continue; // long past: drop
    closures.push({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), ...(c.reason ? { reason: String(c.reason).trim().slice(0, 80) } : {}) });
  }
  if (closures.length > MAX_CLOSURES) return { error: `At most ${MAX_CLOSURES} temporary closures` };
  closures.sort((a, b) => a.from.localeCompare(b.from));

  const enabled = input.enabled === true || input.enabled === "true";
  if (enabled && weekly.every((d) => d.length === 0)) return { error: "Add opening hours for at least one day, or switch the schedule off" };
  return { schedule: { enabled, timezone, weekly, holidays, closures } };
};

/** Plain shop object -> same object with the live status applied (isOpen becomes "open right now"). */
export const applyHours = <T extends { isOpen?: boolean; closedReason?: string; schedule?: any }>(shop: T, nowMs = Date.now()) => {
  const st = hoursStatus(shop, nowMs);
  return { ...shop, manualOpen: shop.isOpen !== false, isOpen: st.open, hours: st };
};

/** Request body value (JSON text from a form, or an object) -> checked schedule. "" / null clears it. */
export const parseScheduleInput = (raw: unknown): { schedule?: Schedule | null; error?: string } => {
  if (raw === "" || raw === null) return { schedule: null };
  let v: any = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return { error: "Opening hours could not be read" }; } }
  return normalizeSchedule(v);
};
