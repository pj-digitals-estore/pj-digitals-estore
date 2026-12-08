import mongoose, { Schema } from "mongoose";

// One thing a consenting visitor did (viewed a page, searched, added to cart...). Anonymous: no IP, no account link.
// Rows delete themselves after ANALYTICS_RETENTION_DAYS (default 395, about 13 months).
const days = Math.max(30, Math.min(1100, Number(process.env.ANALYTICS_RETENTION_DAYS) || 395));
const schema = new Schema(
  {
    at: { type: Date, required: true },
    vid: { type: String, required: true }, // random id the browser made up
    sid: { type: String, required: true }, // one visit
    name: { type: String, required: true },
    device: { type: String, default: "unknown" },
    props: { type: Schema.Types.Mixed, default: {} },
  },
  { versionKey: false },
);
schema.index({ at: 1 }, { expireAfterSeconds: days * 86_400 });
schema.index({ name: 1, at: -1 });
schema.index({ vid: 1 });

export default mongoose.models.AnalyticsEvent || mongoose.model("AnalyticsEvent", schema);
