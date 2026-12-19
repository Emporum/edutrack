import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireChapterLeaderApi, requireUserApi } from "@/lib/api/requireAuth";
import { apiError, ApiError } from "@/lib/api/errors";
import { chapterUpdateSchema } from "@/lib/validations/chapter";
import { chapterRepository } from "@/lib/repositories/chapterRepository";

/** GET /api/chapter — any signed-in user: their own chapter, including its class structure
 * (leaders and volunteers both need to see how classes are scheduled). */
export async function GET() {
  try {
    await requireUserApi();
    const supabase = await createClient();
    const chapter = await chapterRepository.getMine(supabase);
    return NextResponse.json({ chapter });
  } catch (error) {
    return apiError(error);
  }
}

/** PATCH /api/chapter — chapter leader only. Chapter name and the chapter-wide class structure. */
export async function PATCH(request: Request) {
  try {
    const user = await requireChapterLeaderApi();
    if (!user.org.chapterId) throw new ApiError(404, "Chapter not found");
    const parsed = chapterUpdateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const supabase = await createClient();
    const chapter = await chapterRepository.updateChapter(supabase, user.org.chapterId, parsed.data);
    return NextResponse.json({ chapter });
  } catch (error) {
    return apiError(error);
  }
}
