import { timingSafeEqual } from "crypto";

export function hasValidCronSecret(provided: string | undefined, expected: string | undefined): boolean {
    if (!provided || !expected)
        return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}
