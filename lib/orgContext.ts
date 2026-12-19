import type { createClient } from "@/lib/supabase/server";
import type { OrgContext, OrgContextRow } from "@/lib/types";

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * Used when the database reports no organisation row for a signed-in, active user. That happens
 * only for a user who has not been placed in a center yet (e.g. just invited, while several
 * centers exist): they are shown an empty workspace, never another center's data. Class structure
 * falls back to the pre-centers behaviour ("both subjects every day").
 */
export const EMPTY_ORG_CONTEXT: OrgContext = {
  centerId: null,
  centerName: null,
  chapterId: null,
  chapterName: null,
  isChapterLeader: false,
  activeCenterId: null,
  activeCenterName: null,
  chapterCenterCount: 0,
  classStructure: "same_day",
  mathWeekday: null,
  englishWeekday: null,
};

/** Pure mapping of the database row, kept separate so it can be tested without a database. */
export function toOrgContext(row: OrgContextRow | null | undefined): OrgContext {
  if (!row) return EMPTY_ORG_CONTEXT;
  return {
    centerId: row.center_id,
    centerName: row.center_name,
    chapterId: row.chapter_id,
    chapterName: row.chapter_name,
    isChapterLeader: row.is_chapter_leader === true,
    activeCenterId: row.is_chapter_leader ? row.active_center_id : null,
    activeCenterName: row.is_chapter_leader ? row.active_center_name : null,
    chapterCenterCount: Number(row.chapter_center_count ?? 0),
    classStructure: row.class_structure ?? "same_day",
    mathWeekday: row.math_weekday,
    englishWeekday: row.english_weekday,
  };
}

/**
 * One database call (`my_org_context()`), made with the signed-in user's own session, so the answer
 * is whatever the database itself says about the caller — never something the client supplied.
 * Never throws: if the function is unavailable (migration 016 not applied yet) the user simply gets
 * the empty context and the app behaves exactly as it did before centers existed.
 */
export async function loadOrgContext(supabase: Client): Promise<OrgContext> {
  const { data, error } = await supabase.rpc("my_org_context");
  if (error) return EMPTY_ORG_CONTEXT;
  const rows = (data ?? []) as OrgContextRow[];
  return toOrgContext(rows[0]);
}
