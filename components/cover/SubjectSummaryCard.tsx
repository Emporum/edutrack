import { RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { cn } from "@/lib/utils";
import { formatCalendarDate } from "@/lib/utils/formatDate";
import type { SubjectSummary } from "@/lib/utils/coverSummary";

const LABEL = { english: "English", math: "Math" } as const;

/**
 * One subject's learning information: where the student is in their roadmap, the suggested next
 * lesson, what was last taught and which topics need revision. Presentational (no hooks) so it is
 * rendered identically before the session starts (as a selectable card) and while teaching.
 * The school grade is NOT shown here — it is a separate fact about the student.
 */
export function SubjectSummaryCard({
  summary,
  compact = false,
  className,
}: {
  summary: SubjectSummary;
  compact?: boolean;
  className?: string;
}) {
  const { position } = summary;
  return (
    <div className={cn("flex flex-col gap-2 text-left", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-base font-semibold">{LABEL[summary.subject]}</span>
        {summary.hasRoadmap && summary.lessonNumber !== null && (
          <span className="text-xs text-muted-foreground">
            Lesson {summary.lessonNumber} of {summary.lessonCount}
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{summary.curriculumLabel}</p>

      {position ? (
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-primary">
            {position.source === "baseline" ? "Starting point" : "Suggested next lesson"}
          </p>
          <p className="mt-0.5 font-medium">{position.topic}</p>
          {!compact && <p className="mt-0.5 text-sm text-muted-foreground">{position.reason}</p>}
          {position.isRevision && (
            <Badge variant="warning" className="mt-1.5 gap-1">
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Revisit before moving on
            </Badge>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {summary.hasRoadmap ? "No suggestion available yet." : "No roadmap exists for this subject and grade yet — topics are logged as free text."}
        </p>
      )}

      {summary.lastTaught ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Last taught</span>
          <span className="font-medium">{summary.lastTaught.topic}</span>
          <StatusBadge status={summary.lastTaught.status} />
          <span className="text-xs text-muted-foreground">
            {formatCalendarDate(summary.lastTaught.sessionDate)}
            {summary.lastTaught.pending ? " · awaiting verification" : ""}
          </span>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing taught yet.</p>
      )}

      {summary.revisionTopics.length > 0 && (
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-warning">Needs revision</p>
          <ul className="mt-1 flex flex-col gap-1">
            {summary.revisionTopics.map((t) => (
              <li key={t.topic} className="flex flex-wrap items-center gap-2 text-sm">
                <span>{t.topic}</span>
                <StatusBadge status={t.status} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
