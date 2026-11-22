import { createClient } from "@/lib/supabase/server";
import { displayName } from "@/lib/utils";
import type {
  AdminStats,
  DashboardStats,
  LevelDistributionPoint,
  WeakTopicPoint,
  WeeklyProgressPoint,
  WeekendCoverage,
} from "@/lib/types";
import type { Student } from "@/lib/types/database";
import { format } from "date-fns";
import {
  addCalendarDays,
  calendarDateToLocalNoon,
  daysBetween,
  resolveWeekendRange,
  startOfWeekOf,
  teachingDateOf,
  teachingDayStart,
  teachingToday,
} from "@/lib/utils/teachingCalendar";

type Client = Awaited<ReturnType<typeof createClient>>;

export const analyticsRepository = {
  async adminStats(supabase: Client): Promise<AdminStats> {
    const [{ count: totalStudents }, { count: totalVolunteers }, { data: progressToday }, revision] =
      await Promise.all([
        supabase.from("students").select("*", { count: "exact", head: true }).eq("is_active", true),
        supabase
          .from("volunteers")
          .select("*", { count: "exact", head: true })
          .eq("role", "volunteer")
          .eq("is_active", true),
        // Rejected debriefs aside, a filed debrief counts as "the
        // volunteer did their part today" even while it waits on its
        // Learning Circle lead — this stat measures activity, not
        // recorded learning state. See the note at the foot of this file.
        supabase.from("progress").select("student_id, session_date").neq("verification_status", "rejected"),
        supabase.from("students_needing_revision").select("student_id"),
      ]);

    const today = teachingToday();
    const updatedTodayIds = new Set(
      (progressToday ?? []).filter((p) => p.session_date === today).map((p) => p.student_id)
    );

    return {
      totalStudents: totalStudents ?? 0,
      totalVolunteers: totalVolunteers ?? 0,
      studentsUpdatedToday: updatedTodayIds.size,
      studentsNeedingRevision: revision.data?.length ?? 0,
    };
  },

  async dashboardStats(supabase: Client, volunteerId: string): Promise<DashboardStats> {
    const { data: assignments } = await supabase
      .from("assignments")
      .select("student_id")
      .eq("volunteer_id", volunteerId);
    const studentIds = (assignments ?? []).map((a) => a.student_id);

    if (studentIds.length === 0) {
      return { studentsAssigned: 0, studentsUpdatedThisWeek: 0, pendingUpdates: 0, studentsNeedingRevision: 0 };
    }

    const weekStart = startOfWeekOf(teachingToday());
    const [{ data: progressRows }, { data: revisionRows }] = await Promise.all([
      // Activity metric — includes debriefs still awaiting verification,
      // so a volunteer isn't told they have a "pending update" for a
      // student they already wrote up this week.
      supabase
        .from("progress")
        .select("student_id, created_at")
        .in("student_id", studentIds)
        .neq("verification_status", "rejected"),
      supabase.from("students_needing_revision").select("student_id").in("student_id", studentIds),
    ]);

    const updatedThisWeek = new Set(
      (progressRows ?? [])
        .filter((p) => teachingDateOf(p.created_at) >= weekStart)
        .map((p) => p.student_id)
    );

    const everUpdated = new Set((progressRows ?? []).map((p) => p.student_id));
    const pending = studentIds.filter((id) => !everUpdated.has(id)).length;

    return {
      studentsAssigned: studentIds.length,
      studentsUpdatedThisWeek: updatedThisWeek.size,
      pendingUpdates: pending,
      studentsNeedingRevision: revisionRows?.length ?? 0,
    };
  },

  async weeklyProgress(supabase: Client, weeks = 8, now: Date = new Date()): Promise<WeeklyProgressPoint[]> {
    // Weeks (Sunday-start) and the day each debrief was filed are taken in the teaching
    // calendar, so a debrief filed just after midnight IST lands in the right week.
    const currentWeekStart = startOfWeekOf(teachingToday(now));
    const firstWeekStart = addCalendarDays(currentWeekStart, -7 * (weeks - 1));
    const { data, error } = await supabase
      .from("progress")
      .select("created_at")
      .neq("verification_status", "rejected")
      .gte("created_at", teachingDayStart(firstWeekStart).toISOString());
    if (error) throw error;

    const label = (weekStart: string) => format(calendarDateToLocalNoon(weekStart), "MMM d");
    const buckets = new Map<string, number>();
    for (let i = weeks - 1; i >= 0; i--) {
      buckets.set(label(addCalendarDays(currentWeekStart, -7 * i)), 0);
    }
    for (const row of data ?? []) {
      const key = label(startOfWeekOf(teachingDateOf(row.created_at)));
      if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
    return Array.from(buckets.entries()).map(([week, updates]) => ({ week, updates }));
  },

  async levelDistribution(supabase: Client, subject: "english" | "math"): Promise<LevelDistributionPoint[]> {
    const column = subject === "english" ? "english_level" : "math_level";
    const { data, error } = await supabase.from("students").select(column).eq("is_active", true);
    if (error) throw error;

    const order = ["beginner", "developing", "proficient", "advanced"];
    const counts = new Map(order.map((l) => [l, 0]));
    for (const row of data ?? []) {
      // `column` is one of the two literal level columns, so this narrows
      // the loosely-typed dynamic-column select back to a known field
      // instead of casting to an index-signature type (which would be
      // `string | undefined` under `noUncheckedIndexedAccess`).
      const level = (row as Pick<Student, "english_level" | "math_level">)[column];
      counts.set(level, (counts.get(level) ?? 0) + 1);
    }
    return order.map((level) => ({ level, count: counts.get(level) ?? 0 }));
  },

  async weakTopics(supabase: Client, limit = 6): Promise<WeakTopicPoint[]> {
    const { data, error } = await supabase
      .from("progress")
      .select("english_topic, english_status, math_topic, math_status")
      // Learning-state metric: only verified debriefs count.
      .eq("verification_status", "verified")
      .in("english_status", ["needs_help", "not_understood"]);
    if (error) throw error;

    const { data: mathData } = await supabase
      .from("progress")
      .select("math_topic, math_status")
      .eq("verification_status", "verified")
      .in("math_status", ["needs_help", "not_understood"]);

    const counts = new Map<string, number>();
    for (const row of data ?? []) {
      if (row.english_topic) counts.set(row.english_topic, (counts.get(row.english_topic) ?? 0) + 1);
    }
    for (const row of mathData ?? []) {
      if (row.math_topic) counts.set(row.math_topic, (counts.get(row.math_topic) ?? 0) + 1);
    }

    return Array.from(counts.entries())
      .map(([topic, count]) => ({ topic, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  },

  /** Volunteers who haven't logged an update for any assigned student in `days`. */
  async pendingVolunteers(supabase: Client, days = 14) {
    const [{ data: volunteers }, { data: assignments }, { data: progressRows }] = await Promise.all([
      supabase.from("volunteers").select("id, name, preferred_name").eq("role", "volunteer").eq("is_active", true),
      supabase.from("assignments").select("volunteer_id, student_id"),
      // Diligence metric — a volunteer who filed a debrief has logged an
      // update, whether or not their lead admin has got to it yet.
      supabase.from("progress").select("volunteer_id, created_at").neq("verification_status", "rejected"),
    ]);

    const lastUpdateByVolunteer = new Map<string, string>();
    for (const row of progressRows ?? []) {
      const existing = lastUpdateByVolunteer.get(row.volunteer_id);
      if (!existing || new Date(row.created_at) > new Date(existing)) {
        lastUpdateByVolunteer.set(row.volunteer_id, row.created_at);
      }
    }

    const assignedVolunteerIds = new Set((assignments ?? []).map((a) => a.volunteer_id));

    return (volunteers ?? [])
      .filter((v) => assignedVolunteerIds.has(v.id))
      .map((v) => {
        const last = lastUpdateByVolunteer.get(v.id);
        const daysSince = last ? daysBetween(teachingDateOf(last), teachingToday()) : Infinity;
        return { id: v.id, name: displayName(v), daysSinceUpdate: daysSince };
      })
      .filter((v) => v.daysSinceUpdate >= days);
  },

  /**
   * Weekend coverage: which active students got a progress update on a given
   * weekend (Sat–Sun), and which didn't. This program only runs weekend
   * sessions, so "coverage" for a weekend is the operational health metric —
   * a volunteer no-show or a missed update shows up here immediately.
   * `referenceSaturday` (ISO "YYYY-MM-DD") lets the admin page navigate
   * prev/next; defaults to the most recent Saturday on/before today in the teaching calendar (Asia/Kolkata).
   */
  async weekendCoverage(supabase: Client, referenceSaturday?: string, now: Date = new Date()): Promise<WeekendCoverage> {
    const { start: weekendStart, end: weekendEnd } = resolveWeekendRange(referenceSaturday, now);

    const [{ data: students }, { data: progressRows }] = await Promise.all([
      supabase.from("students").select("id, name, grade, photo_url").eq("is_active", true).order("name"),
      supabase
        .from("progress")
        .select("student_id, session_date")
        // Operational coverage: did the session happen and get written
        // up? A debrief awaiting verification still answers yes. Keyed on
        // the date the session HAPPENED, so late write-ups land in the
        // right weekend.
        .neq("verification_status", "rejected")
        .gte("session_date", weekendStart)
        .lte("session_date", weekendEnd),
    ]);

    const updatedIds = new Set((progressRows ?? []).map((p) => p.student_id));
    const all = (students ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      grade: s.grade,
      photoUrl: s.photo_url,
    }));
    const updatedStudents = all.filter((s) => updatedIds.has(s.id));
    const missingStudents = all.filter((s) => !updatedIds.has(s.id));
    const total = all.length;

    return {
      weekendStart,
      weekendEnd,
      totalActiveStudents: total,
      updatedCount: updatedStudents.length,
      missingCount: missingStudents.length,
      coveragePct: total > 0 ? Math.round((updatedStudents.length / total) * 100) : 0,
      updatedStudents,
      missingStudents,
    };
  },
};

// ----------------------------------------------------------------------------
// A NOTE ON VERIFICATION AND WHICH METRICS COUNT WHAT
//
// Migration 008 introduced Learning Circles: a debrief filed by a circle
// member is 'pending' until that circle's lead admin verifies it, at which
// point it becomes 'verified' and is "recorded".
//
// The queries above deliberately split two different questions:
//
//   * LEARNING-STATE metrics — what do we believe about this student?
//     (weakTopics, latest_progress, students_needing_revision, roadmap
//     continuity, exports.) These read VERIFIED rows only. An unverified
//     claim about a student's understanding shouldn't steer teaching.
//
//   * ACTIVITY / COVERAGE metrics — did the volunteer show up and write it
//     up? (adminStats.studentsUpdatedToday, dashboardStats,
//     weeklyProgress, pendingVolunteers, weekendCoverage.) These count
//     anything NOT rejected, pending included. The volunteer finished their
//     work the moment they submitted; holding an admin's queue latency
//     against them would make these numbers read as no-shows.
//
// Because every pre-008 row was backfilled to 'verified', both groups
// behave exactly as before for any org that never creates a circle.
// ----------------------------------------------------------------------------
