import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { coverRepository } from "@/lib/repositories/coverRepository";
import { PageHeader } from "@/components/shared/PageHeader";
import { CoverStudentPicker } from "@/components/cover/CoverStudentPicker";

/**
 * Cover a Student — step 1: pick a student. Any signed-in, active volunteer (or admin) may teach
 * any ACTIVE student; assignments only decide the ordering and the "Your student" badge. The
 * list is loaded under the user's own session (RLS), inactive students are never fetched.
 */
export default async function CoverPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const user = await requireUser();
  const { notice } = await searchParams;
  const supabase = await createClient();
  const students = await coverRepository.pickerData(supabase, user.id);

  return (
    <div className="mx-auto flex max-w-2xl flex-col">
      <PageHeader title="Cover a Student" description="Pick a student to see where they are, then start a session." />
      {notice === "inactive" && (
        <p role="status" className="mb-4 rounded-2xl border border-warning/30 bg-warning/5 px-4 py-3 text-sm">
          That student is not active, so they can&apos;t be covered. Pick another student.
        </p>
      )}
      <CoverStudentPicker students={students} />
    </div>
  );
}
