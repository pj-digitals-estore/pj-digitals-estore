import { Request, Response } from "express";
import { rankedCategories } from "../utils/categories.js";
import { rankedLocations } from "../utils/locations.js";
import { searchList, sortForBrowse } from "../utils/listRank.js";

// Public search over a growing list. GET /api/categories?q=&limit=&sort=ranked|az  (same for /api/locations)
// Always returns the total, so a screen knows whether it is looking at everything.
const make = (load: typeof rankedCategories) => async (req: Request, res: Response) => {
  const all = await load();
  const found = searchList(all, req.query.q, Number(req.query.limit) || 12);
  const data = sortForBrowse(found, String(req.query.sort || "ranked")).map((r) => ({ name: r.name, pinned: r.pinned, isNew: r.isNew }));
  res.json({ success: true, data, total: all.length });
};

export const searchCategories = make(rankedCategories);
export const searchLocations = make(rankedLocations);
