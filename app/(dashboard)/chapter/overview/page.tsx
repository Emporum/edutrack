import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireChapterLeader } from "@/lib/auth";
import { chapterRepository } from "@/lib/repositories/chapterRepository";
import { attendanceRatePct, chapterTotals } from "@/lib/utils/centerStats";
import { describeClassStructure } from "@/lib/utils/classStructure";
import { formatCalendarDate } from "@/lib/utils/formatDate";
import { StatStrip } from "@/components/dashboard/StatCard";
import { EmptyState } from "@/components/shared/EmptyState";
import { Badge } from "@/components/ui/badge";
import { NewCenterButton } from "@/components/chapter/NewCenterButton";
import { OpenWorkspaceButton } from "@/components/chapter/OpenWorkspaceButton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default async function ChapterOverviewPage() {
  const user = await requireChapterLeader();
  const supabase = await createClient();
  const centers = await chapterRepository.listCenterStats(supabase);
  const totals = chapterTotals(centers);

  if (centers.length === 0) {
    return (
      <EmptyState
        title="Your chapter has no centers yet."
        description="Create the first center. It is set up automatically; then add its leaders and they can start adding students and volunteers."
        action={<NewCenterButton label="Create the first center" />}
      />
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <StatStrip
        stats={[
          { label: "Centers", value: totals.centers },
          { label: "Students", value: totals.students },
          { label: "Volunteers", value: totals.volunteers },
          { label: "Center leaders", value: totals.centerLeaders },
          { label: "Debriefs (30 days)", value: totals.debriefs30d },
          { label: "Awaiting verification", value: totals.pendingVerifications, tone: totals.pendingVerifications > 0 ? "warning" : "default" },
        ]}
      />

      <p className="-mt-4 text-sm text-muted-foreground">
        Last 30 teaching days: attendance{" "}
        <span className="font-medium text-foreground">{totals.attendanceRatePct === null ? "not yet marked" : `${totals.attendanceRatePct}% present`}</span>
        {totals.avgEffort !== null && (
          <>
            {" "}· average effort <span className="font-medium text-foreground">{totals.avgEffort}/10</span>
          </>
        )}
        {" "}· Classes: {describeClassStructure({ classStructure: user.org.classStructure, mathWeekday: user.org.mathWeekday, englishWeekday: user.org.englishWeekday })}{" "}
        (<Link href="/chapter/settings" className="underline underline-offset-2">change</Link>)
      </p>

      <section aria-labelledby="centers-heading" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="centers-heading" className="font-display text-lg font-semibold">
            Center performance
          </h2>
          <NewCenterButton />
        </div>
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Center</TableHead>
                <TableHead className="text-right">Students</TableHead>
                <TableHead className="text-right">Volunteers</TableHead>
                <TableHead className="text-right">Leaders</TableHead>
                <TableHead className="text-right">Attendance</TableHead>
                <TableHead className="text-right">Debriefs</TableHead>
                <TableHead className="text-right">Avg effort</TableHead>
                <TableHead>Last class</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {centers.map((c) => {
                const rate = attendanceRatePct(c.attendance_marked_30d, c.attendance_present_30d);
                const needsLeader = c.is_active && c.center_leaders === 0;
                return (
                  <TableRow key={c.center_id}>
                    <TableCell>
                      <Link href={`/chapter/centers/${c.center_id}`} className="font-medium underline-offset-2 hover:underline">
                        {c.name}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap gap-1.5">
                        {!c.is_active && <Badge variant="outline">Inactive</Badge>}
                        {needsLeader && <Badge variant="destructive">No leader</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{c.active_students}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.active_volunteers}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.center_leaders}</TableCell>
                    <TableCell className="text-right tabular-nums">{rate === null ? "—" : `${rate}%`}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.debriefs_30d}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.avg_effort_30d === null ? "—" : c.avg_effort_30d}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {c.last_session_date ? formatCalendarDate(c.last_session_date, "MMM d") : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <OpenWorkspaceButton centerId={c.center_id} variant="ghost" size="sm" label="Open" />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </section>

      <section aria-labelledby="reports-heading" className="flex flex-col gap-2">
        <h2 id="reports-heading" className="font-display text-lg font-semibold">
          Reports
        </h2>
        <p className="text-sm text-muted-foreground">
          These are EduTrack&apos;s existing reports. With &ldquo;All centers&rdquo; selected in the top bar they cover the whole chapter; pick a
          center there to see the same report for just that center.
        </p>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <li><Link className="underline underline-offset-2" href="/admin/reports-coverage/coverage">Coverage</Link></li>
          <li><Link className="underline underline-offset-2" href="/admin/reports-coverage/analytics">Analytics</Link></li>
          <li><Link className="underline underline-offset-2" href="/admin/reports-coverage/effort">Effort leaderboard</Link></li>
          <li><Link className="underline underline-offset-2" href="/admin/reports-coverage/exports">Exports</Link></li>
          <li><Link className="underline underline-offset-2" href="/admin/people/attendance">Attendance</Link></li>
        </ul>
      </section>
    </div>
  );
}
