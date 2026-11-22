import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { coverRepository } from "@/lib/repositories/coverRepository";
import { peopleRepository } from "@/lib/repositories/peopleRepository";
import { PageHeader } from "@/components/shared/PageHeader";
import { CoverStudentPicker } from "@/components/cover/CoverStudentPicker";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { displayName, initials } from "@/lib/utils";

/**
 * People for volunteers: find any active student (profile, learning history, revision topics,
 * regular tutor) and see the volunteer team. Admins have the richer management workspace at
 * /admin/people, so they are sent there. Names only for volunteers — no contact details.
 */
export default async function PeoplePage() {
  const user = await requireUser();
  if (user.role === "admin") redirect("/admin/people");

  const supabase = await createClient();
  const [students, volunteers] = await Promise.all([
    coverRepository.pickerData(supabase, user.id),
    peopleRepository.volunteerDirectory(supabase),
  ]);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8">
      <PageHeader title="People" description="Students and volunteers." />

      <section aria-labelledby="students-heading" className="flex flex-col gap-3">
        <h2 id="students-heading" className="font-display text-sm font-semibold text-muted-foreground">
          Students
        </h2>
        <CoverStudentPicker students={students} hrefBase="/students" />
      </section>

      <section aria-labelledby="volunteers-heading" className="flex flex-col gap-3">
        <h2 id="volunteers-heading" className="font-display text-sm font-semibold text-muted-foreground">
          Volunteers
        </h2>
        <ul aria-label="Volunteers" className="grid gap-2 sm:grid-cols-2">
          {volunteers.map((v) => {
            const name = displayName({ name: v.name, preferred_name: v.preferredName });
            return (
              <li key={v.id}>
                <Link href={`/volunteers/${v.id}`} className="flex min-h-[3.5rem] items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2.5 hover:bg-secondary">
                  <Avatar className="h-9 w-9 border border-border">
                    <AvatarImage src={v.avatarUrl ?? undefined} alt="" />
                    <AvatarFallback className="text-xs">{initials(v.name)}</AvatarFallback>
                  </Avatar>
                  <span className="truncate text-sm font-medium">{name}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
