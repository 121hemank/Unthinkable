import { ClientSession, Types } from "mongoose";
import { z } from "zod";
import { Appointment } from "../models/Appointment";
import { DoctorProfile } from "../models/DoctorProfile";
import { DoctorLeave } from "../models/DoctorLeave";
import { CLINIC_TIMEZONE, clinicDateStr } from "./time";

export const slotTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM (24h)");

export function hhmmToMinutes(hhmm: string): number {
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
}

export function minutesToHHMM(mins: number): string {
    return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

export const workingHoursSchema = z.record(z.array(z.object({ start: slotTime, end: slotTime }))).superRefine((val, ctx) => {
    for (const [day, windows] of Object.entries(val)) {
        const sorted = [...windows].sort((a, b) => a.start.localeCompare(b.start));
        for (let i = 0; i < sorted.length; i++) {
            if (hhmmToMinutes(sorted[i].start) >= hhmmToMinutes(sorted[i].end)) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${day}: each window must end after it starts`, path: [day] });
                return;
            }
            if (i > 0 && sorted[i].start < sorted[i - 1].end) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${day}: windows must not overlap`, path: [day] });
                return;
            }
        }
    }
});

export const doctorProfileInputSchema = z.object({
    specialization: z.string().trim().min(2),
    slotDurationMinutes: z.number().int().min(5).max(240).optional(),
    workingHours: workingHoursSchema.optional(),
});

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export function workingDayOf(dateStr: string): typeof WEEKDAY_KEYS[number] {
    return WEEKDAY_KEYS[new Date(`${dateStr}T00:00:00.000Z`).getUTCDay()];
}

export function clinicTimeOf(instant: Date): string {
    return new Intl.DateTimeFormat("en-GB", {
        timeZone: CLINIC_TIMEZONE,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).format(instant);
}

export function slotFitsProfile(profile: {
    workingHours: Record<string, { start: string; end: string }[]>;
    slotDurationMinutes: number;
}, start: Date, end: Date): boolean {
    if (end.getTime() <= start.getTime())
        return false;
    if (end.getTime() - start.getTime() !== profile.slotDurationMinutes * 60000)
        return false;
    const day = workingDayOf(clinicDateStr(start));
    const startMins = hhmmToMinutes(clinicTimeOf(start));
    const endMins = hhmmToMinutes(clinicTimeOf(end));
    const startDay = clinicDateStr(start);
    const endDay = clinicDateStr(new Date(end.getTime() - 1));
    if (startDay !== endDay)
        return false;
    return (profile.workingHours[day] || []).some((w) =>
        startMins >= hhmmToMinutes(w.start) && endMins <= hhmmToMinutes(w.end));
}

function fail(status: number, message: string): never {
    throw Object.assign(new Error(message), { status });
}

type SlotParams = {
    doctorId: string | Types.ObjectId;
    start: Date;
    end: Date;
    excludeId?: Types.ObjectId | string;
    session?: ClientSession | null;
    now?: Date;
};

export async function assertSlotBookable({ doctorId, start, end, excludeId, session, now = new Date() }: SlotParams) {
    if (start.getTime() <= now.getTime())
        fail(400, "That time has already passed");

    const profileQuery = DoctorProfile.findOne({ userId: doctorId, isActive: true });
    if (session)
        profileQuery.session(session);
    const profile = await profileQuery;
    if (!profile)
        fail(409, "This doctor is not accepting bookings");
    if (!slotFitsProfile(profile, start, end))
        fail(400, "Pick a slot inside the doctor's published hours and duration");

    const leaveQuery = DoctorLeave.findOne({ doctorId, date: clinicDateStr(start) });
    if (session)
        leaveQuery.session(session);
    if (await leaveQuery)
        fail(409, "Doctor is on leave that day");

    const conflictQuery = Appointment.findOne({
        doctorId,
        slotStart: { $lt: end },
        slotEnd: { $gt: start },
        $or: [
            { status: "CONFIRMED" },
            { status: "HELD", holdExpiresAt: { $gt: now } },
        ],
        ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    });
    if (session)
        conflictQuery.session(session);
    if (await conflictQuery)
        fail(409, "That slot is not available");
}
