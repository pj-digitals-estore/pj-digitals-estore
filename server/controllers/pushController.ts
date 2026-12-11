import { Request, Response } from "express";
import PushSubscription from "../models/PushSubscription.js";
import User from "../models/User.js";
import { sendError } from "../utils/http.js";
import { isPushEndpoint, sendWebPush, vapidFromEnv } from "../utils/webpush.js";
import { cleanPrefs } from "../utils/pushPolicy.js";

const MAX_DEVICES = 10; // per person: a phone, a laptop, a tablet... older ones are dropped first

// GET /api/push/key  -> { enabled, key }
export const getPushKey = (_req: Request, res: Response) => {
  const v = vapidFromEnv();
  res.json({ success: true, data: { enabled: !!v, key: v?.publicKey || "" } });
};

// POST /api/push/subscribe  body: { subscription: { endpoint, keys: { p256dh, auth } } }
export const subscribe = async (req: Request, res: Response) => {
  try {
    if (!vapidFromEnv()) return res.status(503).json({ success: false, message: "Device alerts are not set up on this server yet." });
    const s = req.body?.subscription;
    const p256dh = s?.keys?.p256dh, auth = s?.keys?.auth;
    if (!isPushEndpoint(s?.endpoint) || typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) {
      return res.status(400).json({ success: false, message: "That device could not be registered." });
    }
    await PushSubscription.findOneAndUpdate(
      { endpoint: s.endpoint },
      { user: req.user._id, endpoint: s.endpoint, keys: { p256dh, auth }, userAgent: String(req.headers["user-agent"] || "").slice(0, 200), failures: 0 },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    const mine = await PushSubscription.find({ user: req.user._id }).sort("-updatedAt").select("_id");
    if (mine.length > MAX_DEVICES) await PushSubscription.deleteMany({ _id: { $in: mine.slice(MAX_DEVICES).map((m) => m._id) } });
    res.json({ success: true, message: "Alerts are on for this device." });
  } catch (error) {
    sendError(res, error, "Failed to turn on alerts");
  }
};

// POST /api/push/unsubscribe  body: { endpoint }
export const unsubscribe = async (req: Request, res: Response) => {
  try {
    if (typeof req.body?.endpoint === "string") await PushSubscription.deleteOne({ endpoint: req.body.endpoint, user: req.user._id });
    res.json({ success: true, message: "Alerts are off for this device." });
  } catch (error) {
    sendError(res, error, "Failed to turn off alerts");
  }
};

// GET /api/push/prefs  -> { muted, quiet, devices }
export const getPrefs = async (req: Request, res: Response) => {
  try {
    const [user, devices] = await Promise.all([User.findById(req.user._id).select("pushPrefs"), PushSubscription.countDocuments({ user: req.user._id })]);
    res.json({ success: true, data: { ...cleanPrefs(user?.pushPrefs), devices } });
  } catch (error) {
    sendError(res, error, "Failed to load alert settings");
  }
};

// PUT /api/push/prefs  body: { muted: [type], quiet: { enabled, from, to, tz } }
export const savePrefs = async (req: Request, res: Response) => {
  try {
    const prefs = cleanPrefs(req.body);
    await User.updateOne({ _id: req.user._id }, { $set: { pushPrefs: prefs } });
    res.json({ success: true, data: prefs });
  } catch (error) {
    sendError(res, error, "Failed to save alert settings");
  }
};

// POST /api/push/test  -> sends one alert to the caller's own devices (ignores mute and quiet hours: it is for checking that alerts work)
export const sendTest = async (req: Request, res: Response) => {
  try {
    if (!vapidFromEnv()) return res.status(503).json({ success: false, message: "Device alerts are not set up on this server yet." });
    const subs = await PushSubscription.find({ user: req.user._id });
    if (!subs.length) return res.status(400).json({ success: false, message: "No device has alerts turned on yet." });
    const results = await Promise.all(subs.map((s) => sendWebPush({ endpoint: s.endpoint, keys: { p256dh: s.keys!.p256dh, auth: s.keys!.auth } }, { title: "Alerts are working", body: "You will see order and delivery updates here.", url: "/notifications", tag: "test", type: "system" }, { urgency: "normal", ttl: 600 })));
    const gone = subs.filter((_, i) => results[i] === "gone").map((s) => s._id);
    if (gone.length) await PushSubscription.deleteMany({ _id: { $in: gone } });
    const sent = results.filter((r) => r === "sent").length;
    res.json({ success: sent > 0, sent, message: sent ? `Sent to ${sent} device${sent === 1 ? "" : "s"}.` : "The test could not be delivered. Turn alerts off and on again." });
  } catch (error) {
    sendError(res, error, "Failed to send the test alert");
  }
};
