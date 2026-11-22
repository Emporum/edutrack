import Link from "next/link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatCalendarDate } from "@/lib/utils/formatDate";
import { STATE_LABEL } from "@/lib/utils/todaySummary";
import type { SessionOverview, SessionState } from "@/lib/types/database";

const TONE: Record<SessionState, string> = {
  in_progress: "border-primary/30 bg-primary/10 text-primary",
  awaiting_verification: "border-warning/30 bg-warning/15 text-warning",
  recorded: "border-success/30 bg-success/15 text-success",
  debrief_rejected: "border-destructive/30 bg-destructive/15 text-destructive",
  completed: "border-border bg-muted text-muted-foreground",
  cancelled: "border-border bg-muted text-muted-foreground line-through",
};

export function SessionStateBadge({ state }: { state: SessionState }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-medium", TONE[state])}>
      {STATE_LABEL[state]}
    </span>
  );
}

/**
 * A list of sessions. Presentational (no data access, no hooks). A row offers "Continue" /
 * "Resubmit" only for the signed-in volunteer's OWN unfinished sessions — `ownVolunteerId` decides,
 * never anything in the row — and the destination re-checks everything server-side.
 */
export function SessionRows({
  rows,
  today,
  ownVolunteerId,
  showVolunteer = false,
  emptyText,
  label,
}: {
  rows: readonly SessionOverview[];
  today: string;
  ownVolunteerId?: string;
  showVolunteer?: boolean;
  emptyText: string;
  label: string;
}) {
  if (rows.length === 0) return <p className="py-3 text-sm text-muted-foreground">{emptyText}</p>;
  return (
    <ul aria-label={label} className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-card">
      {rows.map((r) => {
        const mine = !!ownVolunteerId && r.volunteer_id === ownVolunteerId;
        const action =
          mine && r.state === "in_progress"
            ? { label: "Continue", href: `/cover/${r.student_id}?session=${r.session_id}` }
            : mine && r.state === "debrief_rejected"
              ? { label: "Resubmit", href: `/cover/${r.student_id}?session=${r.session_id}` }
              : null;
        return (
          <li key={r.session_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <div className="min-w-0 flex-1">
              <Link href={`/students/${r.student_id}`} className="block truncate font-medium hover:underline">
                {r.student_name}
              </Link>
              <p className="text-xs text-muted-foreground">
                {showVolunteer && <>{r.volunteer_name} · </>}
                {r.session_date === today ? "Today" : formatCalendarDate(r.session_date, "EEE, MMM d")}
              </p>
            </div>
            <SessionStateBadge state={r.state} />
            {action && (
              <Button asChild size="sm" variant="outline">
                <Link href={action.href}>{action.label}</Link>
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
