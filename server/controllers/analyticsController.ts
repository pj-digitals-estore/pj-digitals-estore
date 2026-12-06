import { Request, Response } from "express";
import AnalyticsEvent from "../models/AnalyticsEvent.js";
import { sendError } from "../utils/http.js";
import { getSettings } from "../utils/settings.js";
import { ID_RE, cleanBatch, safeCell } from "../utils/analytics.js";
import { shapeSummary, summaryPipeline } from "../utils/analyticsReport.js";
import { toCsv } from "../utils/payouts.js";

const parseBody = (req: Request) => {
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return null; } } // sendBeacon posts text/plain
  return req.body;
};

// POST /api/analytics/events  (public)  { vid, sid, device, events: [{ n, t, p }] }
// Always answers 204: a visitor's browser never needs to know or retry. Nothing is stored when the admin switched analytics off.
export const ingestEvents = async (req: Request, res: Response) => {
  try {
    const s = await getSettings().catch(() => null);
    if (s && s.analyticsEnabled === false) return void res.status(204).end();
    const batch = cleanBatch(parseBody(req));
    if (batch && batch.events.length) {
      await AnalyticsEvent.insertMany(batch.events.map((e) => ({ at: e.at, vid: batch.vid, sid: batch.sid, name: e.name, device: batch.device, props: e.props })), { ordered: false });
    }
    res.status(204).end();
  } catch {
    res.status(204).end();
  }
};

// DELETE /api/analytics/me  { vid }  (public) - the visitor withdrew consent: remove everything stored under their random id
export const forgetVisitor = async (req: Request, res: Response) => {
  try {
    const body = parseBody(req);
    const vid = String(body?.vid ?? "");
    if (!ID_RE.test(vid)) return void res.status(400).json({ success: false, message: "Missing visitor id" });
    const r = await AnalyticsEvent.deleteMany({ vid });
    res.json({ success: true, deleted: r.deletedCount ?? 0 });
  } catch (error) {
    sendError(res, error, "Failed to delete analytics data");
  }
};

const daysOf = (v: unknown) => Math.min(365, Math.max(1, Math.floor(Number(v)) || 30));
const sinceIndia = (days: number) => { // midnight India time, (days - 1) days ago
  const now = Date.now(), ist = now + 5.5 * 3600e3;
  const midnight = ist - (ist % 86_400_000) - 5.5 * 3600e3;
  return new Date(midnight - (days - 1) * 86_400_000);
};

// GET /api/admin/analytics/summary?days=30
export const analyticsSummary = async (req: Request, res: Response) => {
  try {
    const days = daysOf(req.query.days);
    const [facet] = await AnalyticsEvent.aggregate(summaryPipeline(sinceIndia(days)));
    res.json({ success: true, data: shapeSummary(facet, days) });
  } catch (error) {
    sendError(res, error, "Failed to load analytics");
  }
};

// GET /api/admin/analytics/export.csv?days=30&type=events|searches
export const analyticsExport = async (req: Request, res: Response) => {
  try {
    const days = daysOf(req.query.days);
    const from = sinceIndia(days);
    let rows: Record<string, any>[];
    if (req.query.type === "searches") {
      const r: any[] = await AnalyticsEvent.aggregate([{ $match: { name: "search", at: { $gte: from } } }, { $group: { _id: "$props.q", searches: { $sum: 1 }, no_results: { $sum: { $cond: [{ $eq: ["$props.results", 0] }, 1, 0] } } } }, { $sort: { searches: -1 } }, { $limit: 5000 }]);
      rows = r.map((x) => ({ search: safeCell(x._id), searches: x.searches, no_results: x.no_results }));
    } else {
      const r: any[] = await AnalyticsEvent.find({ at: { $gte: from } }).sort({ at: -1 }).limit(50_000).lean();
      rows = r.map((x) => ({ time: x.at.toISOString(), visitor: String(x.vid).slice(0, 8), session: String(x.sid).slice(0, 8), device: x.device, event: x.name, ...Object.fromEntries(["path", "q", "results", "id", "name", "category", "location", "ref", "price", "qty", "items", "value", "method"].map((k) => [k, safeCell(x.props?.[k])])) }));
    }
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="analytics-${req.query.type === "searches" ? "searches" : "events"}.csv"`);
    res.send("﻿" + (rows.length ? toCsv(rows) : "time,event"));
  } catch (error) {
    sendError(res, error, "Failed to export analytics");
  }
};
