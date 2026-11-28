import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import mongoose, { Types } from "mongoose";
import { doctorProfileInputSchema } from "../utils/slots";
import { addDays, clinicDateStr, CLINIC_TIMEZONE, zonedToUtc } from "../utils/time";
import { DoctorProfile } from "../models/DoctorProfile";
import { Appointment } from "../models/Appointment";
import { PostVisitNote } from "../models/PostVisitNote";
import { PostVisitSummary } from "../models/PostVisitSummary";
import { PreVisitSummary } from "../models/PreVisitSummary";
import { SymptomForm } from "../models/SymptomForm";
import { generatePostVisitSummary } from "../services/llmService";
import { MedicationReminder } from "../models/MedicationReminder";
import { User } from "../models/User";
export async function searchDoctors(req: Request, res: Response, next: NextFunction) {
    try {
        const { specialization } = req.query as {
            specialization?: string;
        };
        const filter: Record<string, unknown> = { isActive: true };
        if (specialization)
            filter.specialization = new RegExp(specialization.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        const profiles = await DoctorProfile.find(filter)
            .populate({ path: "userId", select: "name email", match: { isActive: true } })
            .limit(100);
        const doctors = profiles
            .filter((p) => p.userId)
            .map((p) => {
            const u = p.userId as unknown as {
                _id: Types.ObjectId;
                name: string;
                email: string;
            };
            return {
                _id: u._id.toString(),
                name: u.name,
                email: u.email,
                specialization: p.specialization,
                slotDurationMinutes: p.slotDurationMinutes,
            };
        });
        return res.json({ doctors });
    }
    catch (err) {
        next(err);
    }
}
export async function listDoctorAppointments(req: Request, res: Response, next: NextFunction) {
    try {
        const appointments = await Appointment.find({
            doctorId: req.user!.userId,
            status: { $in: ["CONFIRMED", "COMPLETED"] },
        })
            .populate("patientId", "name email")
            .sort({ slotStart: -1 });
        return res.json({ appointments });
    }
    catch (err) {
        next(err);
    }
}
export async function getPreVisitBrief(req: Request, res: Response, next: NextFunction) {
    try {
        const { appointmentId } = req.params;
        const appointment = await Appointment.findOne({
            _id: appointmentId,
            doctorId: req.user!.userId,
        });
        if (!appointment) {
            return res.status(404).json({ error: "Appointment not found" });
        }
        const [symptomForm, summary] = await Promise.all([
            SymptomForm.findOne({ appointmentId }),
            PreVisitSummary.findOne({ appointmentId }),
        ]);
        return res.json({ symptomForm, summary });
    }
    catch (err) {
        next(err);
    }
}
const postVisitSchema = z.object({
    clinicalNotes: z.string().min(3),
    prescription: z
        .array(z.object({
        medicationName: z.string(),
        dosage: z.string(),
        frequency: z.string(),
        durationDays: z.number().int().positive(),
    }))
        .default([]),
});
const STANDARD_SLOTS = ["08:00", "14:00", "20:00", "22:00"];
function frequencyToTimes(frequency: string): string[] {
    const f = frequency.toLowerCase();
    const dash = f.match(/(\d)\s*-\s*(\d)\s*-\s*(\d)/);
    if (dash) {
        const [morning, afternoon, night] = [dash[1], dash[2], dash[3]].map(Number);
        const times: string[] = [];
        if (morning)
            times.push(STANDARD_SLOTS[0]);
        if (afternoon)
            times.push(STANDARD_SLOTS[1]);
        if (night)
            times.push(STANDARD_SLOTS[2]);
        return times.length ? times : [STANDARD_SLOTS[0]];
    }
    let count = 1;
    if (/three|thrice|tds|tid|\b3\s*(x|times)?\b/.test(f))
        count = 3;
    else if (/four|qid|\b4\s*(x|times)?\b/.test(f))
        count = 4;
    else if (/two|twice|double|\b2\s*(x|times)?\b/.test(f))
        count = 2;
    const wantsNight = /dinner|night|bedtime|evening|\bpm\b/.test(f);
    const wantsAfternoon = /lunch|afternoon/.test(f);
    const wantsMorning = /breakfast|morning|\bam\b/.test(f);
    if (count === 1) {
        if (wantsNight && !wantsMorning)
            return [STANDARD_SLOTS[2]];
        if (wantsAfternoon)
            return [STANDARD_SLOTS[1]];
        if (wantsMorning)
            return [STANDARD_SLOTS[0]];
        return [STANDARD_SLOTS[0]];
    }
    return STANDARD_SLOTS.slice(0, count);
}
export async function submitPostVisit(req: Request, res: Response, next: NextFunction) {
    const session = await mongoose.startSession();
    try {
        const { appointmentId } = req.params;
        const { clinicalNotes, prescription } = postVisitSchema.parse(req.body);
        if (!Types.ObjectId.isValid(appointmentId)) {
            return res.status(400).json({ error: "Invalid appointment id" });
        }
        const appointment = await Appointment.findOne({
            _id: appointmentId,
            doctorId: req.user!.userId,
        }).session(session);
        if (!appointment) {
            return res.status(404).json({ error: "Appointment not found" });
        }
        if (!["CONFIRMED", "COMPLETED"].includes(appointment.status)) {
            return res.status(409).json({ error: "Only confirmed appointments can be completed" });
        }
        if (appointment.slotStart.getTime() > Date.now()) {
            return res.status(409).json({
                error: `This visit hasn't happened yet — notes open at ${appointment.slotStart.toLocaleString("en-IN", { timeZone: CLINIC_TIMEZONE, dateStyle: "medium", timeStyle: "short" })} (${CLINIC_TIMEZONE})`,
            });
        }

        const llmResult = await generatePostVisitSummary(clinicalNotes, prescription);
        const llmTimes = new Map<string, string[]>();
        if (llmResult.status === "OK" && llmResult.medicationSchedule) {
            for (const item of llmResult.medicationSchedule) {
                const times = (item.timeOfDay || []).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
                if (times.length)
                    llmTimes.set(item.medicationName, times);
            }
        }
        const medicationSchedule = prescription.map((item) => ({
            medicationName: item.medicationName,
            timeOfDay: llmTimes.get(item.medicationName) || frequencyToTimes(item.frequency),
        }));

        await session.withTransaction(async () => {
            await PostVisitNote.findOneAndUpdate(
                { appointmentId },
                { $set: { clinicalNotes, prescription } },
                { upsert: true, session }
            );
            appointment.status = "COMPLETED";
            await appointment.save({ session });
            await PostVisitSummary.findOneAndUpdate(
                { appointmentId },
                {
                    $set: {
                        patientFriendlyText: llmResult.status === "OK" ? llmResult.patientFriendlyText : clinicalNotes,
                        medicationSchedule,
                        followUpSteps: llmResult.status === "OK" ? llmResult.followUpSteps : null,
                        llmStatus: llmResult.status,
                    },
                },
                { upsert: true, session }
            );
            await MedicationReminder.deleteMany({ appointmentId }, { session });
            const visitDate = clinicDateStr(appointment.slotStart);
            const reminders = prescription.flatMap((item) =>
                medicationSchedule.find((s) => s.medicationName === item.medicationName)!.timeOfDay.map((timeOfDay) => ({
                    appointmentId: appointment._id,
                    patientId: appointment.patientId,
                    medicationName: item.medicationName,
                    timeOfDay,
                    endsAt: zonedToUtc(addDays(visitDate, item.durationDays), "00:00"),
                    active: true,
                }))
            );
            if (reminders.length)
                await MedicationReminder.create(reminders, { session });
        });
        return res.json({ ok: true, llmStatus: llmResult.status });
    }
    catch (err) {
        next(err);
    }
    finally {
        session.endSession();
    }
}
export async function getMyProfile(req: Request, res: Response, next: NextFunction) {
    try {
        const profile = await DoctorProfile.findOne({ userId: req.user!.userId });
        return res.json({ profile });
    }
    catch (err) {
        next(err);
    }
}
export async function upsertMyProfile(req: Request, res: Response, next: NextFunction) {
    try {
        const { specialization, slotDurationMinutes, workingHours } = doctorProfileInputSchema.parse(req.body);
        const update: Record<string, unknown> = { specialization };
        if (slotDurationMinutes)
            update.slotDurationMinutes = slotDurationMinutes;
        if (workingHours) {
            update.workingHours = {
                mon: [],
                tue: [],
                wed: [],
                thu: [],
                fri: [],
                sat: [],
                sun: [],
                ...workingHours,
            };
        }
        const profile = await DoctorProfile.findOneAndUpdate({ userId: req.user!.userId }, { $setOnInsert: { userId: req.user!.userId }, $set: update }, { upsert: true, new: true, runValidators: true });
        return res.json({ profile });
    }
    catch (err) {
        next(err);
    }
}
export async function getPatientHistory(req: Request, res: Response, next: NextFunction) {
    try {
        const { patientId } = req.params;
        if (!Types.ObjectId.isValid(patientId)) {
            return res.status(400).json({ error: "Invalid patientId" });
        }
        const patient = await User.findOne({ _id: patientId, role: "patient" }).select("name");
        if (!patient) {
            return res.status(404).json({ error: "Patient not found" });
        }
        const hasRelationship = await Appointment.exists({
            doctorId: req.user!.userId,
            patientId,
            status: { $in: ["CONFIRMED", "COMPLETED"] },
        });
        if (!hasRelationship) {
            return res.status(403).json({ error: "No shared appointments with this patient" });
        }
        const visits = await Appointment.find({
            patientId,
            status: "COMPLETED",
        })
            .sort({ slotStart: -1 })
            .limit(10)
            .select("slotStart status");
        const ids = visits.map((v) => v._id);
        const [notes, summaries] = await Promise.all([
            PostVisitNote.find({ appointmentId: { $in: ids } }).select("appointmentId prescription"),
            PostVisitSummary.find({ appointmentId: { $in: ids } }).select("appointmentId medicationSchedule"),
        ]);
        const noteById = new Map(notes.map((n) => [n.appointmentId.toString(), n]));
        const summaryById = new Map(summaries.map((s) => [s.appointmentId.toString(), s]));
        return res.json({
            patient: { _id: patient._id, name: patient.name },
            visits: visits.map((v) => ({
                _id: v._id,
                slotStart: v.slotStart,
                status: v.status,
                prescription: noteById.get(v._id.toString())?.prescription ?? [],
                medicationSchedule: summaryById.get(v._id.toString())?.medicationSchedule ?? [],
            })),
        });
    }
    catch (err) {
        next(err);
    }
}
