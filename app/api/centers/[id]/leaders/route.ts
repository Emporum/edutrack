import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireChapterLeaderApi } from "@/lib/api/requireAuth";
import { apiError } from "@/lib/api/errors";
import { centerLeaderSchema } from "@/lib/validations/chapter";
import { chapterRepository } from "@/lib/repositories/chapterRepository";

const idSchema = z.string().uuid("Invalid center id");

/** POST /api/centers/:id/leaders — chapter leader only. Makes a person a leader of this center (a center
 * can have several). The person must already belong to the center or to no center yet. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireChapterLeaderApi();
    const id = idSchema.parse((await params).id);
    const parsed = centerLeaderSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const supabase = await createClient();
    await chapterRepository.assignLeader(supabase, id, parsed.data.userId);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

/** DELETE /api/centers/:id/leaders — chapter leader only. Body `{ userId }`. The person stays in the
 * center as a volunteer. The chapter leader themself cannot be removed this way. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireChapterLeaderApi();
    const id = idSchema.parse((await params).id);
    const parsed = centerLeaderSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const supabase = await createClient();
    await chapterRepository.removeLeader(supabase, id, parsed.data.userId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
