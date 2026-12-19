import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireChapterLeader } from "@/lib/auth";
import { chapterRepository } from "@/lib/repositories/chapterRepository";
import { EmptyState } from "@/components/shared/EmptyState";
import { Badge } from "@/components/ui/badge";
import { NewCenterButton } from "@/components/chapter/NewCenterButton";
import { OpenWorkspaceButton } from "@/components/chapter/OpenWorkspaceButton";

export default async function ChapterCentersPage() {
  await requireChapterLeader();
  const supabase = await createClient();
  const centers = await chapterRepository.listCenterStats(supabase);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {centers.length} center{centers.length === 1 ? "" : "s"} in your chapter
        </p>
        <NewCenterButton />
      </div>

      {centers.length === 0 ? (
        <EmptyState title="No centers yet." description="Create your first center to get started." />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {centers.map((c) => (
            <li key={c.center_id} className="flex flex-col gap-3 rounded-xl border border-border p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/chapter/centers/${c.center_id}`} className="font-display text-base font-semibold underline-offset-2 hover:underline">
                    {c.name}
                  </Link>
                  {c.address && <p className="truncate text-sm text-muted-foreground">{c.address}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                  {!c.is_active && <Badge variant="outline">Inactive</Badge>}
                  {c.is_active && c.center_leaders === 0 && <Badge variant="destructive">No leader</Badge>}
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                {c.active_students} students · {c.active_volunteers} volunteers · {c.center_leaders} leader{c.center_leaders === 1 ? "" : "s"}
              </p>
              <div className="flex gap-2">
                <OpenWorkspaceButton centerId={c.center_id} size="sm" />
                <Link href={`/chapter/centers/${c.center_id}`} className="inline-flex items-center rounded-full px-3 text-sm font-semibold text-muted-foreground hover:text-foreground">
                  Details
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
