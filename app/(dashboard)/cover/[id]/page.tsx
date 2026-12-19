import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { coverRepository } from "@/lib/repositories/coverRepository";
import { CoverSession, type CoverEntryProps, type OtherSession } from "@/components/cover/CoverSession";
import { landingPathForRole } from "@/lib/navigation";
import { displayName } from "@/lib/utils";
import { describeClassStructure, subjectsTaughtOn } from "@/lib/utils/classStructure";

const idSchema = z.string().uuid();

/**
 * Cover a Student — step 2: learning information, subject choice, begin session, debrief.
 * Identity always comes from the signed-in session (never the URL); the session and progress APIs
 * and the database triggers decide what is allowed. An inactive student is bounced back to the
 * picker; an unknown/malformed id is a 404.
 */
export default async function CoverStudentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ session?: string }>;
}) {
  const user = await requireUser();
  const { id: rawId } = await params;
  const { session: rawSession } = await searchParams;

  const id = idSchema.safeParse(rawId);
  if (!id.success) notFound();
  const requestedSessionId = rawSession && idSchema.safeParse(rawSession).success ? rawSession : null;

  const supabase = await createClient();
  let ctx: Awaited<ReturnType<typeof coverRepository.studentContext>>;
  try {
    ctx = await coverRepository.studentContext(supabase, id.data, user.id, { requestedSessionId });
  } catch {
    notFound();
  }

  if (!ctx.student.is_active) redirect("/cover?notice=inactive");

  const { entry, otherActionable } = ctx.entry;
  const entryProps: CoverEntryProps =
    entry.kind === "continue" || entry.kind === "resubmit"
      ? { kind: entry.kind, sessionId: entry.session.session_id, sessionDate: entry.session.session_date }
      : entry.kind === "already_filed"
        ? { kind: "already_filed", sessionDate: entry.session.session_date, state: entry.session.state }
        : { kind: "new" };
  const otherSessions: OtherSession[] = otherActionable.map((s) => ({
    sessionId: s.session_id,
    sessionDate: s.session_date,
    state: s.state as OtherSession["state"],
  }));

  // Class structure (chapter-wide). With "same day" nothing changes: both subjects are preselected as always.
  const structure = { classStructure: user.org.classStructure, mathWeekday: user.org.mathWeekday, englishWeekday: user.org.englishWeekday };
  const scheduled = subjectsTaughtOn(structure, ctx.today);
  const separateDays = user.org.classStructure === "separate_days";
  const classStructureNote = !separateDays
    ? null
    : scheduled.length === 0
      ? `${describeClassStructure(structure)}. No subject is scheduled today, so choose what you are teaching.`
      : `${describeClassStructure(structure)}. ${scheduled[0] === "math" ? "Mathematics" : "English"} is selected for today; you can still add the other subject.`;

  return (
    <CoverSession
      student={{
        id: ctx.student.id,
        name: ctx.student.name,
        grade: ctx.student.grade,
        english_level: ctx.student.english_level,
        math_level: ctx.student.math_level,
        photo_url: ctx.student.photo_url,
      }}
      roadmap={ctx.roadmap}
      summary={ctx.summary}
      entry={entryProps}
      otherSessions={otherSessions}
      regularTutors={ctx.regularTutors.map((v) => displayName(v))}
      todayHref={landingPathForRole(user.role)}
      today={ctx.today}
      scheduledSubjects={separateDays ? scheduled : undefined}
      classStructureNote={classStructureNote}
    />
  );
}
