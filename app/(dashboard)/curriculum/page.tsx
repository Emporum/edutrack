import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { roadmapRepository } from "@/lib/repositories/roadmapRepository";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { buildCurriculumView } from "@/lib/utils/curriculum";
import { cn } from "@/lib/utils";

const LABEL = { english: "English", math: "Math" } as const;

/**
 * Curriculum: the learning roadmap, read-only for everyone (subjects, the grade each roadmap is
 * written for, and its ordered lessons). Grades are curriculum metadata — nothing here touches a
 * student's school grade. Admins get a link to the editor at /admin/roadmap; the editor itself is
 * unchanged and still admin-only.
 */
export default async function CurriculumPage({ searchParams }: { searchParams: Promise<{ subject?: string; grade?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const supabase = await createClient();
  const entries = await roadmapRepository.listAll(supabase);
  const view = buildCurriculumView(entries, sp);
  const pill = (active: boolean) =>
    cn(
      "inline-flex min-h-[2.5rem] items-center rounded-full px-4 text-sm font-semibold transition-colors",
      active ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"
    );

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeader
        title="Curriculum"
        description="The ordered lessons EduTrack uses to suggest each student's next lesson."
        action={
          user.role === "admin" ? (
            <Button asChild variant="outline">
              <Link href="/admin/roadmap">Edit curriculum</Link>
            </Button>
          ) : undefined
        }
      />

      {view.subjects.length === 0 ? (
        <EmptyState
          title="No curriculum has been set up yet."
          description={user.role === "admin" ? "Add lessons in the curriculum editor." : "An admin will add the lessons."}
        />
      ) : (
        <>
          <nav aria-label="Subject" className="flex flex-wrap gap-2">
            {view.subjects.map((s) => (
              <Link key={s.subject} href={`/curriculum?subject=${s.subject}`} className={pill(s.subject === view.selectedSubject)} aria-current={s.subject === view.selectedSubject ? "page" : undefined}>
                {LABEL[s.subject]}
              </Link>
            ))}
          </nav>
          <nav aria-label="Roadmap grade" className="flex flex-wrap gap-2">
            {(view.subjects.find((s) => s.subject === view.selectedSubject)?.grades ?? []).map((g) => (
              <Link key={g} href={`/curriculum?subject=${view.selectedSubject}&grade=${g}`} className={pill(g === view.selectedGrade)} aria-current={g === view.selectedGrade ? "page" : undefined}>
                Grade {g}
              </Link>
            ))}
          </nav>

          <section aria-label={`${view.selectedSubject ? LABEL[view.selectedSubject] : ""} Grade ${view.selectedGrade} lessons`}>
            <p className="mb-3 text-sm text-muted-foreground">
              {view.topics.length} lesson{view.topics.length === 1 ? "" : "s"}, taught in this order.
            </p>
            <ol className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-card">
              {view.topics.map((t, i) => (
                <li key={t.id} className="flex gap-3 px-4 py-3">
                  <span className="w-7 shrink-0 text-right text-sm tabular-nums text-muted-foreground">{i + 1}</span>
                  <span className="min-w-0">
                    <span className="block font-medium">{t.topic}</span>
                    {t.description && <span className="block text-sm text-muted-foreground">{t.description}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}
