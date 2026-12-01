import mongoose, { Schema } from "mongoose";
import { SHOP_STATUSES, PAYOUT_METHODS } from "../types/index.js";
import { applyHours } from "../utils/hours.js";

const withLive = (ret: any) => {
  if (ret && "isOpen" in ret) { const a = applyHours(ret); ret.manualOpen = a.manualOpen; ret.isOpen = a.isOpen; ret.hours = a.hours; }
  return ret;
};

const shopSchema = new Schema(
  {
    // one shop per owner account
    owner: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    name: { type: String, required: true, trim: true },
    slug: { type: String, unique: true, index: true },
    description: { type: String, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    addressLine: { type: String, trim: true },
    landmark: { type: String, trim: true },
    location: { type: String, required: true, index: true }, // a name from the admin-managed Location list
    coordinates: { lat: Number, lng: Number },
    logo: String,
    banner: String,
    categories: [{ type: String }],
    openingHours: String,
    isOpen: { type: Boolean, default: true }, // the owner's manual switch (closed now / emergency)
    closedReason: { type: String, trim: true, maxlength: 80 },
    // weekly hours, holidays, temporary closures, timezone. Checked by utils/hours.ts. Empty = only the manual switch counts.
    schedule: { type: Schema.Types.Mixed },
    // per-shop commission override (0.05 = 5%). Empty = platform default from settings.
    commissionRate: { type: Number, min: 0, max: 1 },
    // admin override: may this shop assign delivery partners itself? undefined = follow the platform setting
    canAssignDrivers: { type: Boolean },
    // where the shop is paid out
    payout: {
      method: { type: String, enum: PAYOUT_METHODS },
      accountHolder: String,
      accountNumber: String,
      ifsc: String,
      bankName: String,
      upiId: String,
    },
    adminNotes: String,
    status: { type: String, enum: SHOP_STATUSES, default: "pending", index: true },
    statusReason: String,
    approvedAt: Date,
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  {
    timestamps: true,
    // customers always see the live answer: isOpen = open right now (manual switch AND schedule); manualOpen = the switch itself
    toJSON: { transform: (_d: any, ret: any) => withLive(ret) },
    toObject: { transform: (_d: any, ret: any) => withLive(ret) },
  },
);

shopSchema.index({ name: "text", description: "text" });
shopSchema.index({ status: 1, location: 1 }); // the public shop list

export default mongoose.model("Shop", shopSchema);
