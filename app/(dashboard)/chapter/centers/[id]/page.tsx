import { notFound } from "next/navigation";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireChapterLeader } from "@/lib/auth";
import { chapterRepository } from "@/lib/repositories/chapterRepository";
import { attendanceRatePct } from "@/lib/utils/centerStats";
import { formatCalendarDate } from "@/lib/utils/formatDate";
import { StatStrip } from "@/components/dashboard/StatCard";
import { Badge } from "@/components/ui/badge";
import { CenterActions } from "@/components/chapter/CenterActions";
import { CenterLeadersPanel } from "@/components/chapter/CenterLeadersPanel";
import { OpenWorkspaceButton } from "@/components/chapter/OpenWorkspaceButton";
import { isUuid } from "@/lib/utils/uuid";

export default async function ChapterCenterPage({ params }: { params: Promise<{ id: string }> }) {
  await requireChapterLeader();
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const supabase = await createClient();
  const center = await chapterRepository.getCenterStats(supabase, id);
  if (!center) notFound(); // not in this chapter (or does not exist): the database never returns it
  const people = await chapterRepository.listPeople(supabase, id);
  const rate = attendanceRatePct(center.attendance_marked_30d, center.attendance_present_30d);
  const volunteers = people.filter((p) => p.role === "volunteer" && p.is_active);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <Link href="/chapter/centers" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-4 w-4" /> All centers
        </Link>
        <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-semibold">{center.name}</h2>
              {!center.is_active && <Badge variant="outline">Inactive</Badge>}
            </div>
            {center.address && <p className="text-sm text-muted-foreground">{center.address}</p>}
            {center.description && <p className="mt-1 max-w-prose text-sm">{center.description}</p>}
            {(center.contact_phone || center.contact_email) && (
              <p className="mt-1 text-sm text-muted-foreground">{[center.contact_phone, center.contact_email].filter(Boolean).join(" · ")}</p>
            )}
          </div>
          <OpenWorkspaceButton centerId={center.center_id} label="Open this center's workspace" />
        </div>
      </div>

      <StatStrip
        stats={[
          { label: "Students", value: center.active_students },
          { label: "Volunteers", value: center.active_volunteers },
          { label: "Leaders", value: center.center_leaders, tone: center.center_leaders === 0 ? "destructive" : "default" },
          { label: "Debriefs (30 days)", value: center.debriefs_30d },
          { label: "Awaiting verification", value: center.pending_verifications, tone: center.pending_verifications > 0 ? "warning" : "default" },
        ]}
      />
      <p className="-mt-4 text-sm text-muted-foreground">
        Attendance (30 days):{" "}
        <span className="font-medium text-foreground">{rate === null ? "not yet marked" : `${rate}% present`}</span>
        {center.avg_effort_30d !== null && <> · average effort <span className="font-medium text-foreground">{center.avg_effort_30d}/10</span></>}
        {center.last_session_date && <> · last class {formatCalendarDate(center.last_session_date, "MMM d")}</>}
      </p>

      <CenterLeadersPanel centerId={center.center_id} people={people} />

      <section aria-labelledby="volunteers-heading" className="flex flex-col gap-2">
        <h2 id="volunteers-heading" className="font-display text-lg font-semibold">
          Volunteers ({volunteers.length})
        </h2>
        {volunteers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No volunteers yet. Open this center&apos;s workspace and invite them from People &rsaquo; Volunteers; they join this center automatically.
          </p>
        ) : (
          <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {volunteers.map((p) => (
              <li key={p.id} className="truncate">{p.name}</li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="manage-heading" className="flex flex-col gap-2">
        <h2 id="manage-heading" className="font-display text-lg font-semibold">
          Manage center
        </h2>
        <CenterActions
          isActive={center.is_active}
          center={{
            id: center.center_id,
            name: center.name,
            address: center.address,
            description: center.description,
            contact_phone: center.contact_phone,
            contact_email: center.contact_email,
          }}
        />
      </section>
    </div>
  );
}
