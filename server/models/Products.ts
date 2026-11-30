import { Schema } from "mongoose";
import mongoose from "mongoose";
import { IProduct } from "../types/index.js";

const productSchema = new Schema<IProduct>(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    // comparePrice = MRP / "general" price (struck through next to the store price)
    comparePrice: { type: Number, min: 0 },
    // what the shop paid. PRIVATE: never returned unless a query asks for it with "+costPrice"
    costPrice: { type: Number, min: 0, select: false },
    // unique within one shop (the same barcode may exist in many shops)
    barcode: { type: String, trim: true },
    sku: { type: String, trim: true },
    brand: { type: String, trim: true },
    mpn: { type: String, trim: true }, // manufacturer part number (Google Shopping)
    condition: { type: String, enum: ["new", "refurbished", "used"] }, // unset = new
    unit: { type: String, trim: true }, // e.g. "pcs", "kg", "500 ml"
    images: [{ type: String }],
    sizes: [{ type: String }],
    category: {
      type: String,
      required: true, // checked against the admin's category list in productController
      trim: true,
      default: "Other",
    },
    // which shop sells this product (null = platform/admin product)
    shop: { type: Schema.Types.ObjectId, ref: "Shop", index: true },
    ratings: {
      average: { type: Number, default: 0 },
      count: { type: Number, default: 0 },
    },
    stock: { type: Number, required: true, default: 0, min: 0 },
    isFeatured: { type: Boolean, default: false },
    isAssured: { type: Boolean, default: false }, // the platform vouches for this product (set by admin only)
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

productSchema.index({ name: "text", description: "text" });
productSchema.index(
  { shop: 1, barcode: 1 },
  { unique: true, partialFilterExpression: { barcode: { $type: "string" } } },
);
productSchema.index({ isActive: 1, category: 1, price: 1 });
productSchema.index({ shop: 1, isActive: 1, stock: 1 }); // a shop's catalogue and low-stock checks
productSchema.index({ isActive: 1, createdAt: -1 }); // "newest" on the home page

const Product = mongoose.model<IProduct>("Product", productSchema);

export default Product;
