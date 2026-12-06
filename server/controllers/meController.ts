import { activeDeliveryRules, rankedLocations } from "../utils/locations.js";
import { META_CAP } from "../utils/listRank.js";
import { publicDsn } from "../utils/errorReport.js";
import { Request, Response } from "express";
import User from "../models/User.js";
import Shop from "../models/Shop.js";
import DeliveryPartner from "../models/DeliveryPartner.js";
import Notification from "../models/Notification.js";
import { rankedCategories } from "../utils/categories.js";
import { publicBrand } from "../utils/brand.js";
import {
  AD_STATUSES,
  CANCEL_REASONS,
  DELIVERY_STATUSES,
  ORDER_STATUSES,
  PARTNER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  ROLES,
  SETTLEMENT_STATUSES,
  SHOP_STATUSES,
  TICKET_CATEGORIES,
  TICKET_STATUSES,
  VEHICLE_TYPES,
} from "../types/index.js";
import { sendError } from "../utils/http.js";
import { getSettings } from "../utils/settings.js";
import { razorpayConfigured } from "../utils/razorpay.js";

// GET /api/me
// Everything an app needs right after Clerk login: the DB user, their role,
// shop / delivery-partner profile (with approval status) and unread count.
export const getMe = async (req: Request, res: Response) => {
  try {
    const [shop, deliveryPartner, unreadNotifications] = await Promise.all([
      Shop.findOne({ owner: req.user._id }),
      DeliveryPartner.findOne({ user: req.user._id }),
      Notification.countDocuments({ user: req.user._id, isRead: false }),
    ]);

    res.json({
      success: true,
      data: {
        user: req.user,
        shop,
        deliveryPartner,
        unreadNotifications,
      },
    });
  } catch (error) {
    sendError(res, error, "Failed to load profile");
  }
};

// PUT /api/me/push-token   body: { token }   (Expo push token)
export const addPushToken = async (req: Request, res: Response) => {
  try {
    const { token } = req.body;
    if (typeof token !== "string" || !token.trim()) {
      return res.status(400).json({ success: false, message: "token is required" });
    }
    await User.updateOne({ _id: req.user._id }, { $addToSet: { pushTokens: token.trim() } });
    res.json({ success: true, message: "Push token saved" });
  } catch (error) {
    sendError(res, error, "Failed to save push token");
  }
};

// DELETE /api/me/push-token   body: { token }   (call on logout)
export const removePushToken = async (req: Request, res: Response) => {
  try {
    await User.updateOne({ _id: req.user._id }, { $pull: { pushTokens: req.body.token } });
    res.json({ success: true, message: "Push token removed" });
  } catch (error) {
    sendError(res, error, "Failed to remove push token");
  }
};

// GET /api/meta  (public) - the shared enum values every app must agree on
export const getMeta = async (_req: Request, res: Response) => {
  const settings = await getSettings().catch(() => null);
  // Long lists: only the first META_CAP (pinned, then by the admin's chosen order) travel here. The rest is found with /api/categories?q= and /api/locations?q=
  const [cats, locs] = await Promise.all([rankedCategories(), rankedLocations()]);
  res.json({
    success: true,
    data: {
      categories: cats.slice(0, META_CAP).map((c) => c.name),
      categoriesTotal: cats.length,
      newCategories: cats.filter((c) => c.isNew).map((c) => c.name).slice(0, 20),
      brand: publicBrand(),
      monitoring: { dsn: publicDsn() },
      locations: locs.slice(0, META_CAP).map((l) => l.name),
      locationsTotal: locs.length,
      newLocations: locs.filter((l) => l.isNew).map((l) => l.name).slice(0, 20),
      deliveryRules: await activeDeliveryRules({ shippingCost: Number(settings?.shippingCost ?? 0), freeShippingThreshold: Number(settings?.freeShippingThreshold ?? 0) }),
      roles: ROLES,
      orderStatuses: ORDER_STATUSES,
      paymentStatuses: PAYMENT_STATUSES,
      paymentMethods: PAYMENT_METHODS,
      // which options the checkout screen should offer
      apiVersion: "4.1", // lets the web app detect an outdated server
      cashOnDelivery: settings ? settings.allowCod : true,
      onlinePayments: razorpayConfigured(),
      // shown on the storefront when an admin sets them
      announcement: settings?.announcement ?? "",
      supportPhone: settings?.supportPhone ?? "",
      supportEmail: settings?.supportEmail ?? "",
      freeShippingThreshold: settings?.freeShippingThreshold ?? 0,
      shippingCost: settings?.shippingCost ?? 0, // default delivery fee per CHECKOUT (a location can override it)
      codMaxAmount: settings?.codMaxAmount ?? 0,
      gstRegistered: settings?.gstRegistered ?? false,
      gstin: settings?.gstRegistered ? settings.gstin : "",
      analytics: { enabled: settings?.analyticsEnabled !== false },
      // storefront theme: the admin can force a season on/off or move the festival dates
      theme: (() => {
        let dates = {};
        try { dates = settings?.seasonDates ? JSON.parse(settings.seasonDates) : {}; } catch { /* ignore a bad value */ }
        let greetings = {};
        try { greetings = settings?.festivalGreetings ? JSON.parse(settings.festivalGreetings) : {}; } catch { /* ignore a bad value */ }
        let enabled = {};
        try { enabled = settings?.festivalsEnabled ? JSON.parse(settings.festivalsEnabled) : {}; } catch { /* ignore a bad value */ }
        return { override: settings?.themeOverride ?? "auto", dates, enabled, fx: settings?.festivalFx ?? "auto", intensity: settings?.festivalFxIntensity ?? 0.8, decor: settings?.festivalDecor !== false, greetings };
      })(),
      cancelReasons: {
        customer: CANCEL_REASONS.customer.map(([value, label]) => ({ value, label })),
        shop: CANCEL_REASONS.shop.map(([value, label]) => ({ value, label })),
      },
      deliveryStatuses: DELIVERY_STATUSES,
      shopStatuses: SHOP_STATUSES,
      partnerStatuses: PARTNER_STATUSES,
      adStatuses: AD_STATUSES,
      ticketStatuses: TICKET_STATUSES,
      ticketCategories: TICKET_CATEGORIES,
      settlementStatuses: SETTLEMENT_STATUSES,
      vehicleTypes: VEHICLE_TYPES,
      // UI label hints
      orderStatusLabels: {
        placed: "Placed",
        processing: "Processing",
        shipping: "Dispatched",
        delivered: "Delivered",
        cancelled: "Cancelled",
      },
    },
  });
};
