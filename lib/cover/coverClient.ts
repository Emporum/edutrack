import type { Session } from "@/lib/types/database";

/**
 * Browser-side calls for Cover a Student. They only talk to the existing session API (which
 * authenticates the user, takes the volunteer identity from the session — never from the client —
 * and lets the database enforce every rule). `fetchImpl` is injectable so the behaviour, including
 * the idempotent double-click response, is unit-tested.
 */
export type StartSessionResult =
  | { ok: true; session: Pick<Session, "id" | "session_date" | "status">; alreadyOpen: boolean }
  | { ok: false; message: string };

async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    /* not JSON */
  }
  return fallback;
}

/** POST /api/sessions. 201 = started, 200 + already_open = the same session was already open (double click / race). */
export async function startSession(studentId: string, fetchImpl: typeof fetch = fetch): Promise<StartSessionResult> {
  try {
    const res = await fetchImpl("/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ student_id: studentId }),
    });
    if (!res.ok) return { ok: false, message: await errorMessage(res, "Could not start the session. Please try again.") };
    const body = (await res.json()) as { session: Pick<Session, "id" | "session_date" | "status">; already_open?: boolean };
    return { ok: true, session: body.session, alreadyOpen: !!body.already_open };
  } catch {
    return { ok: false, message: "Could not reach the server. Check your connection and try again." };
  }
}

export type CancelSessionResult = { ok: true } | { ok: false; message: string };

/** PATCH /api/sessions/[id] — the session's volunteer (or an admin) cancels it. */
export async function cancelSession(sessionId: string, reason?: string, fetchImpl: typeof fetch = fetch): Promise<CancelSessionResult> {
  try {
    const res = await fetchImpl(`/api/sessions/${sessionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled", ...(reason ? { cancel_reason: reason } : {}) }),
    });
    if (!res.ok) return { ok: false, message: await errorMessage(res, "Could not cancel the session.") };
    return { ok: true };
  } catch {
    return { ok: false, message: "Could not reach the server. Check your connection and try again." };
  }
}
