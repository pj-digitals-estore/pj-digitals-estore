import { analyticsExport, analyticsSummary } from "../controllers/analyticsController.js";
import { adminBrand } from "../controllers/brandController.js";
import { feedHealth } from "../controllers/feedController.js";
import { adminIndexNowStatus, adminIndexNowSubmitAll } from "../controllers/indexnowController.js";
import express from "express";
import { authorize, protect } from "../middleware/auth.js";
import { validateObjectId } from "../middleware/validate.js";
import upload from "../middleware/upload.js";
import {
  getDashboardStats,
  getUsers,
  updateUserRole,
} from "../controllers/adminController.js";
import {
  adminAssignDelivery,
  adminCancelDelivery,
  adminGetPartner,
  adminGetShop,
  adminListDeliveries,
  adminListPartners,
  adminListShops,
  adminSetPartnerStatus,
  adminSetShopStatus,
  getActivityLogs,
  getUserDetail,
} from "../controllers/adminOpsController.js";
import {
  createSettlement,
  createSettlementsBulk,
  exportSettlements,
  expireUnpaidOrders,
  listPayoutRequests,
  payoutsSummary,
  previewSettlement,
  resolvePayoutRequest,
  getSettlement,
  listPayments,
  listSettlements,
  reconciliation,
  salesReport,
  shopsReport,
  updateSettlement,
} from "../controllers/adminReportsController.js";
import { adminCreateAd, adminDeleteAd, adminListAds, adminModerateAd, adminUpdateAd } from "../controllers/adController.js";
import {
  adminAssignProduct,
  adminCreateDriver,
  adminCreateShop,
  adminDeleteShop,
  adminOverview,
  adminSetDeliveryStatus,
  adminSetPaymentStatus,
  adminUpdateDriver,
  adminUpdateShop,
  broadcast,
  getPlatformSettings,
  setUserActive,
  updatePlatformSettings,
} from "../controllers/adminManageController.js";
import {
  createDriverSettlement,
  driverPayoutsSummary,
  exportDriverSettlements,
  exportOrdersCsv,
  listDriverSettlements,
  previewDriverSettlement,
} from "../controllers/payoutController.js";
import {
  adminCreateCategory,
  adminDeleteCategory,
  adminListCategories,
  adminReorderCategories,
  adminUpdateCategory,
} from "../controllers/categoryController.js";
import {
  adminCreateLocation,
  adminDeleteLocation,
  adminListLocations,
  adminReorderLocations,
  adminUpdateLocation,
} from "../controllers/locationController.js";
import { insightsReport } from "../controllers/insightsController.js";
import { adminCreateCoupon, adminDeleteCoupon, adminCouponRedemptions, adminListCoupons, adminUpdateCoupon } from "../controllers/couponController.js";
import {
  adminCancelRefund,
  adminCompleteRefund,
  adminCreateRefund,
  adminLedger,
  adminLedgerBackfill,
  adminListRefunds,
} from "../controllers/refundController.js";
import { adminApproveReturn, adminListReturns, adminRejectReturn } from "../controllers/returnController.js";
import {
  adminListTickets,
  adminUpdateTicket,
} from "../controllers/supportController.js";

const AdminRouter = express.Router();

AdminRouter.use(protect, authorize("admin"));

// dashboard
AdminRouter.get("/stats", getDashboardStats);
AdminRouter.get("/overview", adminOverview);

// branding check (what brand.json says and any warnings)
AdminRouter.get("/brand", adminBrand);

// service locations
AdminRouter.get("/locations", adminListLocations);
AdminRouter.post("/locations", adminCreateLocation);
AdminRouter.put("/locations/order", adminReorderLocations); // before "/:id"
AdminRouter.put("/locations/:id", validateObjectId("id"), adminUpdateLocation);
AdminRouter.delete("/locations/:id", validateObjectId("id"), adminDeleteLocation);

// product categories
AdminRouter.get("/categories", adminListCategories);
AdminRouter.post("/categories", adminCreateCategory);
AdminRouter.put("/categories/order", adminReorderCategories); // before "/:id"
AdminRouter.put("/categories/:id", validateObjectId("id"), adminUpdateCategory);
AdminRouter.delete("/categories/:id", validateObjectId("id"), adminDeleteCategory);

// platform settings, broadcast
AdminRouter.get("/settings", getPlatformSettings);
AdminRouter.put("/settings", updatePlatformSettings);
AdminRouter.post("/broadcast", broadcast);

// users / customers
AdminRouter.get("/users", getUsers);
AdminRouter.get("/users/:id", validateObjectId("id"), getUserDetail);
AdminRouter.put("/users/:id/role", validateObjectId("id"), updateUserRole);
AdminRouter.put("/users/:id/active", validateObjectId("id"), setUserActive);

// shops
AdminRouter.get("/shops", adminListShops);
AdminRouter.post("/shops", upload.single("logo"), adminCreateShop);
AdminRouter.get("/shops/:id", validateObjectId("id"), adminGetShop);
AdminRouter.put("/shops/:id/status", validateObjectId("id"), adminSetShopStatus);
AdminRouter.put("/shops/:id", validateObjectId("id"), upload.single("logo"), adminUpdateShop);
AdminRouter.delete("/shops/:id", validateObjectId("id"), adminDeleteShop);
AdminRouter.put("/products/:id/assign", validateObjectId("id"), adminAssignProduct);

// delivery partners
AdminRouter.get("/delivery-partners", adminListPartners);
AdminRouter.post("/delivery-partners", upload.single("photo"), adminCreateDriver);
AdminRouter.get("/delivery-partners/:id", validateObjectId("id"), adminGetPartner);
AdminRouter.put("/delivery-partners/:id/status", validateObjectId("id"), adminSetPartnerStatus);
AdminRouter.put("/delivery-partners/:id", validateObjectId("id"), upload.single("photo"), adminUpdateDriver);

// deliveries
AdminRouter.get("/deliveries", adminListDeliveries);
AdminRouter.post("/deliveries", adminAssignDelivery);
AdminRouter.put("/deliveries/:id/cancel", validateObjectId("id"), adminCancelDelivery);
AdminRouter.put("/deliveries/:id/status", validateObjectId("id"), adminSetDeliveryStatus);
AdminRouter.put("/orders/:id/payment", validateObjectId("id"), adminSetPaymentStatus);

// advertisements
AdminRouter.get("/ads", adminListAds);
AdminRouter.post("/ads", upload.single("image"), adminCreateAd);
AdminRouter.put("/ads/:id/status", validateObjectId("id"), adminModerateAd);
AdminRouter.put("/ads/:id", validateObjectId("id"), upload.single("image"), adminUpdateAd);
AdminRouter.delete("/ads/:id", validateObjectId("id"), adminDeleteAd);

// support
AdminRouter.get("/tickets", adminListTickets);
AdminRouter.put("/tickets/:id", validateObjectId("id"), adminUpdateTicket);

// payments, reports, settlements
AdminRouter.get("/payments", listPayments);
AdminRouter.get("/coupons", adminListCoupons);
AdminRouter.post("/coupons", adminCreateCoupon);
AdminRouter.put("/coupons/:id", validateObjectId("id"), adminUpdateCoupon);
AdminRouter.get("/coupons/:id/redemptions", validateObjectId("id"), adminCouponRedemptions);
AdminRouter.delete("/coupons/:id", validateObjectId("id"), adminDeleteCoupon);
AdminRouter.get("/refunds", adminListRefunds);
AdminRouter.post("/refunds", adminCreateRefund);
AdminRouter.put("/refunds/:id/complete", validateObjectId("id"), adminCompleteRefund);
AdminRouter.put("/refunds/:id/cancel", validateObjectId("id"), adminCancelRefund);
AdminRouter.get("/returns", adminListReturns);
AdminRouter.put("/returns/:id/approve", validateObjectId("id"), adminApproveReturn);
AdminRouter.put("/returns/:id/reject", validateObjectId("id"), adminRejectReturn);
AdminRouter.get("/feed/health", feedHealth);
AdminRouter.get("/indexnow", adminIndexNowStatus);
AdminRouter.post("/indexnow/submit-all", adminIndexNowSubmitAll);
AdminRouter.get("/ledger", adminLedger);
AdminRouter.post("/ledger/backfill", adminLedgerBackfill);
AdminRouter.get("/analytics/summary", analyticsSummary);
AdminRouter.get("/analytics/export.csv", analyticsExport);
AdminRouter.get("/reports/sales", salesReport);
AdminRouter.get("/reports/shops", shopsReport);
AdminRouter.get("/reports/insights", insightsReport);
AdminRouter.get("/reports/reconciliation", reconciliation);
AdminRouter.post("/orders/expire-unpaid", expireUnpaidOrders);
AdminRouter.get("/payments/export.csv", exportOrdersCsv);
AdminRouter.get("/payouts/summary", payoutsSummary);
AdminRouter.get("/payouts/preview", previewSettlement);
AdminRouter.get("/payout-requests", listPayoutRequests);
AdminRouter.put("/payout-requests/:id", validateObjectId("id"), resolvePayoutRequest);
AdminRouter.get("/settlements/export.csv", exportSettlements);
AdminRouter.get("/settlements", listSettlements);
AdminRouter.post("/settlements", createSettlement);
AdminRouter.post("/settlements/bulk", createSettlementsBulk);

// driver earnings + cash-on-delivery remittance
AdminRouter.get("/driver-payouts/summary", driverPayoutsSummary);
AdminRouter.get("/driver-payouts/preview", previewDriverSettlement);
AdminRouter.get("/driver-payouts/export.csv", exportDriverSettlements);
AdminRouter.get("/driver-payouts", listDriverSettlements);
AdminRouter.post("/driver-payouts", createDriverSettlement);
AdminRouter.get("/settlements/:id", validateObjectId("id"), getSettlement);
AdminRouter.put("/settlements/:id", validateObjectId("id"), updateSettlement);

// audit trail
AdminRouter.get("/activity-logs", getActivityLogs);

export default AdminRouter;
