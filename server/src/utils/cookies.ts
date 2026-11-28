import { Request, Response } from "express";

export const AUTH_COOKIE = "clinic_token";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function readCookie(req: Request, name: string): string | undefined {
    const header = req.headers.cookie;
    if (!header)
        return undefined;
    for (const part of header.split(";")) {
        const [key, ...rest] = part.trim().split("=");
        if (key === name)
            return decodeURIComponent(rest.join("="));
    }
    return undefined;
}

export function setAuthCookie(res: Response, token: string) {
    res.cookie(AUTH_COOKIE, token, {
        httpOnly: true,
        // Production UI and API are on different sites, so the cookie must be cross-site.
        sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: SEVEN_DAYS_MS,
        path: "/",
    });
}

export function clearAuthCookie(res: Response) {
    res.clearCookie(AUTH_COOKIE, { path: "/" });
}
