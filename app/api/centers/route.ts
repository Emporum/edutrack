import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireChapterLeaderApi, requireUserApi } from "@/lib/api/requireAuth";
import { apiError } from "@/lib/api/errors";
import { centerCreateSchema } from "@/lib/validations/chapter";
import { chapterRepository } from "@/lib/repositories/chapterRepository";

/** GET /api/centers — the centers the caller oversees with their headline numbers: every center of
 * the chapter for the chapter leader, only their own center for anyone else. */
export async function GET() {
  try {
    await requireUserApi();
    const supabase = await createClient();
    const centers = await chapterRepository.listCenterStats(supabase);
    return NextResponse.json({ centers });
  } catch (error) {
    return apiError(error);
  }
}

/** POST /api/centers — chapter leader only. Creating a center is all it takes: it is immediately ready
 * for its leaders (students, volunteers, assignments, attendance, circles, reports, the shared curriculum). */
export async function POST(request: Request) {
  try {
    await requireChapterLeaderApi();
    const parsed = centerCreateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const supabase = await createClient();
    const id = await chapterRepository.createCenter(supabase, parsed.data);
    return NextResponse.json({ center: { id } }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
