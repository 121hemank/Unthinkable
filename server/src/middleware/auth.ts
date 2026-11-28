import { Request, Response, NextFunction } from "express";
import { verifyToken, JwtPayload } from "../utils/jwt";
import { User } from "../models/User";
import { AUTH_COOKIE, readCookie } from "../utils/cookies";

declare global {
    namespace Express {
        interface Request {
            user?: JwtPayload;
        }
    }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    const token = readCookie(req, AUTH_COOKIE) || (authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined);
    if (!token) {
        return res.status(401).json({ error: "Not signed in" });
    }
    let payload: JwtPayload;
    try {
        payload = verifyToken(token);
    }
    catch {
        return res.status(401).json({ error: "Invalid or expired session" });
    }
    try {
        const account = await User.findById(payload.userId).select("isActive role");
        if (!account || account.isActive === false) {
            return res.status(403).json({ error: "This account has been disabled by the clinic" });
        }
        req.user = { ...payload, role: account.role };
    }
    catch (err) {
        return next(err);
    }
    next();
}
