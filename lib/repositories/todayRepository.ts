import type { createClient } from "@/lib/supabase/server";
import { sessionRepository } from "@/lib/repositories/sessionRepository";
import { attendanceRepository } from "@/lib/repositories/attendanceRepository";
import { learningCircleRepository } from "@/lib/repositories/learningCircleRepository";
import { progressRepository } from "@/lib/repositories/progressRepository";
import { addCalendarDays, teachingToday } from "@/lib/utils/teachingCalendar";
import { bucketSessions, sessionsNeedingAction } from "@/lib/utils/todaySummary";

type Client = Awaited<ReturnType<typeof createClient>>;

/** How far back unfinished work is surfaced on Today (matches the volunteer back-dating window). */
const LOOKBACK_DAYS = 14;

/** Read-only data for the Today screens; "today" is the teaching calendar (Asia/Kolkata). */
export const todayRepository = {
  async forVolunteer(supabase: Client, volunteerId: string, now: Date = new Date()) {
    const today = teachingToday(now);
    const [recent, attendanceToday] = await Promise.all([
      sessionRepository.overview(supabase, { volunteerId, from: addCalendarDays(today, -LOOKBACK_DAYS), to: today, limit: 100 }),
      attendanceRepository.statusFor(supabase, volunteerId, today),
    ]);
    return {
      today,
      attendanceToday,
      todays: recent.filter((r) => r.session_date === today),
      needsAction: sessionsNeedingAction(recent, volunteerId),
    };
  },

  async forAdmin(supabase: Client, adminId: string, now: Date = new Date()) {
    const today = teachingToday(now);
    const [recent, attendance, pending, revision] = await Promise.all([
      sessionRepository.overview(supabase, { from: addCalendarDays(today, -LOOKBACK_DAYS), to: today, limit: 300 }),
      attendanceRepository.listForDate(supabase, today),
      learningCircleRepository.listPendingDebriefs(supabase, adminId),
      progressRepository.needingRevision(supabase),
    ]);
    const todays = recent.filter((r) => r.session_date === today);
    const buckets = bucketSessions(recent);
    const presentToday = attendance.filter((a) => a.status === "present" || a.status === "late").length;
    return {
      today,
      todays,
      inProgress: buckets.in_progress,
      awaitingVerification: buckets.awaiting_verification,
      rejected: buckets.debrief_rejected,
      attendanceCounts: {
        present: attendance.filter((a) => a.status === "present").length,
        late: attendance.filter((a) => a.status === "late").length,
        absent: attendance.filter((a) => a.status === "absent").length,
        excused: attendance.filter((a) => a.status === "excused").length,
        total: attendance.length,
        presentOrLate: presentToday,
      },
      myPendingDebriefs: pending.length,
      studentsNeedingRevision: revision.length,
    };
  },
};
