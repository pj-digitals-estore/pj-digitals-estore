import mongoose, { Schema } from "mongoose";

// A customer's request to send items back (or report a problem) after delivery. An admin decides:
// approving it creates a normal pending Refund; rejecting it tells the customer why.
const returnSchema = new Schema(
  {
    order: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    orderNumber: String,
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    shop: { type: Schema.Types.ObjectId, ref: "Shop" },
    items: [{ _id: false, product: { type: Schema.Types.ObjectId, ref: "Product" }, name: String, quantity: Number, price: Number }],
    reason: { type: String, required: true },
    note: { type: String, maxlength: 500 },
    images: { type: [String], default: [] },
    proposedPaise: { type: Number, default: 0 }, // what the chosen items are worth; the admin can change it when approving
    status: { type: String, enum: ["requested", "approved", "rejected", "cancelled"], default: "requested", index: true },
    decisionNote: { type: String, maxlength: 500 },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedAt: Date,
    refund: { type: Schema.Types.ObjectId, ref: "Refund" },
    refundPaise: Number, // what the admin approved
  },
  { timestamps: true },
);

returnSchema.index({ status: 1, createdAt: -1 });
// only one open request per order at a time (also stops a double tap from filing two)
returnSchema.index({ order: 1 }, { unique: true, partialFilterExpression: { status: "requested" } });

export default mongoose.models.ReturnRequest || mongoose.model("ReturnRequest", returnSchema);
