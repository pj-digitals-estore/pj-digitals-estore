import express from "express";
import { reverse, search } from "../controllers/geoController.js";
import { protect } from "../middleware/auth.js";

const GeoRouter = express.Router();
GeoRouter.use(protect);
GeoRouter.get("/reverse", reverse);
GeoRouter.get("/search", search);

export default GeoRouter;
