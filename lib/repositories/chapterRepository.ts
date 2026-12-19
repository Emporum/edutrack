import { createClient } from "@/lib/supabase/server";
import type { Center, CenterPerson, CenterStats, Chapter } from "@/lib/types/database";
import type { CenterCreateValues, CenterUpdateValues, ChapterUpdateValues } from "@/lib/validations/chapter";
import { ApiError } from "@/lib/api/errors";

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * Chapter / center operations. Authorization is NOT decided here: every call runs as the signed-in
 * user, so Row Level Security and the database's own functions (create_center, assign_center_leader,
 * set_class_structure, set_active_center …) are what allow or refuse it. The route handlers add a
 * friendly pre-check (requireChapterLeaderApi) purely so callers get a clean 403 instead of a
 * database error.
 */
export const chapterRepository = {
  /** The caller's own chapter (a chapter leader's, or the chapter their center belongs to). */
  async getMine(supabase: Client): Promise<Chapter | null> {
    const { data, error } = await supabase.from("chapters").select("*").limit(1).maybeSingle();
    if (error) throw error;
    return data;
  },

  /** Name and/or class structure. Class structure goes through set_class_structure() for its validation. */
  async updateChapter(supabase: Client, chapterId: string, values: ChapterUpdateValues): Promise<Chapter> {
    if (values.classStructure !== undefined) {
      const { error } = await supabase.rpc("set_class_structure", {
        p_structure: values.classStructure,
        p_math_weekday: values.classStructure === "separate_days" ? (values.mathWeekday ?? null) : null,
        p_english_weekday: values.classStructure === "separate_days" ? (values.englishWeekday ?? null) : null,
      });
      if (error) throw error;
    }
    if (values.name !== undefined) {
      const { error } = await supabase.from("chapters").update({ name: values.name }).eq("id", chapterId);
      if (error) throw error;
    }
    const chapter = await this.getMine(supabase);
    if (!chapter) throw new ApiError(404, "Chapter not found");
    return chapter;
  },

  /** Every center the caller oversees, with headline numbers (chapter leader: all; others: their own). */
  async listCenterStats(supabase: Client): Promise<CenterStats[]> {
    const { data, error } = await supabase.rpc("chapter_center_stats");
    if (error) throw error;
    return ((data ?? []) as CenterStats[]).map((row) => ({
      ...row,
      // bigint/numeric arrive as numbers or numeric strings depending on the driver
      active_students: Number(row.active_students),
      active_volunteers: Number(row.active_volunteers),
      center_leaders: Number(row.center_leaders),
      sessions_30d: Number(row.sessions_30d),
      debriefs_30d: Number(row.debriefs_30d),
      avg_effort_30d: row.avg_effort_30d === null ? null : Number(row.avg_effort_30d),
      attendance_marked_30d: Number(row.attendance_marked_30d),
      attendance_present_30d: Number(row.attendance_present_30d),
      pending_verifications: Number(row.pending_verifications),
    }));
  },

  async getCenterStats(supabase: Client, centerId: string): Promise<CenterStats | null> {
    const all = await this.listCenterStats(supabase);
    return all.find((c) => c.center_id === centerId) ?? null;
  },

  async createCenter(supabase: Client, values: CenterCreateValues): Promise<string> {
    const { data, error } = await supabase.rpc("create_center", {
      p_name: values.name,
      p_address: values.address,
      p_description: values.description,
      p_contact_phone: values.contactPhone,
      p_contact_email: values.contactEmail,
    });
    if (error) throw error;
    return data as string;
  },

  async updateCenter(supabase: Client, centerId: string, values: CenterUpdateValues): Promise<Center> {
    const patch = {
      ...(values.name !== undefined ? { name: values.name } : {}),
      ...(values.address !== undefined ? { address: values.address } : {}),
      ...(values.description !== undefined ? { description: values.description } : {}),
      ...(values.contactPhone !== undefined ? { contact_phone: values.contactPhone } : {}),
      ...(values.contactEmail !== undefined ? { contact_email: values.contactEmail } : {}),
      ...(values.isActive !== undefined ? { is_active: values.isActive } : {}),
    };
    const { data, error } = await supabase.from("centers").update(patch).eq("id", centerId).select().maybeSingle();
    if (error) throw error;
    // RLS hides a center the caller may not edit: zero rows is "not yours", reported as not found.
    if (!data) throw new ApiError(404, "Center not found");
    return data;
  },

  async listPeople(supabase: Client, centerId: string): Promise<CenterPerson[]> {
    const { data, error } = await supabase.rpc("center_people", { p_center: centerId });
    if (error) throw error;
    return (data ?? []) as CenterPerson[];
  },

  async assignLeader(supabase: Client, centerId: string, userId: string) {
    const { error } = await supabase.rpc("assign_center_leader", { p_user: userId, p_center: centerId });
    if (error) throw error;
  },

  async removeLeader(supabase: Client, centerId: string, userId: string) {
    const { error } = await supabase.rpc("remove_center_leader", { p_user: userId, p_center: centerId });
    if (error) throw error;
  },

  /** Selects the center every existing screen shows (null = the whole chapter). */
  async setActiveCenter(supabase: Client, centerId: string | null) {
    const { error } = await supabase.rpc("set_active_center", { p_center: centerId });
    if (error) throw error;
  },
};
