import "dotenv/config";
import mongoose from "mongoose";
import { dbHint, backoffMs } from "../utils/dbRetry.js";

const connectDB = async (opts: { attempts?: number; sleep?: (ms: number) => Promise<void> } = {}) => {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  const attempts = opts.attempts ?? 20; // about 4 minutes in total before giving up
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  mongoose.connection.on("connected", () => {
    console.log("MongoDB connected successfully");
  });
  mongoose.connection.on("error", (err) => {
    console.error("MongoDB connection error:", err);
  });

  for (let i = 1; ; i++) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
      return;
    } catch (err: any) {
      const hint = dbHint(err, uri);
      if (i >= attempts) {
        err.message = `${err.message}${hint ? ` | ${hint}` : ""} (gave up after ${i} attempts)`;
        throw err;
      }
      console.error(`MongoDB not ready (attempt ${i}/${attempts}): ${err?.message}${hint ? ` | ${hint}` : ""}`);
      await sleep(backoffMs(i));
    }
  }
};

export default connectDB;
