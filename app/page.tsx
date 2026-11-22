import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { landingPathForRole } from "@/lib/navigation";

export default async function RootPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("volunteers").select("role").eq("id", user.id).single();
  redirect(landingPathForRole(profile?.role));
}
