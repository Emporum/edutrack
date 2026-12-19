import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { landingPathForRole, landingPathForUser } from "@/lib/navigation";

export default async function RootPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("volunteers").select("role").eq("id", user.id).single();
  const { data: leaderRow } = await supabase.from("chapter_leaders").select("user_id").eq("user_id", user.id).maybeSingle();
  redirect(leaderRow ? landingPathForUser(profile?.role, true) : landingPathForRole(profile?.role));
}
