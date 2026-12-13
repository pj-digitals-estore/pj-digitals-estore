import express from "express";
import {
  cancelOrder,
  createOrder,
  getAllOrders,
  getInvoice,
  getLoyalty,
  getOrder,
  getOrders,
  getQuote,
  updateOrderStatus,
} from "../controllers/ordersController.js";
import { authorize, protect } from "../middleware/auth.js";
import { reviewLimiter } from "../middleware/security.js";
import { validateObjectId } from "../middleware/validate.js";
import { getOrderTracking } from "../controllers/deliveryController.js";
import upload from "../middleware/upload.js";
import { cancelReturn, createReturn, myReturns } from "../controllers/returnController.js";

const OrderRouter = express.Router();

OrderRouter.use(protect);

OrderRouter.get("/", getOrders);
OrderRouter.get("/quote", getQuote); // before "/:id"
OrderRouter.get("/loyalty", getLoyalty);
OrderRouter.get("/returns/mine", myReturns); // before "/:id"
OrderRouter.put("/returns/:rid/cancel", validateObjectId("rid"), cancelReturn);
OrderRouter.post("/", createOrder);

// admin (declared before "/:id" routes)
OrderRouter.get("/admin/all", authorize("admin"), getAllOrders);
OrderRouter.put("/:id/status", authorize("admin"), validateObjectId("id"), updateOrderStatus);

OrderRouter.get("/:id", validateObjectId("id"), getOrder);
OrderRouter.get("/:id/tracking", validateObjectId("id"), getOrderTracking);
OrderRouter.post("/:id/invoice", validateObjectId("id"), getInvoice);
OrderRouter.put("/:id/cancel", validateObjectId("id"), cancelOrder);
OrderRouter.post("/:id/return", validateObjectId("id"), reviewLimiter, upload.array("images", 3), createReturn); // login (protect) already ran above

export default OrderRouter;
