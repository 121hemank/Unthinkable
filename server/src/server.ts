import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";
dotenv.config();
import { connectDB } from "./config/db";
import { startCronJobs } from "./jobs/cronJobs";
import { errorHandler } from "./middleware/errorHandler";
import { CLINIC_TIMEZONE } from "./utils/time";
import authRoutes from "./routes/authRoutes";
import doctorRoutes from "./routes/doctorRoutes";
import appointmentRoutes from "./routes/appointmentRoutes";
import adminRoutes from "./routes/adminRoutes";
import notificationRoutes from "./routes/notificationRoutes";
import jobRoutes from "./routes/jobRoutes";
const app = express();
app.set("trust proxy", 1);
app.use(helmet());
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173").split(",").map((origin) => origin.trim());
app.use(cors({ origin: allowedOrigins, credentials: true }));
// Cross-site auth cookies are SameSite=None, so reject mutations from other origins.
app.use((req, res, next) => {
    const origin = req.header("origin");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin && !allowedOrigins.includes(origin)) {
        return res.status(403).json({ error: "Invalid request origin" });
    }
    next();
});
app.use(express.json());
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
});
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts. Try again in a few minutes." },
});
app.use("/api", apiLimiter);
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);
app.get("/api/config", (_req, res) => res.json({ clinicTimezone: CLINIC_TIMEZONE }));
app.get("/api/health", (_req, res) => {
    const ready = mongoose.connection.readyState === 1;
    return res.status(ready ? 200 : 503).json({ ok: ready, db: ready ? "up" : "down" });
});
app.use("/api/auth", authRoutes);
app.use("/api/doctors", doctorRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/jobs", jobRoutes);
app.use(errorHandler);
const PORT = process.env.PORT || 5000;
async function start() {
    await connectDB();
    // Production jobs are triggered through /api/jobs so they also wake a sleeping instance.
    if (process.env.NODE_ENV !== "production")
        startCronJobs();
    app.listen(PORT, () => console.log(`[server] listening on port ${PORT}`));
}
start().catch((err) => {
    console.error("[server] failed to start:", err);
    process.exit(1);
});
