import Link from "next/link";
import { CalendarDays, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SessionRows } from "@/components/today/SessionRows";
import { formatCalendarDate } from "@/lib/utils/formatDate";
import type { AttendanceStatus, SessionOverview } from "@/lib/types/database";

const ATTENDANCE_TEXT: Record<AttendanceStatus, string> = {
  present: "You are marked present today",
  late: "You are marked late today",
  absent: "You are marked absent today",
  excused: "You are marked excused today",
};

/**
 * The top of the volunteer's Today screen: the way into teaching, what needs finishing, and today's
 * sessions. Sits above the existing dashboard content (stats, your students, attendance, activity).
 */
export function VolunteerToday({
  today,
  attendanceToday,
  todays,
  needsAction,
  volunteerId,
}: {
  today: string;
  attendanceToday: AttendanceStatus | null;
  todays: SessionOverview[];
  needsAction: SessionOverview[];
  volunteerId: string;
}) {
  const others = needsAction.filter((n) => !todays.some((t) => t.session_id === n.session_id));
  return (
    <section aria-labelledby="today-heading" className="flex flex-col gap-4">
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 id="today-heading" className="font-display text-xl font-semibold">
            Today
          </h1>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
            {formatCalendarDate(today, "EEEE, MMMM d")}
            <span aria-hidden="true">·</span>
            {attendanceToday ? ATTENDANCE_TEXT[attendanceToday] : "Attendance not marked yet — it is recorded when you start a session"}
          </p>
        </div>
        <Button asChild size="lg" className="w-full sm:w-auto">
          <Link href="/cover">
            <UserPlus />
            Cover a Student
          </Link>
        </Button>
      </div>

      {others.length > 0 && (
        <div>
          <h2 className="mb-2 font-display text-sm font-semibold">Needs your attention</h2>
          <SessionRows rows={others} today={today} ownVolunteerId={volunteerId} label="Sessions needing action" emptyText="" />
        </div>
      )}

      <div>
        <h2 className="mb-2 font-display text-sm font-semibold">Your sessions today</h2>
        <SessionRows
          rows={todays.filter((t) => t.volunteer_id === volunteerId)}
          today={today}
          ownVolunteerId={volunteerId}
          label="Your sessions today"
          emptyText="No sessions yet today. Use “Cover a Student” to begin."
        />
      </div>
    </section>
  );
}
