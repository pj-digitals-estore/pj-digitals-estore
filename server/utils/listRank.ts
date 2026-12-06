// Ordering and searching for lists that keep growing (categories, locations). Pure: no database, so it is easy to test.
// A list is shown to people in this order:
//   1. "pinned" rows (the admin's priority picks), in the admin's own order
//   2. everything else by the chosen mode: "manual" (the admin's order), "popular" (most used first) or "new" (newest first)
// A row created in the last NEW_DAYS days is flagged `isNew`, so the storefront can badge it.

export const LIST_SORTS = ["manual", "popular", "new"] as const;
export type ListSort = (typeof LIST_SORTS)[number];
export const NEW_DAYS = 30;
/** How many names /api/meta carries. Bigger lists are found with the search endpoints. */
export const META_CAP = 100;

export type ListRow = { name: string; order?: number; pinned?: boolean; createdAt?: Date | string | number | null; popular?: number };
export type RankedRow = { name: string; pinned: boolean; isNew: boolean; popular: number };

export const normaliseSort = (v: unknown): ListSort => ((LIST_SORTS as readonly string[]).includes(String(v)) ? (String(v) as ListSort) : "manual");

const ts = (v: ListRow["createdAt"]) => { const t = v ? new Date(v as any).getTime() : 0; return Number.isFinite(t) ? t : 0; };
const byName = (a: ListRow, b: ListRow) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

export function rankList(rows: ListRow[], mode: ListSort = "manual", now: number = Date.now()): RankedRow[] {
  const cut = now - NEW_DAYS * 86_400_000;
  const manual = (a: ListRow, b: ListRow) => (a.order ?? 0) - (b.order ?? 0) || byName(a, b);
  const cmp = mode === "popular" ? (a: ListRow, b: ListRow) => (b.popular ?? 0) - (a.popular ?? 0) || manual(a, b)
    : mode === "new" ? (a: ListRow, b: ListRow) => ts(b.createdAt) - ts(a.createdAt) || manual(a, b)
    : manual;
  const pinned = rows.filter((r) => r.pinned).sort(manual);
  const rest = rows.filter((r) => !r.pinned).sort(cmp);
  return [...pinned, ...rest].map((r) => ({ name: r.name, pinned: !!r.pinned, isNew: ts(r.createdAt) >= cut && ts(r.createdAt) > 0, popular: r.popular ?? 0 }));
}

const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Names matching what someone typed: starts-with first, then word-starts, then anywhere. Keeps the incoming (ranked) order inside each group. */
export function searchList<T extends { name: string }>(rows: T[], q: unknown, limit = 12): T[] {
  const want = Math.floor(Number(limit));
  const n = want > 0 ? Math.min(50, want) : 12;
  const needle = fold(String(q ?? "").slice(0, 60));
  if (!needle) return rows.slice(0, n);
  const a: T[] = [], b: T[] = [], c: T[] = [];
  for (const r of rows) {
    const hay = fold(r.name);
    if (hay.startsWith(needle)) a.push(r);
    else if (hay.split(/[\s\-/(),]+/).some((w) => w.startsWith(needle))) b.push(r);
    else if (hay.includes(needle)) c.push(r);
  }
  return [...a, ...b, ...c].slice(0, n);
}

/** Re-sorts a ranked list for a browse screen: "az" alphabetical, otherwise the ranked order as it is. */
export const sortForBrowse = <T extends { name: string }>(rows: T[], sort: string): T[] => (sort === "az" ? [...rows].sort(byName) : rows);
