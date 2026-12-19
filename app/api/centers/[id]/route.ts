import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireChapterLeaderApi, requireUserApi } from "@/lib/api/requireAuth";
import { ApiError, apiError } from "@/lib/api/errors";
import { centerUpdateSchema } from "@/lib/validations/chapter";
import { chapterRepository } from "@/lib/repositories/chapterRepository";

const idSchema = z.string().uuid("Invalid center id");

/** GET /api/centers/:id — a center the caller oversees, with its numbers and (for leaders) its people. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUserApi();
    const id = idSchema.parse((await params).id);
    const supabase = await createClient();
    const center = await chapterRepository.getCenterStats(supabase, id);
    if (!center) throw new ApiError(404, "Center not found");
    const people = user.role === "admin" ? await chapterRepository.listPeople(supabase, id) : [];
    return NextResponse.json({ center, people });
  } catch (error) {
    return apiError(error);
  }
}

/** PATCH /api/centers/:id — chapter leader only: details, or deactivate/reactivate. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireChapterLeaderApi();
    const id = idSchema.parse((await params).id);
    const parsed = centerUpdateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const supabase = await createClient();
    const center = await chapterRepository.updateCenter(supabase, id, parsed.data);
    return NextResponse.json({ center });
  } catch (error) {
    return apiError(error);
  }
}
