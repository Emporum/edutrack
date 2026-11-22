import type { SessionOverview, SessionState } from "@/lib/types/database";

/** Pure grouping of session_overview rows for the Today screens. */

export type TodayBuckets = Record<SessionState, SessionOverview[]>;

export function bucketSessions(rows: readonly SessionOverview[]): TodayBuckets {
  const buckets: TodayBuckets = {
    in_progress: [], awaiting_verification: [], recorded: [], debrief_rejected: [], completed: [], cancelled: [],
  };
  for (const row of rows) buckets[row.state].push(row);
  return buckets;
}

/** Sessions that still need the volunteer to DO something (finish the session / fix a rejected debrief). */
export function sessionsNeedingAction(rows: readonly SessionOverview[], volunteerId: string): SessionOverview[] {
  return rows
    .filter((r) => r.volunteer_id === volunteerId && (r.state === "in_progress" || r.state === "debrief_rejected"))
    .sort((a, b) => (a.session_date < b.session_date ? 1 : a.session_date > b.session_date ? -1 : a.created_at < b.created_at ? 1 : -1));
}

export const STATE_LABEL: Record<SessionState, string> = {
  in_progress: "In progress",
  awaiting_verification: "Awaiting verification",
  recorded: "Recorded",
  debrief_rejected: "Debrief rejected",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** The next step offered for a session, if any. */
export function sessionAction(row: Pick<SessionOverview, "state" | "student_id">): { label: string; href: string } | null {
  if (row.state === "in_progress") return { label: "Continue session", href: `/cover/${row.student_id}` };
  if (row.state === "debrief_rejected") return { label: "Resubmit debrief", href: `/cover/${row.student_id}` };
  return null;
}
