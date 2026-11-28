import cron from "node-cron";
import { NotificationLog } from "../models/NotificationLog";
import { MedicationReminder } from "../models/MedicationReminder";
import { CalendarEvent } from "../models/CalendarEvent";
import { User } from "../models/User";
import { sendEmail, emailTemplates } from "../services/emailService";
import { logAndSendEmail } from "../services/notificationService";
import { createCalendarEvent, deleteCalendarEvent } from "../services/calendarService";
import { clinicDateStr, reminderDueAt } from "../utils/time";

const MAX_RETRIES = 3;
const LOCK_MS = 2 * 60 * 1000;
const BATCH_LIMIT = 200;
let retryRunning = false;
let remindersRunning = false;

function unlocked(now: Date) {
    return { $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: null }, { lockedUntil: { $lte: now } }] };
}

async function safeRun(name: string, running: () => boolean, setRunning: (value: boolean) => void, task: () => Promise<void>) {
    if (running())
        return;
    setRunning(true);
    try {
        await task();
    }
    catch (err: any) {
        console.error(`[cron] ${name} job error:`, err?.message);
    }
    finally {
        setRunning(false);
    }
}

async function retryFailedNotifications() {
    const now = new Date();
    while (true) {
        const log = await NotificationLog.findOneAndUpdate({
            status: { $in: ["PENDING", "FAILED"] },
            retryCount: { $lt: MAX_RETRIES },
            ...unlocked(now),
        }, { $set: { lockedUntil: new Date(now.getTime() + LOCK_MS) } }, { new: true });
        if (!log)
            return;

        let success = false;
        let error: string | undefined;
        try {
            if (log.channel === "EMAIL") {
                const payload = log.payload as { to?: string; subject?: string; html?: string };
                if (!payload.to || !payload.subject) {
                    error = "Incomplete email payload";
                }
                else {
                    const result = await sendEmail(payload.to, payload.subject, payload.html || "");
                    success = result.success;
                    error = result.error;
                }
            }
            else if (log.channel === "CALENDAR") {
                const payload = log.payload as {
                    action?: "CREATE" | "DELETE";
                    appointmentId?: string;
                    userId?: string;
                    summary?: string;
                    description?: string;
                    startISO?: string;
                    endISO?: string;
                    googleEventId?: string;
                };
                if (payload.action === "CREATE") {
                    const alreadyCreated = payload.appointmentId && payload.userId && await CalendarEvent.exists({
                        appointmentId: payload.appointmentId,
                        userId: payload.userId,
                        status: "CREATED",
                        googleEventId: { $ne: null },
                    });
                    if (alreadyCreated) {
                        success = true;
                    }
                    else if (payload.userId && payload.startISO && payload.endISO) {
                        const user = await User.findById(payload.userId);
                        if (!user?.googleRefreshToken) {
                            error = "Google account is no longer linked";
                        }
                        else {
                            const result = await createCalendarEvent(user.googleRefreshToken, payload.summary || "Appointment", payload.description || "", new Date(payload.startISO), new Date(payload.endISO));
                            success = result.success;
                            error = result.error;
                            if (success && payload.appointmentId) {
                                await CalendarEvent.findOneAndUpdate(
                                    { appointmentId: payload.appointmentId, userId: user._id },
                                    { $set: { googleEventId: result.googleEventId ?? null, status: "CREATED" } },
                                    { upsert: true }
                                );
                            }
                        }
                    }
                }
                else if (payload.action === "DELETE" && payload.googleEventId) {
                    const user = payload.userId ? await User.findById(payload.userId) : null;
                    if (!user?.googleRefreshToken) {
                        error = "Google account is no longer linked";
                    }
                    else {
                        const result = await deleteCalendarEvent(user.googleRefreshToken, payload.googleEventId);
                        success = result.success;
                        error = result.error;
                        if (success) {
                            await CalendarEvent.updateMany({ googleEventId: payload.googleEventId }, { $set: { status: "DELETED" } });
                        }
                    }
                }
            }
        }
        catch (err: any) {
            error = err?.message || "Retry failed";
        }
        log.retryCount += 1;
        log.status = success ? "SENT" : "FAILED";
        if (!success && error)
            log.lastError = error;
        log.lockedUntil = null;
        await log.save();
    }
}

async function sendDueMedicationReminders() {
    const now = new Date();
    const today = clinicDateStr(now);
    const candidates = await MedicationReminder.find({ active: true, ...unlocked(now) }).limit(BATCH_LIMIT);
    for (const reminder of candidates) {
        if (reminder.endsAt && now > reminder.endsAt) {
            reminder.active = false;
            reminder.lockedUntil = null;
            await reminder.save();
            continue;
        }
        const scheduled = reminderDueAt(reminder, now, today);
        if (!scheduled)
            continue;

        const claimed = await MedicationReminder.findOneAndUpdate({
            _id: reminder._id,
            active: true,
            ...unlocked(now),
        }, { $set: { lockedUntil: new Date(now.getTime() + LOCK_MS) } }, { new: true });
        if (!claimed)
            continue;

        try {
            const patient = await User.findById(claimed.patientId);
            if (!patient)
                continue;
            const tpl = emailTemplates.medicationReminder(patient.name, claimed.medicationName);
            await logAndSendEmail({
                type: "REMINDER",
                recipientId: patient._id,
                to: patient.email,
                subject: tpl.subject,
                html: tpl.html,
            });
            claimed.lastSentAt = scheduled;
        }
        catch (err: any) {
            console.error("[cron] reminder send failed:", err?.message);
        }
        finally {
            claimed.lockedUntil = null;
            await claimed.save();
        }
    }
}

export async function runNotificationJobs() {
    await Promise.all([
        safeRun("retry", () => retryRunning, (v) => { retryRunning = v; }, retryFailedNotifications),
        safeRun("reminders", () => remindersRunning, (v) => { remindersRunning = v; }, sendDueMedicationReminders),
    ]);
}

export function startCronJobs() {
    cron.schedule("*/5 * * * *", () => {
        void safeRun("retry", () => retryRunning, (v) => { retryRunning = v; }, retryFailedNotifications);
    });
    cron.schedule("*/5 * * * *", () => {
        void safeRun("reminders", () => remindersRunning, (v) => { remindersRunning = v; }, sendDueMedicationReminders);
    });
    console.log("[cron] jobs scheduled");
}
