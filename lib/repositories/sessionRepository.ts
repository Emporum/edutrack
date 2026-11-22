import type { createClient } from "@/lib/supabase/server";
import { ApiError } from "@/lib/api/errors";
import type { Session, SessionOverview } from "@/lib/types/database";
import type { BeginSessionValues, CancelSessionValues } from "@/lib/validations/session";

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * Data access for sessions. All business rules (attendance, one live debrief, date
 * window, status machine) are enforced by the database — this layer only issues the
 * statements and lets rule violations surface as PostgREST errors, which apiError()
 * turns into friendly 4xx responses.
 */
/** The unique index that allows only one OPEN session per student/volunteer/date. */
export function isOpenSessionConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  return e.code === "23505" && (e.message ?? "").includes("uq_sessions_open");
}

export const sessionRepository = {
  /**
   * Begin a session. Auto-records the volunteer as present; refused if they are marked
   * absent/excused. Idempotent under a double click or a concurrent request: if another
   * request already opened this student/volunteer/date (uq_sessions_open), the existing open
   * session is re-read and returned with `alreadyOpen: true` instead of failing.
   */
  async begin(
    supabase: Client,
    volunteerId: string,
    values: BeginSessionValues
  ): Promise<{ session: Session; alreadyOpen: boolean }> {
    const { data, error } = await supabase
      .from("sessions")
      .insert({
        student_id: values.student_id,
        volunteer_id: volunteerId,
        ...(values.session_date ? { session_date: values.session_date } : {}),
      })
      .select()
      .single();
    if (!error) return { session: data, alreadyOpen: false };
    if (!isOpenSessionConflict(error)) throw error;

    let q = supabase
      .from("sessions")
      .select("*")
      .eq("student_id", values.student_id)
      .eq("volunteer_id", volunteerId)
      .eq("status", "in_progress");
    if (values.session_date) q = q.eq("session_date", values.session_date);
    const { data: existing, error: rereadError } = await q
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (rereadError) throw rereadError;
    if (!existing) {
      throw new ApiError(409, "Another request for this student was in progress. Please try again.");
    }
    return { session: existing, alreadyOpen: true };
  },

  async getById(supabase: Client, id: string): Promise<Session | null> {
    const { data, error } = await supabase.from("sessions").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data;
  },

  /** Cancel a session (owner or admin; an admin may also cancel a completed one once its debrief is rejected). */
  async cancel(supabase: Client, id: string, values: CancelSessionValues): Promise<Session> {
    const { data, error } = await supabase
      .from("sessions")
      .update({ status: "cancelled", cancel_reason: values.cancel_reason || null })
      .eq("id", id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) throw Object.assign(new Error("Session not found or you cannot change it."), { notFound: true });
    return data;
  },

  /** One row per session with attendance + debrief state. Newest first. */
  async overview(
    supabase: Client,
    filters: { studentId?: string; volunteerId?: string; from?: string; to?: string; limit?: number }
  ): Promise<SessionOverview[]> {
    let q = supabase
      .from("session_overview")
      .select("*")
      .order("session_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(filters.limit ?? 100);
    if (filters.studentId) q = q.eq("student_id", filters.studentId);
    if (filters.volunteerId) q = q.eq("volunteer_id", filters.volunteerId);
    if (filters.from) q = q.gte("session_date", filters.from);
    if (filters.to) q = q.lte("session_date", filters.to);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as SessionOverview[];
  },
};
