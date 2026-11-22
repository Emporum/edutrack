import type { ProgressFormValues } from "@/lib/validations/progress";

/**
 * The body sent to POST /api/progress. When the debrief belongs to a session the volunteer began
 * (or one whose earlier debrief was rejected) the session id is attached so the server links the
 * debrief to THAT session; otherwise the server finds or creates the session for the day. The
 * volunteer and student identity are never taken from here beyond student_id — the API uses the
 * signed-in user.
 */
export function buildDebriefPayload(values: ProgressFormValues, sessionId?: string): ProgressFormValues {
  return sessionId ? { ...values, session_id: sessionId } : values;
}
