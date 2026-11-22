import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireUserApi } from "@/lib/api/requireAuth";
import { apiError } from "@/lib/api/errors";
import { cancelSessionSchema } from "@/lib/validations/session";
import { sessionRepository } from "@/lib/repositories/sessionRepository";

const idSchema = z.string().uuid();

/** PATCH /api/sessions/[id] — cancel a session (its volunteer, or an admin). */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireUserApi();
    const { id: rawId } = await params;
    const id = idSchema.parse(rawId);
    const values = cancelSessionSchema.parse(await request.json());
    const supabase = await createClient();
    const session = await sessionRepository.cancel(supabase, id, values);
    return NextResponse.json({ session });
  } catch (error) {
    return apiError(error);
  }
}
