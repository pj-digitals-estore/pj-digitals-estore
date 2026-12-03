// IndexNow: tells Bing, Yandex, Naver, Seznam and Yep the moment a page is added, changed or removed.
// Google does not take part; it keeps using the sitemap and Search Console.
//
// Off unless INDEXNOW_KEY is set. It never slows a request down: changes go into a queue and are sent
// in one batch about every 30 seconds. A page is sent at most once per 10 minutes, but a change made
// during that wait is kept and sent afterwards, so the last state always reaches the search engines.
// This file has no database or framework imports, so it can be tested on its own.

export const KEY_RE = /^[A-Za-z0-9-]{8,128}$/;      // the protocol: 8 to 128 letters, digits or dashes
export const MAX_BATCH = 10_000;                      // the protocol: at most 10,000 URLs per request
export const ENDPOINT = "https://api.indexnow.org/indexnow";

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number }>;

export interface IndexNowOptions {
  key: () => string;                 // "" when not configured or not valid
  site: () => string;                // https://yourdomain, no trailing slash
  fetchFn?: FetchLike;
  endpoint?: string;
  now?: () => number;
  flushMs?: number;                  // wait before sending a batch (default 30 s)
  cooldownMs?: number;               // minimum gap between two sends of the same page (default 10 min)
  maxPending?: number;               // safety cap on the queue (default 50,000)
  schedule?: (fn: () => void, ms: number) => unknown;
  log?: (message: string) => void;
}

export interface SubmitResult { ok: boolean; sent: number; batches: number; status?: number; message: string }

const MIN = 60_000;
const origin = (u: string): string => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.origin : ""; } catch { return ""; } };

/** What a response code means for the person running the shop. */
export function explain(status: number, site: string, key: string): string {
  switch (status) {
    case 200: return "Accepted.";
    case 202: return "Accepted. The search engine is still checking the key file and will use the pages once it has.";
    case 400: return "A search engine refused the request as badly formed (400).";
    case 403: return `The key was not accepted (403). Open ${site}/${key}.txt in a browser: it must show exactly the key, with no redirect.`;
    case 422: return "A search engine refused some of the addresses (422). Every address must start with your own website address.";
    case 429: return "Too many requests (429). It will try again later by itself.";
    default: return status >= 500 ? `The search engine had a problem (${status}). It will try again later by itself.` : `Unexpected answer (${status}).`;
  }
}

export function createIndexNow(o: IndexNowOptions) {
  const now = o.now ?? Date.now;
  const flushMs = o.flushMs ?? 30_000;
  const cooldownMs = o.cooldownMs ?? 10 * MIN;
  const maxPending = o.maxPending ?? 50_000;
  const endpoint = o.endpoint ?? ENDPOINT;
  const fetchFn: FetchLike = o.fetchFn ?? ((url, init) => fetch(url, init as RequestInit) as Promise<{ status: number }>);
  const schedule = o.schedule ?? ((fn: () => void, ms: number) => { const t = setTimeout(fn, ms); (t as { unref?: () => void }).unref?.(); return t; });
  const log = o.log ?? ((m: string) => console.log("[indexnow] " + m));

  const pending = new Set<string>();
  const lastSent = new Map<string, number>();
  let timer: unknown = null, inflight = false, backoffUntil = 0, failures = 0;
  const st = {
    sentTotal: 0, submissions: 0, dropped: 0, skippedOff: 0, lastAllAt: 0,
    last: null as null | { at: number; status: number; urls: number; note: string },
    lastError: "" as string, lastErrorAt: 0,
  };

  const enabled = () => !!o.key() && !!origin(o.site());

  const post = async (urls: string[]): Promise<{ status: number }> => {
    const site = o.site(), key = o.key();
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15_000);
    try {
      return await fetchFn(endpoint, {
        method: "POST", signal: ctl.signal,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ host: new URL(site).host, key, keyLocation: `${site}/${key}.txt`, urlList: urls }),
      });
    } finally { clearTimeout(t); }
  };

  const arm = () => {
    if (timer || !pending.size) return;
    const wait = Math.max(flushMs, backoffUntil - now());
    timer = schedule(() => { timer = null; void flush(); }, wait);
  };

  const accepted = (urls: string[], status: number) => {
    const t = now();
    for (const u of urls) { pending.delete(u); lastSent.set(u, t); }
    if (lastSent.size > 100_000) for (const [u, at] of lastSent) if (t - at > cooldownMs) lastSent.delete(u);
    st.sentTotal += urls.length; st.submissions++; failures = 0; st.lastError = "";
    st.last = { at: t, status, urls: urls.length, note: explain(status, o.site(), o.key()) };
  };
  const failed = (urls: string[], status: number, detail?: string) => {
    const t = now(), site = o.site(), key = o.key();
    st.lastError = detail || explain(status, site, key); st.lastErrorAt = t;
    log(`submit failed (${status || "no answer"}): ${st.lastError}`);
    if (status === 400 || status === 422) { for (const u of urls) pending.delete(u); return; }   // retrying cannot help
    const wait = status === 403 ? 30 * MIN : Math.min(60 * MIN, (status === 429 ? 15 : 5) * MIN * 2 ** Math.min(failures, 3));
    failures++; backoffUntil = t + wait;
  };

  /** Queue pages that changed. Never throws and never waits. Returns how many were newly queued. */
  const notify = (input: string | string[]): number => {
    const list = Array.isArray(input) ? input : [input];
    if (!enabled()) { st.skippedOff += list.length; return 0; }
    const mine = origin(o.site()); let queued = 0;
    for (const u of list) {
      if (typeof u !== "string" || u.length > 2048 || origin(u) !== mine) { st.dropped++; continue; }
      if (pending.has(u)) continue;
      if (pending.size >= maxPending) { st.dropped++; continue; }
      pending.add(u); queued++;
    }
    arm();
    return queued;
  };

  /** Send what is due now. Called by the timer; safe to call by hand. */
  async function flush(): Promise<void> {
    if (inflight || !enabled() || !pending.size) return;
    const t = now();
    if (t < backoffUntil) { arm(); return; }
    const due: string[] = [];
    for (const u of pending) {
      if (due.length >= MAX_BATCH) break;
      const at = lastSent.get(u);
      if (at === undefined || t - at >= cooldownMs) due.push(u);
    }
    if (!due.length) { arm(); return; }
    inflight = true;
    try {
      const r = await post(due);
      if (r.status === 200 || r.status === 202) accepted(due, r.status); else failed(due, r.status);
    } catch (e) { failed(due, 0, `Could not reach the search engine (${(e as Error).message}). It will try again later by itself.`); }
    finally { inflight = false; arm(); }
  }

  /** Send a whole list now (the admin button). Allowed once an hour, in batches of 10,000. */
  async function submitAll(urls: string[]): Promise<SubmitResult> {
    if (!enabled()) return { ok: false, sent: 0, batches: 0, message: "IndexNow is off. Set INDEXNOW_KEY on the server first." };
    const t = now();
    if (st.lastAllAt && t - st.lastAllAt < 60 * MIN) {
      const wait = Math.ceil((60 * MIN - (t - st.lastAllAt)) / MIN);
      return { ok: false, sent: 0, batches: 0, message: `All pages were sent recently. Please wait about ${wait} more minute${wait === 1 ? "" : "s"}.` };
    }
    const mine = origin(o.site());
    const list = [...new Set(urls)].filter((u) => typeof u === "string" && u.length <= 2048 && origin(u) === mine);
    if (!list.length) return { ok: false, sent: 0, batches: 0, message: "There are no pages to send." };
    let sent = 0, batches = 0;
    for (let i = 0; i < list.length; i += MAX_BATCH) {
      const chunk = list.slice(i, i + MAX_BATCH);
      try {
        const r = await post(chunk);
        if (r.status !== 200 && r.status !== 202) { failed(chunk, r.status); return { ok: false, sent, batches, status: r.status, message: st.lastError }; }
        accepted(chunk, r.status); sent += chunk.length; batches++;
      } catch (e) {
        failed(chunk, 0, `Could not reach the search engine (${(e as Error).message}).`);
        return { ok: false, sent, batches, message: st.lastError };
      }
    }
    st.lastAllAt = t;
    return { ok: true, sent, batches, status: 200, message: `Sent ${sent} page${sent === 1 ? "" : "s"} to the search engines.` };
  }

  const status = () => {
    const site = o.site(), key = o.key(), t = now();
    return {
      enabled: enabled(), site, keyFileUrl: key ? `${site}/${key}.txt` : "",
      pending: pending.size, sentTotal: st.sentTotal, submissions: st.submissions, dropped: st.dropped,
      last: st.last ? { at: new Date(st.last.at).toISOString(), status: st.last.status, urls: st.last.urls, note: st.last.note } : null,
      lastError: st.lastError, lastErrorAt: st.lastErrorAt ? new Date(st.lastErrorAt).toISOString() : null,
      retryAt: backoffUntil > t ? new Date(backoffUntil).toISOString() : null,
      allAgainAt: st.lastAllAt && t - st.lastAllAt < 60 * MIN ? new Date(st.lastAllAt + 60 * MIN).toISOString() : null,
    };
  };

  return { notify, flush, submitAll, status, _pending: () => [...pending] };
}
