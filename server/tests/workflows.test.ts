import test from "node:test";
import assert from "node:assert/strict";
import { reminderDueAt, zonedToUtc } from "../src/utils/time";
import { slotFitsProfile } from "../src/utils/slots";
import { isValidOAuthState } from "../src/utils/oauth";
import { emailPayloadForRetry } from "../src/services/notificationService";
import { hasValidCronSecret } from "../src/utils/cron";

const date = "2026-11-27";
const at = (hhmm: string) => zonedToUtc(date, hhmm);

test("reminder is due only once at/after its clinic-local time", () => {
    const due = at("08:00");
    const base = { timeOfDay: "08:00", endsAt: null, lastSentAt: null };
    assert.deepEqual(reminderDueAt(base, new Date(due.getTime() - 1), date), null);
    assert.equal(reminderDueAt(base, new Date(due.getTime() + 1), date)?.getTime(), due.getTime());
    assert.equal(reminderDueAt({ ...base, lastSentAt: due }, new Date(due.getTime() + 60000), date), null);
    assert.equal(reminderDueAt({ ...base, endsAt: new Date(due.getTime() - 1) }, new Date(due.getTime() + 1), date), null);
    assert.equal(reminderDueAt({ ...base, timeOfDay: "99:99" }, new Date(due.getTime() + 1), date), null);
});

test("slot must align with published hours and duration", () => {
    const profile = { workingHours: { fri: [{ start: "09:00", end: "17:00" }] }, slotDurationMinutes: 30 };
    assert.equal(slotFitsProfile(profile, at("09:00"), at("09:30")), true);
    assert.equal(slotFitsProfile(profile, at("09:00"), at("10:00")), false);
    assert.equal(slotFitsProfile(profile, at("16:45"), at("17:15")), false);
    assert.equal(slotFitsProfile(profile, at("18:00"), at("18:30")), false);
});

test("OAuth callback requires an unmodified state cookie", () => {
    const valid = { code: "code", state: "abc", expected: "abc" };
    assert.equal(isValidOAuthState(valid), true);
    assert.equal(isValidOAuthState({ ...valid, state: "abd" }), false);
    assert.equal(isValidOAuthState({ ...valid, expected: undefined }), false);
    assert.equal(isValidOAuthState({ ...valid, code: undefined }), false);
    assert.equal(isValidOAuthState({ ...valid, error: "access_denied" }), false);
});

test("job secret must match exactly and never be empty", () => {
    assert.equal(hasValidCronSecret("s3cret", "s3cret"), true);
    assert.equal(hasValidCronSecret("s3cre", "s3cret"), false);
    assert.equal(hasValidCronSecret("wrong", "s3cret"), false);
    assert.equal(hasValidCronSecret(undefined, "s3cret"), false);
    assert.equal(hasValidCronSecret("s3cret", undefined), false);
});

test("retried email carries the original body", () => {
    assert.deepEqual(emailPayloadForRetry({ to: "a@b.com", subject: "Hi", html: "<p>Hi</p>" }), {
        to: "a@b.com",
        subject: "Hi",
        html: "<p>Hi</p>",
    });
});
