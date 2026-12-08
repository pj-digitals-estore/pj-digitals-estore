// The admin analytics summary: the database query (one aggregation with several facets) and the shaping of its answer.
// The shaping is pure and tested. The query itself needs a real MongoDB to run.

export const TZ = "Asia/Kolkata";

/** The $facet pipeline for "everything since `from`". */
export function summaryPipeline(from: Date): any[] {
  const day = { $dateToString: { format: "%Y-%m-%d", date: "$at", timezone: TZ } };
  const pv = { $match: { name: "page_view" } };
  const flag = (n: string) => ({ $max: { $cond: [{ $eq: ["$name", n] }, 1, 0] } });
  return [
    { $match: { at: { $gte: from } } },
    { $facet: {
      visitors: [{ $group: { _id: "$vid" } }, { $count: "n" }],
      sessions: [{ $group: { _id: "$sid" } }, { $count: "n" }],
      views: [pv, { $count: "n" }],
      daily: [pv, { $group: { _id: { d: day, v: "$vid" }, n: { $sum: 1 } } }, { $group: { _id: "$_id.d", visitors: { $sum: 1 }, views: { $sum: "$n" } } }],
      hours: [pv, { $group: { _id: { $hour: { date: "$at", timezone: TZ } }, n: { $sum: 1 } } }],
      devices: [{ $group: { _id: { s: "$sid", d: "$device" } } }, { $group: { _id: "$_id.d", n: { $sum: 1 } } }],
      referrers: [pv, { $match: { "props.ref": { $exists: true } } }, { $group: { _id: "$props.ref", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 10 }],
      categories: [pv, { $match: { "props.category": { $exists: true } } }, { $group: { _id: "$props.category", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 15 }],
      locations: [pv, { $match: { "props.location": { $exists: true } } }, { $group: { _id: "$props.location", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 15 }],
      searches: [{ $match: { name: "search" } }, { $group: { _id: "$props.q", n: { $sum: 1 }, empty: { $sum: { $cond: [{ $eq: ["$props.results", 0] }, 1, 0] } } } }, { $sort: { n: -1 } }, { $limit: 20 }],
      noResults: [{ $match: { name: "search", "props.results": 0 } }, { $group: { _id: "$props.q", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 20 }],
      products: [{ $match: { name: { $in: ["product_view", "add_to_cart"] } } },
        { $group: { _id: "$props.id", name: { $first: "$props.name" }, views: { $sum: { $cond: [{ $eq: ["$name", "product_view"] }, 1, 0] } }, carts: { $sum: { $cond: [{ $eq: ["$name", "add_to_cart"] }, 1, 0] } } } },
        { $sort: { views: -1, carts: -1 } }, { $limit: 15 }],
      funnel: [{ $group: { _id: "$sid", product: flag("product_view"), cart: flag("add_to_cart"), checkout: flag("begin_checkout"), purchase: flag("purchase") } },
        { $group: { _id: null, sessions: { $sum: 1 }, product: { $sum: "$product" }, cart: { $sum: "$cart" }, checkout: { $sum: "$checkout" }, purchase: { $sum: "$purchase" } } }],
      revenue: [{ $match: { name: "purchase" } }, { $group: { _id: null, orders: { $sum: 1 }, value: { $sum: "$props.value" } } }],
    } },
  ];
}

const first = (a: any[]) => (Array.isArray(a) && a[0]) || {};
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const ymd = (ms: number) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10); // the date in India

/** Turns the facet answer into what the admin page shows. Missing days are filled with zeros so charts have no gaps. */
export function shapeSummary(f: any, days: number, now: number = Date.now()) {
  const dailyMap = new Map<string, any>((f?.daily || []).map((r: any) => [r._id, r]));
  const daily = Array.from({ length: days }, (_, i) => {
    const d = ymd(now - (days - 1 - i) * 86_400_000);
    const r = dailyMap.get(d);
    return { date: d, visitors: r?.visitors ?? 0, views: r?.views ?? 0 };
  });
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, views: (f?.hours || []).find((r: any) => r._id === h)?.n ?? 0 }));
  const fun = first(f?.funnel), sessions = Number(fun.sessions) || 0;
  const steps = [["Visited", sessions], ["Looked at a product", fun.product], ["Added to cart", fun.cart], ["Started checkout", fun.checkout], ["Placed an order", fun.purchase]]
    .map(([label, n]: any, i, all) => ({ label, sessions: Number(n) || 0, ofAll: pct(Number(n) || 0, sessions), ofPrev: i === 0 ? 100 : pct(Number(n) || 0, Number(all[i - 1][1]) || 0) }));
  const rev = first(f?.revenue);
  const named = (rows: any[], extra: (r: any) => object = () => ({})) => (rows || []).filter((r) => r._id != null && r._id !== "").map((r) => ({ name: String(r._id), n: r.n, ...extra(r) }));
  const devTotal = (f?.devices || []).reduce((s: number, r: any) => s + r.n, 0);
  return {
    days,
    visitors: first(f?.visitors).n ?? 0,
    sessions: first(f?.sessions).n ?? 0,
    views: first(f?.views).n ?? 0,
    orders: rev.orders ?? 0,
    revenue: Math.round((rev.value ?? 0) * 100) / 100,
    conversion: pct(Number(fun.purchase) || 0, sessions),
    daily, hours, funnel: steps,
    devices: (f?.devices || []).map((r: any) => ({ name: r._id || "unknown", n: r.n, pct: pct(r.n, devTotal) })).sort((a: any, b: any) => b.n - a.n),
    referrers: named(f?.referrers),
    categories: named(f?.categories),
    locations: named(f?.locations),
    searches: named(f?.searches, (r) => ({ empty: r.empty ?? 0 })),
    noResults: named(f?.noResults),
    products: (f?.products || []).filter((r: any) => r._id).map((r: any) => ({ id: r._id, name: r.name || r._id, views: r.views, carts: r.carts, cartRate: pct(r.carts, r.views) })),
  };
}
