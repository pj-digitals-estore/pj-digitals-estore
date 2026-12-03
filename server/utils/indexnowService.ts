// The one shared IndexNow queue for this server, plus the small helpers the controllers call.
import { siteUrl } from "./brand.js";
import { createIndexNow, KEY_RE } from "./indexnow.js";
import { productPath } from "./seo.js";

/** INDEXNOW_KEY if it is set and valid, otherwise "" (the feature is then off). */
export const configuredKey = (): string => {
  const k = (process.env.INDEXNOW_KEY || "").trim();
  return KEY_RE.test(k) ? k : "";
};
export const keyIsSetButInvalid = (): boolean => !!(process.env.INDEXNOW_KEY || "").trim() && !configuredKey();

export const indexNow = createIndexNow({ key: configuredKey, site: () => siteUrl() });

/** Tell the search engines a product page was added, changed or removed. Never throws, never waits. */
export const notifyProduct = (p: { _id?: unknown; name?: string } | null | undefined): void => {
  try { if (p?._id) indexNow.notify(`${siteUrl()}${productPath({ _id: p._id, name: p.name })}`); } catch { /* a search-engine ping must never break a shop action */ }
};
/** Same for a shop page. */
export const notifyShop = (id: unknown): void => {
  try { if (id) indexNow.notify(`${siteUrl()}/shop?shop=${String(id)}`); } catch { /* see above */ }
};
