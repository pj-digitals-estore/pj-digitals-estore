import express from "express";
import { protect } from "../middleware/auth.js";
import { validateObjectId } from "../middleware/validate.js";
import {
  addPushToken,
  getMe,
  getMeta,
  removePushToken,
} from "../controllers/meController.js";
import {
  deleteNotification,
  getNotifications,
  markAllRead,
  markRead,
} from "../controllers/notificationController.js";
import {
  createTicket,
  getMyTickets,
  getTicket,
  replyToTicket,
} from "../controllers/supportController.js";
import { getPrefs, getPushKey, savePrefs, sendTest, subscribe, unsubscribe } from "../controllers/pushController.js";
import { searchCategories, searchLocations } from "../controllers/listController.js";
import { forgetVisitor, ingestEvents } from "../controllers/analyticsController.js";
import { getPublicAds, trackClick, trackImpressions } from "../controllers/adController.js";

// /api/meta  (public)
export const MetaRouter = express.Router();
MetaRouter.get("/", getMeta);

// /api/categories and /api/locations  (public search: pickers and browse screens on long lists)
export const PublicCategoriesRouter = express.Router();
PublicCategoriesRouter.get("/", searchCategories);
export const PublicLocationsRouter = express.Router();
PublicLocationsRouter.get("/", searchLocations);

// /api/analytics  (public; consent is checked in the browser, the master switch on the server)
export const AnalyticsRouter = express.Router();
AnalyticsRouter.post("/events", express.text({ type: "text/plain", limit: "32kb" }), express.json({ limit: "32kb" }), ingestEvents);
AnalyticsRouter.delete("/me", express.text({ type: "text/plain", limit: "4kb" }), express.json({ limit: "4kb" }), forgetVisitor);

// /api/ads  (public, running + approved ads)
export const PublicAdsRouter = express.Router();
PublicAdsRouter.get("/", getPublicAds);
PublicAdsRouter.post("/impressions", trackImpressions);
PublicAdsRouter.post("/:id/click", validateObjectId("id"), trackClick);

// /api/me
export const MeRouter = express.Router();
MeRouter.use(protect);
MeRouter.get("/", getMe);
MeRouter.put("/push-token", addPushToken);
MeRouter.delete("/push-token", removePushToken);

// /api/notifications
export const NotificationRouter = express.Router();
NotificationRouter.use(protect);
NotificationRouter.get("/", getNotifications);
NotificationRouter.put("/read-all", markAllRead);
NotificationRouter.put("/:id/read", validateObjectId("id"), markRead);
NotificationRouter.delete("/:id", validateObjectId("id"), deleteNotification);

// /api/push  (device alerts for browsers and installed web apps)
export const PushRouter = express.Router();
PushRouter.get("/key", getPushKey);
PushRouter.use(protect);
PushRouter.post("/subscribe", subscribe);
PushRouter.post("/unsubscribe", unsubscribe);
PushRouter.get("/prefs", getPrefs);
PushRouter.put("/prefs", savePrefs);
PushRouter.post("/test", sendTest);

// /api/support  (customers, shop owners and drivers)
export const SupportRouter = express.Router();
SupportRouter.use(protect);
SupportRouter.get("/", getMyTickets);
SupportRouter.post("/", createTicket);
SupportRouter.get("/:id", validateObjectId("id"), getTicket);
SupportRouter.post("/:id/messages", validateObjectId("id"), replyToTicket);
