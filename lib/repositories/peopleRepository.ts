import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;

export type VolunteerListing = { id: string; name: string; preferredName: string | null; avatarUrl: string | null };

export const peopleRepository = {
  /**
   * The volunteer directory shown to NON-admins. Deliberately selects only name, preferred name
   * and avatar — never email, phone, date of birth or role details — because the volunteers table
   * is readable by every signed-in user under RLS and a directory should not make contact
   * details easier to harvest. Active volunteers only.
   */
  async volunteerDirectory(supabase: Client): Promise<VolunteerListing[]> {
    const { data, error } = await supabase
      .from("volunteers")
      .select("id, name, preferred_name, avatar_url")
      .eq("is_active", true)
      .order("name");
    if (error) throw error;
    return (data ?? []).map((v) => ({ id: v.id, name: v.name, preferredName: v.preferred_name ?? null, avatarUrl: v.avatar_url ?? null }));
  },
};
