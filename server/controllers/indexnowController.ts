import { Request, Response } from "express";
import { logActivity } from "../utils/activity.js";
import { configuredKey, indexNow, keyIsSetButInvalid } from "../utils/indexnowService.js";
import { siteEntries } from "./seoController.js";

// GET /seo/indexnow-key/<key>.txt   (the website's nginx shows it at https://yourdomain/<key>.txt)
// Search engines fetch this to check that the key belongs to this website. Only the configured key answers.
export const indexNowKeyFile = (req: Request, res: Response) => {
  const key = configuredKey();
  if (!key || String(req.params.file || "") !== `${key}.txt`) return res.status(404).type("text/plain").send("Not found");
  res.type("text/plain; charset=utf-8").set("Cache-Control", "public, max-age=3600").send(key);
};

// GET /api/admin/indexnow
export const adminIndexNowStatus = (_req: Request, res: Response) => {
  res.json({ success: true, data: { ...indexNow.status(), keyInvalid: keyIsSetButInvalid() } });
};

// POST /api/admin/indexnow/submit-all   sends every page in the sitemap, at most once an hour
export const adminIndexNowSubmitAll = async (req: Request, res: Response) => {
  try {
    const urls = (await siteEntries()).map((e) => e.loc);
    const r = await indexNow.submitAll(urls);
    if (r.ok) await logActivity(req, "indexnow.submit_all", undefined, undefined, { sent: r.sent, batches: r.batches });
    res.status(r.ok ? 200 : /wait about/.test(r.message) ? 429 : 400).json({ success: r.ok, message: r.message, data: { sent: r.sent, batches: r.batches, status: indexNow.status() } });
  } catch (e) {
    console.error("indexnow submit-all failed:", (e as Error).message);
    res.status(500).json({ success: false, message: "Could not build the page list. Try again in a moment." });
  }
};
