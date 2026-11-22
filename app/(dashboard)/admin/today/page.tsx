import Link from "next/link";
import { ClipboardCheck, ShieldCheck, UserPlus } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayRepository } from "@/lib/repositories/todayRepository";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatStrip } from "@/components/dashboard/StatCard";
import { SessionRows } from "@/components/today/SessionRows";
import { Button } from "@/components/ui/button";
import { formatCalendarDate } from "@/lib/utils/formatDate";

/** Admin Today: what is happening in the teaching programme right now. Admin-only. */
export default async function AdminTodayPage() {
  const user = await requireAdmin();
  const supabase = await createClient();
  const t = await todayRepository.forAdmin(supabase, user.id);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Today"
        description={formatCalendarDate(t.today, "EEEE, MMMM d")}
        action={
          <Button asChild size="lg">
            <Link href="/cover">
              <UserPlus />
              Cover a Student
            </Link>
          </Button>
        }
      />

      <StatStrip
        stats={[
          { label: "Sessions today", value: t.todays.length },
          { label: "In progress", value: t.inProgress.length, tone: t.inProgress.length ? "warning" : undefined },
          { label: "Awaiting verification", value: t.awaitingVerification.length, tone: t.awaitingVerification.length ? "warning" : undefined },
          { label: "Volunteers present", value: t.attendanceCounts.presentOrLate, tone: "success" },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-6">
          <section aria-labelledby="in-progress-heading">
            <h2 id="in-progress-heading" className="mb-2 font-display text-sm font-semibold">
              Sessions in progress
            </h2>
            <SessionRows rows={t.inProgress} today={t.today} ownVolunteerId={user.id} showVolunteer label="Sessions in progress" emptyText="Nothing is in progress." />
          </section>

          <section aria-labelledby="todays-heading">
            <h2 id="todays-heading" className="mb-2 font-display text-sm font-semibold">
              Today&apos;s sessions
            </h2>
            <SessionRows rows={t.todays} today={t.today} ownVolunteerId={user.id} showVolunteer label="Today's sessions" emptyText="No sessions have been started today." />
          </section>

          {t.rejected.length > 0 && (
            <section aria-labelledby="rejected-heading">
              <h2 id="rejected-heading" className="mb-2 font-display text-sm font-semibold">
                Rejected debriefs awaiting resubmission
              </h2>
              <SessionRows rows={t.rejected} today={t.today} ownVolunteerId={user.id} showVolunteer label="Rejected debriefs" emptyText="" />
            </section>
          )}
        </div>

        <aside className="flex flex-col gap-3" aria-label="Quick actions">
          <Link href="/admin/verification" className="flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 hover:bg-secondary">
            <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            <span className="flex-1">
              <span className="block text-sm font-medium">Debrief verification</span>
              <span className="block text-xs text-muted-foreground">
                {t.myPendingDebriefs === 0 ? "Nothing waiting for you" : `${t.myPendingDebriefs} waiting in your circles`}
              </span>
            </span>
          </Link>
          <Link href="/admin/people/attendance" className="flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 hover:bg-secondary">
            <ClipboardCheck className="h-5 w-5 text-primary" aria-hidden="true" />
            <span className="flex-1">
              <span className="block text-sm font-medium">Attendance</span>
              <span className="block text-xs text-muted-foreground">
                {t.attendanceCounts.total === 0
                  ? "Not marked yet today"
                  : `${t.attendanceCounts.present} present · ${t.attendanceCounts.late} late · ${t.attendanceCounts.absent} absent · ${t.attendanceCounts.excused} excused`}
              </span>
            </span>
          </Link>
          <Link href="/admin/reports-coverage/alerts" className="flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 hover:bg-secondary">
            <span className="flex-1">
              <span className="block text-sm font-medium">Students needing revision</span>
              <span className="block text-xs text-muted-foreground">{t.studentsNeedingRevision} flagged</span>
            </span>
          </Link>
        </aside>
      </div>
    </div>
  );
}
