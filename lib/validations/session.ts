import { z } from "zod";
import { dateStringSchema, isRealCalendarDate } from "@/lib/validations/dateString";
import { addCalendarDays, teachingToday } from "@/lib/utils/teachingCalendar";

/**
 * Shared "a session happened on this date" rule, in this order: it must be a REAL calendar
 * date (dateStringSchema — no JavaScript date normalisation, so 2026-02-30 and a non-leap
 * 02-29 fail), never in the future, and at most 14 days ago. Both window checks are made in
 * the TEACHING calendar (Asia/Kolkata, see lib/utils/teachingCalendar.ts) so they agree with
 * the database's teaching_today(): today and today−14 are allowed.
 * Volunteer-facing rule; admins may back-date further in the database.
 * `now` is injectable so the rule can be tested at any instant.
 */
export function buildSessionDateSchema(now: () => Date = () => new Date()) {
  return dateStringSchema
    .refine((d) => !isRealCalendarDate(d) || d <= teachingToday(now()), "Session date cannot be in the future")
    .refine(
      (d) => !isRealCalendarDate(d) || d >= addCalendarDays(teachingToday(now()), -14),
      "Session date can be at most 14 days ago"
    );
}

export const sessionDateSchema = buildSessionDateSchema();

/** POST /api/sessions — begin a session for a student. */
export const beginSessionSchema = z.object({
  student_id: z.string().uuid(),
  session_date: sessionDateSchema.optional(),
});
export type BeginSessionValues = z.infer<typeof beginSessionSchema>;

/** PATCH /api/sessions/[id] — the only client-driven change is cancelling. */
export const cancelSessionSchema = z.object({
  status: z.literal("cancelled"),
  cancel_reason: z.string().trim().max(300).optional(),
});
export type CancelSessionValues = z.infer<typeof cancelSessionSchema>;
