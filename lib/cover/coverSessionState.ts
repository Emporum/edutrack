import type { Session } from "@/lib/types/database";
import type { Subject } from "@/lib/types/database";

/**
 * The Cover a Student state machine. Pure (no React, no fetch) so every transition — especially
 * the ones that guard against double submission — is unit-tested.
 *
 *   choose --start--> starting --ok--> in_progress --submit--> submitting --ok--> done
 *      ^                  |                 ^                      |
 *      +------fail--------+                 +--------fail----------+
 *
 * Starting a session is idempotent on the server too (POST /api/sessions returns the already-open
 * session), so a second click here is ignored client-side AND harmless server-side.
 */
export type CoverPhase = "choose" | "starting" | "in_progress" | "submitting" | "done";

export type CoverState = {
  phase: CoverPhase;
  subjects: Subject[];
  sessionId: string | null;
  /** True when the session was already open (continuing, or a repeat click returned the existing one). */
  continued: boolean;
  /** True when the debrief being filed replaces a rejected one. */
  resubmitting: boolean;
  error: string | null;
};

export type CoverAction =
  | { type: "toggle_subject"; subject: Subject }
  | { type: "start" }
  | { type: "start_ok"; session: Pick<Session, "id">; alreadyOpen: boolean }
  | { type: "start_failed"; message: string }
  | { type: "submit" }
  | { type: "submit_ok" }
  | { type: "submit_failed"; message: string };

export function initialCoverState(init: {
  openSessionId?: string | null;
  resubmitSessionId?: string | null;
  /**
   * The subjects the chapter schedules for today (class structure, migration 016). When exactly one
   * subject is scheduled it is the one pre-selected; otherwise (both, none, or not provided) both
   * are, exactly as before. It only sets the DEFAULT: the volunteer can still choose any subject.
   */
  scheduledSubjects?: Subject[];
}): CoverState {
  const sessionId = init.openSessionId ?? init.resubmitSessionId ?? null;
  const scheduled = init.scheduledSubjects ?? [];
  return {
    phase: sessionId ? "in_progress" : "choose",
    subjects: scheduled.length === 1 ? [...scheduled] : ["english", "math"],
    sessionId,
    continued: !!init.openSessionId,
    resubmitting: !init.openSessionId && !!init.resubmitSessionId,
    error: null,
  };
}

export function canStart(state: CoverState): boolean {
  return state.phase === "choose" && state.subjects.length > 0;
}

export function coverReducer(state: CoverState, action: CoverAction): CoverState {
  switch (action.type) {
    case "toggle_subject": {
      if (state.phase !== "choose" && state.phase !== "in_progress") return state;
      const has = state.subjects.includes(action.subject);
      // At least one subject must stay selected.
      if (has && state.subjects.length === 1) return state;
      const subjects = has ? state.subjects.filter((s) => s !== action.subject) : [...state.subjects, action.subject];
      return { ...state, subjects: (["english", "math"] as Subject[]).filter((s) => subjects.includes(s)), error: null };
    }
    case "start":
      return canStart(state) ? { ...state, phase: "starting", error: null } : state; // a repeat click while starting is ignored
    case "start_ok":
      if (state.phase !== "starting") return state;
      return { ...state, phase: "in_progress", sessionId: action.session.id, continued: action.alreadyOpen, error: null };
    case "start_failed":
      if (state.phase !== "starting") return state;
      return { ...state, phase: "choose", error: action.message };
    case "submit":
      return state.phase === "in_progress" ? { ...state, phase: "submitting", error: null } : state;
    case "submit_ok":
      return state.phase === "submitting" ? { ...state, phase: "done", error: null } : state;
    case "submit_failed":
      return state.phase === "submitting" ? { ...state, phase: "in_progress", error: action.message } : state;
    default:
      return state;
  }
}
