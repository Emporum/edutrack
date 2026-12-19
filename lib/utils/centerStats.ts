import type { CenterStats } from "@/lib/types/database";

/** present-or-late share of marked attendance, 0-100, or null when nothing was marked in the window. */
export function attendanceRatePct(marked: number, present: number): number | null {
  return marked > 0 ? Math.round((present / marked) * 100) : null;
}

export type ChapterTotals = {
  centers: number;
  students: number;
  volunteers: number;
  centerLeaders: number;
  sessions30d: number;
  debriefs30d: number;
  pendingVerifications: number;
  attendanceRatePct: number | null;
  avgEffort: number | null;
};

/**
 * Chapter-wide aggregates, derived only from the per-center rows the database returned (so they can
 * never include a center the caller may not see). Inactive centers are listed but not counted in the
 * totals; the average effort is weighted by each center's number of debriefs, not a mean of means.
 */
export function chapterTotals(centers: readonly CenterStats[]): ChapterTotals {
  const live = centers.filter((c) => c.is_active);
  const sum = (pick: (c: CenterStats) => number) => live.reduce((n, c) => n + pick(c), 0);
  const effortWeight = live.reduce((n, c) => n + (c.avg_effort_30d === null ? 0 : c.debriefs_30d), 0);
  const effortSum = live.reduce((n, c) => n + (c.avg_effort_30d === null ? 0 : c.avg_effort_30d * c.debriefs_30d), 0);
  return {
    centers: live.length,
    students: sum((c) => c.active_students),
    volunteers: sum((c) => c.active_volunteers),
    centerLeaders: sum((c) => c.center_leaders),
    sessions30d: sum((c) => c.sessions_30d),
    debriefs30d: sum((c) => c.debriefs_30d),
    pendingVerifications: sum((c) => c.pending_verifications),
    attendanceRatePct: attendanceRatePct(sum((c) => c.attendance_marked_30d), sum((c) => c.attendance_present_30d)),
    avgEffort: effortWeight > 0 ? Math.round((effortSum / effortWeight) * 10) / 10 : null,
  };
}
