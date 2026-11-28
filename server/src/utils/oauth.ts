import { timingSafeEqual } from "crypto";

export function isValidOAuthState(params: {
    error?: string;
    code?: string;
    state?: string;
    expected?: string;
}): boolean {
    if (params.error || !params.code || !params.state || !params.expected)
        return false;
    const a = Buffer.from(params.state);
    const b = Buffer.from(params.expected);
    return a.length === b.length && timingSafeEqual(a, b);
}
