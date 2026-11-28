import Address from "../models/Address.js";
import { Request, Response } from "express";
import { HttpError, sendError } from "../utils/http.js";
import { cleanCoords } from "../utils/deliveryPricing.js";
import { locationListText, resolveLocation } from "../utils/locations.js";
import { parsePhone, phoneProblem } from "../utils/phone.js";

const FIELDS = ["type", "fullName", "phone", "street", "city", "state", "zipCode", "country", "location", "landmark"] as const;

const pickFields = async (body: any, currentLocation?: string, requirePhone = false) => {
  const out: Record<string, any> = {};
  for (const f of FIELDS) {
    if (body[f] !== undefined) out[f] = typeof body[f] === "string" ? body[f].trim() : body[f];
  }
  // the delivery location must be one the admin offers (an address that already has one keeps it)
  if (out.location !== undefined && out.location !== "") {
    const real = await resolveLocation(out.location, currentLocation);
    if (!real) throw new HttpError(400, `Please choose a delivery location: ${await locationListText()}`);
    out.location = real;
  }
  // a mobile number is required, with country code; stored as +<code><number>
  if (body.phone !== undefined || requirePhone) {
    const p = parsePhone(body.phone);
    if (!p.valid) throw new HttpError(400, phoneProblem(p) as string);
    out.phone = p.e164;
  }
  // optional map pin; sending null/empty clears it, a bad pin is refused
  if (body.latitude !== undefined || body.longitude !== undefined) {
    const empty = (v: unknown) => v === null || v === "" || v === undefined;
    if (empty(body.latitude) && empty(body.longitude)) { out.latitude = undefined; out.longitude = undefined; }
    else {
      const pin = cleanCoords(body.latitude, body.longitude);
      if (!pin) throw new HttpError(400, "The map pin is not valid");
      Object.assign(out, pin);
    }
  }
  return out;
};

// Get user addresses
// GET /api/address
export const getAddress = async (req: Request, res: Response) => {
  try {
    const addresses = await Address.find({ user: req.user._id }).sort({
      isDefault: -1,
      createdAt: -1,
    });
    // old addresses may have no number (or a broken one): flag them so the app can ask for it
    res.json({ success: true, data: addresses.map((a: any) => ({ ...a.toObject(), phoneMissing: !parsePhone(a.phone).valid })) });
  } catch (error) {
    sendError(res, error, "Error fetching address");
  }
};

// add new address
// POST /api/address
export const addAddress = async (req: Request, res: Response) => {
  try {
    const data = await pickFields(req.body, undefined, true);
    const existingCount = await Address.countDocuments({ user: req.user._id });

    // first address is always the default
    const isDefault = existingCount === 0 ? true : Boolean(req.body.isDefault);
    if (isDefault) {
      await Address.updateMany({ user: req.user._id }, { isDefault: false });
    }

    const newAddress = await Address.create({
      ...data,
      user: req.user._id,
      isDefault,
    });

    res.status(201).json({ success: true, data: newAddress });
  } catch (error) {
    sendError(res, error, "Error adding address");
  }
};

// update address
// PUT /api/address/:id
export const updateAddress = async (req: Request, res: Response) => {
  try {
    const address = await Address.findById(req.params.id);

    if (!address) {
      return res
        .status(404)
        .json({ success: false, message: "Address not found" });
    }

    if (address.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to update this address",
      });
    }

    if (req.body.isDefault === true || req.body.isDefault === "true") {
      await Address.updateMany(
        { user: req.user._id, _id: { $ne: address._id } },
        { isDefault: false },
      );
      address.isDefault = true;
    }

    address.set(await pickFields(req.body, address.location));
    await address.save();

    res.json({ success: true, data: address });
  } catch (error) {
    sendError(res, error, "Error updating address");
  }
};

// delete address
// DELETE /api/address/:id
export const deleteAddress = async (req: Request, res: Response) => {
  try {
    const address = await Address.findById(req.params.id);

    if (!address) {
      return res
        .status(404)
        .json({ success: false, message: "Address not found" });
    }

    if (address.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to delete this address",
      });
    }

    await address.deleteOne();

    // keep one default around
    if (address.isDefault) {
      const next = await Address.findOne({ user: req.user._id }).sort("-createdAt");
      if (next) {
        next.isDefault = true;
        await next.save();
      }
    }

    res.json({ success: true, message: "Address removed" });
  } catch (error) {
    sendError(res, error, "Error deleting address");
  }
};
