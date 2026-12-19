import { CalendarClock } from "lucide-react";
import type { OrgContext } from "@/lib/types";
import { describeClassStructure, describeToday } from "@/lib/utils/classStructure";
import { teachingToday } from "@/lib/utils/teachingCalendar";

/**
 * A slim line telling leaders and volunteers how their chapter schedules subjects, shown only when
 * the chapter has chosen separate days (the default, "both subjects every class day", is how
 * EduTrack always worked, so for those chapters nothing new appears).
 */
export function ClassStructureBanner({ org }: { org: OrgContext }) {
  if (org.classStructure !== "separate_days") return null;
  const config = { classStructure: org.classStructure, mathWeekday: org.mathWeekday, englishWeekday: org.englishWeekday };
  return (
    <div
      role="note"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-secondary/50 px-4 py-2 text-xs text-muted-foreground md:px-6"
    >
      <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{describeClassStructure(config)}</span>
      <span aria-hidden="true">·</span>
      <span className="font-medium text-foreground">{describeToday(config, teachingToday())}</span>
    </div>
  );
}
