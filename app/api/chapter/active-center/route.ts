import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireChapterLeaderApi } from "@/lib/api/requireAuth";
import { apiError } from "@/lib/api/errors";
import { activeCenterSchema } from "@/lib/validations/chapter";
import { chapterRepository } from "@/lib/repositories/chapterRepository";

/**
 * PUT /api/chapter/active-center — chapter leader only. `{ centerId }` selects the center every
 * existing screen, report and list then shows; `{ centerId: null }` returns to the whole chapter.
 * The database refuses a center outside the caller's chapter, so this cannot be used to widen access.
 */
export async function PUT(request: Request) {
  try {
    await requireChapterLeaderApi();
    const parsed = activeCenterSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const supabase = await createClient();
    await chapterRepository.setActiveCenter(supabase, parsed.data.centerId);
    return NextResponse.json({ ok: true, centerId: parsed.data.centerId });
  } catch (error) {
    return apiError(error);
  }
}
