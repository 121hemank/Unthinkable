import { randomBytes } from "crypto";
import { Request, Response, NextFunction } from "express";
import { google } from "googleapis";
import { User } from "../models/User";
import { readCookie } from "../utils/cookies";
import { isValidOAuthState } from "../utils/oauth";

const SCOPES = [
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/gmail.send",
];
const STATE_COOKIE = "oauth_state";

function getOAuthClient() {
    return new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URI);
}

function cookieOptions(maxAge: number) {
    return {
        httpOnly: true,
        sameSite: (process.env.NODE_ENV === "production" ? "none" : "lax") as "none" | "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge,
        path: "/api/auth/google",
    };
}

export async function startGoogleOAuth(req: Request, res: Response) {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
        return res.status(500).json({ error: "Google OAuth is not configured on this server" });
    }
    const state = randomBytes(32).toString("base64url");
    res.cookie(STATE_COOKIE, state, cookieOptions(10 * 60 * 1000));
    const authUrl = getOAuthClient().generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: SCOPES,
        state,
    });
    return res.json({ authUrl });
}

export async function handleGoogleOAuthCallback(req: Request, res: Response, next: NextFunction) {
    const clientUrl = process.env.CLIENT_URL?.split(",")[0]?.trim() || "http://localhost:5173";
    res.clearCookie(STATE_COOKIE, { path: "/api/auth/google" });
    try {
        const { code, state, error } = req.query as {
            code?: string;
            state?: string;
            error?: string;
        };
        const expected = readCookie(req, STATE_COOKIE);
        if (!isValidOAuthState({ error, code, state, expected }) || !code) {
            return res.redirect(`${clientUrl}?calendar=invalid_state`);
        }
        const { tokens } = await getOAuthClient().getToken(code);
        if (!tokens.refresh_token) {
            return res.redirect(`${clientUrl}?calendar=no_refresh_token`);
        }
        await User.findByIdAndUpdate(req.user!.userId, { googleRefreshToken: tokens.refresh_token });
        return res.redirect(`${clientUrl}?calendar=linked`);
    }
    catch (err) {
        next(err);
    }
}

export async function getCalendarLinkStatus(req: Request, res: Response) {
    const user = await User.findById(req.user!.userId).select("googleRefreshToken");
    return res.json({ linked: Boolean(user?.googleRefreshToken) });
}
