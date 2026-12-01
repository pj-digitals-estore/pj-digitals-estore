import express from "express";
import { protect, loadShop } from "../middleware/auth.js";
import { validateObjectId } from "../middleware/validate.js";
import upload from "../middleware/upload.js";
import { assignOrderToDriver, listAssignableDrivers, unassignOrder } from "../controllers/shopDispatchController.js";
import {
  createPayoutRequest,
  exportShopSettlements,
  getShopPayouts,
  getShopSettlement,
  setShopPayoutAccount,
} from "../controllers/payoutController.js";
import {
  applyForShop,
  getMyShop,
  getShop,
  exportShopOrders,
  getShopOrders,
  getShopProducts,
  getShopSettlements,
  getShopStats,
  listShops,
  updateMyShop,
  updateShopOrderStatus,
  markOrderReady,
  updateStock,
} from "../controllers/shopController.js";
import {
  adjustStock,
  exportInventory,
  getInventory,
  getInventorySummary,
  getMovements,
  importInventory,
  importTemplate,
  lookupBarcode,
  receiveStock,
} from "../controllers/inventoryController.js";
import {
  createAd,
  deleteAd,
  getMyAds,
  updateAd,
} from "../controllers/adController.js";

// ---- Public shop directory + apply: mounted at /api/shops ----
export const ShopDirectoryRouter = express.Router();

ShopDirectoryRouter.get("/", listShops);
ShopDirectoryRouter.post("/apply", protect, upload.single("logo"), applyForShop);
ShopDirectoryRouter.get("/:id", validateObjectId("id"), getShop);

// ---- Shop-owner area: mounted at /api/shop ----
export const ShopOwnerRouter = express.Router();

ShopOwnerRouter.use(protect);

// profile (readable while still pending so the app can show the status)
ShopOwnerRouter.get("/me", loadShop(false), getMyShop);

// everything below needs an APPROVED shop
ShopOwnerRouter.put("/me", loadShop(true), upload.single("logo"), updateMyShop);

ShopOwnerRouter.get("/products", loadShop(true), getShopProducts);
ShopOwnerRouter.put("/products/:id/stock", loadShop(true), validateObjectId("id"), updateStock);

// stock tools (barcode lookup, scan-in, history, valuation, CSV)
ShopOwnerRouter.get("/inventory", loadShop(true), getInventory);
ShopOwnerRouter.get("/inventory/summary", loadShop(true), getInventorySummary);
ShopOwnerRouter.get("/inventory/lookup", loadShop(true), lookupBarcode);
ShopOwnerRouter.get("/inventory/movements", loadShop(true), getMovements);
ShopOwnerRouter.get("/inventory/export.csv", loadShop(true), exportInventory);
ShopOwnerRouter.get("/inventory/template.csv", loadShop(true), importTemplate);
ShopOwnerRouter.post("/inventory/import", loadShop(true), importInventory);
ShopOwnerRouter.post("/inventory/receive", loadShop(true), receiveStock);
ShopOwnerRouter.post("/inventory/:id/adjust", loadShop(true), validateObjectId("id"), adjustStock);

ShopOwnerRouter.get("/orders/export.csv", loadShop(true), exportShopOrders); // before "/orders/:id/..."
ShopOwnerRouter.get("/orders", loadShop(true), getShopOrders);
ShopOwnerRouter.put("/orders/:id/status", loadShop(true), validateObjectId("id"), updateShopOrderStatus);
ShopOwnerRouter.put("/orders/:id/ready", loadShop(true), validateObjectId("id"), markOrderReady);

ShopOwnerRouter.get("/drivers", loadShop(true), listAssignableDrivers);
ShopOwnerRouter.post("/orders/:id/assign", loadShop(true), validateObjectId("id"), assignOrderToDriver);
ShopOwnerRouter.put("/orders/:id/unassign", loadShop(true), validateObjectId("id"), unassignOrder);

ShopOwnerRouter.get("/stats", loadShop(true), getShopStats);
ShopOwnerRouter.get("/settlements/export.csv", loadShop(true), exportShopSettlements);
ShopOwnerRouter.get("/settlements", loadShop(true), getShopSettlements);
ShopOwnerRouter.get("/settlements/:id", loadShop(true), validateObjectId("id"), getShopSettlement);
ShopOwnerRouter.get("/payouts", loadShop(true), getShopPayouts);
ShopOwnerRouter.put("/payout-account", loadShop(true), setShopPayoutAccount);
ShopOwnerRouter.post("/payout-requests", loadShop(true), createPayoutRequest);

ShopOwnerRouter.get("/ads", loadShop(true), getMyAds);
ShopOwnerRouter.post("/ads", loadShop(true), upload.single("image"), createAd);
ShopOwnerRouter.put("/ads/:id", loadShop(true), validateObjectId("id"), upload.single("image"), updateAd);
ShopOwnerRouter.delete("/ads/:id", loadShop(true), validateObjectId("id"), deleteAd);
