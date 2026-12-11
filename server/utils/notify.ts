import Notification from "../models/Notification.js";
import User from "../models/User.js";
import PushSubscription from "../models/PushSubscription.js";
import { alertOps, escapeHtml } from "./telegram.js";
import { sendWebPush, vapidFromEnv } from "./webpush.js";
import { pushMessage, shouldPush } from "./pushPolicy.js";

type Payload = {
  type: string; // order | delivery | shop | payment | support | system
  title: string;
  body?: string;
  data?: Record<string, any>;
};

const sendExpoPush = async (messages: any[]) => {
  for (let i = 0; i < messages.length; i += 100) {
    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(messages.slice(i, i + 100)),
    });
  }
};

/**
 * Stores an in-app notification for each user and (best effort) pushes it to
 * their phones through Expo. Never throws - a failed notification must not
 * fail the request that triggered it.
 */
export const notify = async (userIds: any, payload: Payload) => {
  try {
    const ids = (Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean);
    if (!ids.length) return;

    await Notification.insertMany(ids.map((user) => ({ user, ...payload })));

    const users = await User.find({ _id: { $in: ids } }).select("pushTokens role pushPrefs");
    void pushToBrowsers(users, payload); // browsers and installed web apps; never awaited, never throws
    const messages = users.flatMap((u: any) =>
      (u.pushTokens || []).map((to: string) => ({
        to,
        title: payload.title,
        body: payload.body,
        data: payload.data,
        sound: "default",
      })),
    );
    if (messages.length) await sendExpoPush(messages);
  } catch (error) {
    console.error("notify failed:", error);
  }
};

const URGENT = new Set(["order", "delivery", "payment"]);

/** Sends the alert to every browser the person turned alerts on for. Gone devices are removed; repeat failures too. */
export const pushToBrowsers = async (users: any[], payload: Payload) => {
  try {
    if (!vapidFromEnv()) return;
    const now = new Date();
    const byId = new Map(users.map((u: any) => [String(u._id), u]));
    const allowed = users.filter((u: any) => shouldPush({ prefs: u.pushPrefs, type: payload.type, role: u.role, now })).map((u: any) => u._id);
    if (!allowed.length) return;
    const subs = await PushSubscription.find({ user: { $in: allowed } });
    const queue = [...subs];
    const sent: any[] = [], gone: any[] = [], failed: any[] = [];
    const worker = async () => {
      for (let s = queue.pop(); s; s = queue.pop()) {
        const user: any = byId.get(String(s.user));
        const r = await sendWebPush({ endpoint: s.endpoint, keys: { p256dh: s.keys!.p256dh, auth: s.keys!.auth } }, pushMessage(payload, user?.role), { urgency: URGENT.has(payload.type) ? "high" : "normal" });
        (r === "sent" ? sent : r === "gone" ? gone : failed).push(s._id);
      }
    };
    await Promise.all(Array.from({ length: Math.min(10, subs.length) }, worker));
    if (gone.length) await PushSubscription.deleteMany({ _id: { $in: gone } });
    if (sent.length) await PushSubscription.updateMany({ _id: { $in: sent } }, { $set: { failures: 0, lastSentAt: now } });
    if (failed.length) {
      await PushSubscription.updateMany({ _id: { $in: failed } }, { $inc: { failures: 1 } });
      await PushSubscription.deleteMany({ _id: { $in: failed }, failures: { $gte: 5 } });
    }
  } catch (error) {
    console.error("browser push failed:", error);
  }
};

export const notifyAdmins = async (payload: Payload) => {
  alertOps(`🔔 <b>${escapeHtml(payload.title)}</b>${payload.body ? "\n" + escapeHtml(payload.body) : ""}`);
  const admins = await User.find({ role: "admin" }).select("_id");
  await notify(admins.map((a) => a._id), payload);
};
