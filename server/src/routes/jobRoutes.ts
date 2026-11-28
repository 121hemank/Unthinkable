import { timingSafeEqual } from "crypto";
import { Router, Request, Response, NextFunction } from "express";
import { runNotificationJobs } from "../jobs/cronJobs";

const router = Router();

function matches(provided: string | undefined, expected: string): boolean {
    if (!provided)
        return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

router.post("/run", async (req: Request, res: Response, next: NextFunction) => {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
        return res.status(503).json({ error: "Job trigger is not configured" });
    }
    if (!matches(req.header("x-cron-secret"), secret)) {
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
