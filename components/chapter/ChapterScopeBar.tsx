import { CenterSwitcher, type SwitcherCenter } from "@/components/chapter/CenterSwitcher";

/**
 * Shown to the chapter leader only, under the top bar on every screen: which center the screens show.
 * "All centers" = the whole chapter. Picking a center narrows every existing list and report to it.
 */
export function ChapterScopeBar({
  centers,
  activeCenterId,
  activeCenterName,
}: {
  centers: SwitcherCenter[];
  activeCenterId: string | null;
  activeCenterName: string | null;
}) {
  return (
    <div role="region" aria-label="Center you are viewing" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-accent/5 px-4 py-2 md:px-6">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Viewing</span>
      <CenterSwitcher centers={centers} activeCenterId={activeCenterId} />
      <span className="text-xs text-muted-foreground">
        {activeCenterId
          ? `Lists, reports and new records are for ${activeCenterName ?? "this center"} only.`
          : "Lists and reports cover the whole chapter. Select a center to add students, volunteers or circles."}
      </span>
    </div>
  );
}
