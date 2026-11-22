import type { SessionOverview } from "@/lib/types/database";

/**
 * What a volunteer should be offered when they open a student in Cover a Student. Pure; fed with
 * THIS volunteer's recent sessions for THIS student (from session_overview).
 *
 *  - continue        an in-progress session — today's, or the one the volunteer explicitly chose
 *  - resubmit        a session whose debrief was rejected — file a replacement against that session
 *  - already_filed   today's debrief already exists (awaiting verification / recorded): the database
 *                    allows one live debrief per volunteer, student and date, so starting again is refused
 *  - new             nothing in the way: begin a fresh session dated today
 *
 * Older unfinished work is never silently resumed as if it were today's (that would back-date a
 * new debrief); it is listed in `otherActionable` so the volunteer chooses to finish or cancel it.
 */
export type CoverEntry =
  | { kind: "new" }
  | { kind: "continue"; session: SessionOverview }
  | { kind: "resubmit"; session: SessionOverview }
  | { kind: "already_filed"; session: SessionOverview };

export type CoverEntryResult = {
  entry: CoverEntry;
  /** Other sessions of this volunteer for this student that still need action (finish / resubmit). */
  otherActionable: SessionOverview[];
};

const newestFirst = (a: SessionOverview, b: SessionOverview) =>
  a.session_date < b.session_date ? 1 : a.session_date > b.session_date ? -1 : a.created_at < b.created_at ? 1 : -1;

export function decideCoverEntry(input: {
  /** This volunteer's sessions for this student, any order (typically the last ~14 days). */
  sessions: readonly SessionOverview[];
  today: string;
  /** `?session=` — the session the volunteer chose from Today / a banner. */
  requestedSessionId?: string | null;
}): CoverEntryResult {
  const sessions = [...input.sessions].sort(newestFirst);
  const actionable = sessions.filter((s) => s.state === "in_progress" || s.state === "debrief_rejected");

  const requested = input.requestedSessionId ? actionable.find((s) => s.session_id === input.requestedSessionId) : undefined;
  const todaysOpen = sessions.find((s) => s.session_date === input.today && s.state === "in_progress");

  const target = requested ?? todaysOpen;
  if (target) {
    return {
      entry: target.state === "in_progress" ? { kind: "continue", session: target } : { kind: "resubmit", session: target },
      otherActionable: actionable.filter((s) => s.session_id !== target.session_id),
    };
  }

  const filedToday = sessions.find(
    (s) => s.session_date === input.today && (s.state === "awaiting_verification" || s.state === "recorded" || s.state === "completed")
  );
  if (filedToday) return { entry: { kind: "already_filed", session: filedToday }, otherActionable: actionable };

  return { entry: { kind: "new" }, otherActionable: actionable };
}
