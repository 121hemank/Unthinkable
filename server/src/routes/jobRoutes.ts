import { Router, Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { runNotificationJobs } from "../jobs/cronJobs";
import { hasValidCronSecret } from "../utils/cron";

const router = Router();
const jobLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many job requests. Try again later." },
});

router.post("/run", jobLimiter, async (req: Request, res: Response, next: NextFunction) => {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
        return res.status(503).json({ error: "Job trigger is not configured" });
    }
    if (!hasValidCronSecret(req.header("x-cron-secret"), secret)) {
        return res.status(401).json({ error: "Invalid job secret" });
    }
    try {
        await runNotificationJobs();
        return res.json({ ok: true });
    }
    catch (err) {
        next(err);
    }
});

export default router;
