import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserApi } from "@/lib/api/requireAuth";
import { apiError } from "@/lib/api/errors";
import { dateStringSchema } from "@/lib/validations/dateString";
import { beginSessionSchema } from "@/lib/validations/session";
import { sessionRepository } from "@/lib/repositories/sessionRepository";

/**
 * GET /api/sessions?studentId=&volunteerId=&from=&to=&limit=
 *   Any signed-in user: sessions with their derived state (continuity across rotation).
 *   Attendance status is only populated for the volunteer's own sessions and for admins
 *   (RLS on attendance).
 */
export async function GET(request: Request) {
  try {
    await requireUserApi();
    const supabase = await createClient();
    const sp = new URL(request.url).searchParams;
    const studentId = sp.get("studentId") ?? undefined;
    const volunteerId = sp.get("volunteerId") ?? undefined;
    const from = sp.get("from") ?? undefined;
    const to = sp.get("to") ?? undefined;
    for (const [label, value] of [["from", from], ["to", to]] as const) {
      if (value && !dateStringSchema.safeParse(value).success) {
        return NextResponse.json({ error: `Invalid '${label}' date` }, { status: 400 });
      }
    }
    const limit = Math.min(Math.max(Number(sp.get("limit") ?? 100) || 100, 1), 500);
    const sessions = await sessionRepository.overview(supabase, { studentId, volunteerId, from, to, limit });
    return NextResponse.json({ sessions });
  } catch (error) {
    return apiError(error);
  }
}

/**
 * POST /api/sessions — begin a session for any active student (weekend rotation). Idempotent:
 * a repeat or concurrent start returns the existing open session (200, already_open: true).
 * The database records the volunteer as present and refuses if they are marked
 * absent/excused, the student is inactive, or the date is out of range.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUserApi();
    const values = beginSessionSchema.parse(await request.json());
    const supabase = await createClient();
    const { session, alreadyOpen } = await sessionRepository.begin(supabase, user.id, values);
    // 200 + already_open when the same session was already started (double click / race).
    return NextResponse.json({ session, already_open: alreadyOpen }, { status: alreadyOpen ? 200 : 201 });
  } catch (error) {
    return apiError(error);
  }
}
