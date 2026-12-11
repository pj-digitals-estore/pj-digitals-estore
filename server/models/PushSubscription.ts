import mongoose, { Schema } from "mongoose";

// One row per browser / installed app that said yes to alerts. The endpoint is the address of the browser's push service for that device.
const pushSubscriptionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    endpoint: { type: String, required: true, unique: true },
    keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
    userAgent: { type: String, maxlength: 200 },
    failures: { type: Number, default: 0 }, // dropped after repeated failures
    lastSentAt: Date,
  },
  { timestamps: true },
);

export default mongoose.model("PushSubscription", pushSubscriptionSchema);
