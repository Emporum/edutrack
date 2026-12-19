"use client";

import { useReducer, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, ChevronDown, Loader2, ShieldCheck } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LevelBadge } from "@/components/shared/LevelBadge";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { ProgressForm } from "@/components/progress/ProgressForm";
import { SubjectSummaryCard } from "@/components/cover/SubjectSummaryCard";
import { CancelSessionButton } from "@/components/cover/CancelSessionButton";
import { canStart, coverReducer, initialCoverState } from "@/lib/cover/coverSessionState";
import { startSession } from "@/lib/cover/coverClient";
import { formatCalendarDate } from "@/lib/utils/formatDate";
import { cn, initials } from "@/lib/utils";
import type { SubmitProgressResult } from "@/hooks/useProgress";
import type { CoverSummary } from "@/lib/utils/coverSummary";
import type { LearningRoadmapEntry, Student, Subject } from "@/lib/types/database";

export type CoverEntryProps =
  | { kind: "new" }
  | { kind: "continue"; sessionId: string; sessionDate: string }
  | { kind: "resubmit"; sessionId: string; sessionDate: string }
  | { kind: "already_filed"; sessionDate: string; state: string };

export type OtherSession = { sessionId: string; sessionDate: string; state: "in_progress" | "debrief_rejected" };

const SUBJECTS: Subject[] = ["english", "math"];
const LABEL: Record<Subject, string> = { english: "English", math: "Math" };

/**
 * The volunteer's workspace for one student: learning information → choose subjects → start the
 * session → log the debrief → what's next. It reuses the existing session API (start), the existing
 * ProgressForm and progress API (debrief), and never decides identity or permissions itself.
 */
export function CoverSession({
  student,
  roadmap,
  summary,
  entry,
  otherSessions,
  regularTutors,
  todayHref,
  today,
  scheduledSubjects,
  classStructureNote,
}: {
  student: Pick<Student, "id" | "name" | "grade" | "english_level" | "math_level" | "photo_url">;
  roadmap: LearningRoadmapEntry[];
  summary: CoverSummary;
  entry: CoverEntryProps;
  otherSessions: OtherSession[];
  regularTutors: string[];
  todayHref: string;
  today: string;
  /** Subjects the chapter schedules today (class structure). Sets the default selection only. */
  scheduledSubjects?: Subject[];
  /** One plain line about the chapter's class structure, shown only when classes are on separate days. */
  classStructureNote?: string | null;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(
    coverReducer,
    initialCoverState({
      openSessionId: entry.kind === "continue" ? entry.sessionId : null,
      resubmitSessionId: entry.kind === "resubmit" ? entry.sessionId : null,
      scheduledSubjects,
    })
  );
  const [saved, setSaved] = useState<SubmitProgressResult | null>(null);
  // A second tap in the same tick must not fire a second request (the reducer only sees it after a re-render).
  const startInFlight = useRef(false);
  const alreadyFiled = entry.kind === "already_filed";

  async function onStart() {
    if (startInFlight.current || !canStart(state)) return;
    startInFlight.current = true;
    dispatch({ type: "start" });
    const result = await startSession(student.id);
    startInFlight.current = false;
    if (result.ok) {
      dispatch({ type: "start_ok", session: result.session, alreadyOpen: result.alreadyOpen });
    } else {
      dispatch({ type: "start_failed", message: result.message });
    }
  }

  function onSaved(result: SubmitProgressResult) {
    dispatch({ type: "submit" });
    dispatch({ type: "submit_ok" });
    setSaved(result);
  }

  const header = (
    <div className="flex items-center gap-4">
      <Avatar className="h-14 w-14 border border-border">
        <AvatarImage src={student.photo_url ?? undefined} alt="" />
        <AvatarFallback>{initials(student.name)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <h1 className="truncate font-display text-xl font-semibold">{student.name}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          {/* The SCHOOL grade — separate from the curriculum position shown below, and never changed here. */}
          <Badge variant="outline">School grade {student.grade}</Badge>
          <LevelBadge level={student.english_level} subject="English" />
          <LevelBadge level={student.math_level} subject="Math" />
        </div>
        {regularTutors.length > 0 && (
          <p className="mt-1 text-xs text-muted-foreground">Regular tutor{regularTutors.length === 1 ? "" : "s"}: {regularTutors.join(", ")}</p>
        )}
      </div>
    </div>
  );

  // ---------------------------------------------------------------- done
  if (state.phase === "done" && saved) {
    const pending = saved.awaitingVerification && saved.verifyingCircle;
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        {header}
        <div
          role="status"
          className={cn(
            "flex flex-col items-center gap-3 rounded-2xl border px-4 py-10 text-center",
            pending ? "border-warning/30 bg-warning/5" : "border-success/30 bg-success/5"
          )}
        >
          {pending ? <ShieldCheck className="h-12 w-12 text-warning" aria-hidden="true" /> : <CheckCircle2 className="h-12 w-12 text-success" aria-hidden="true" />}
          <p className="font-display text-lg font-semibold">{pending ? "Sent for verification" : "Session saved"}</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            {pending
              ? `${student.name}'s debrief is with ${saved.verifyingCircle?.leadName ?? `the lead of ${saved.verifyingCircle?.name}`}. It counts toward the next lesson now and can still be corrected or rejected by the lead.`
              : `${student.name}'s timeline is updated. The next volunteer will see this immediately.`}
          </p>
          {(saved.mathSuggestion || saved.englishSuggestion) && (
            <div className="mt-1 flex w-full max-w-md flex-col gap-2 text-left">
              {saved.englishSuggestion && (
                <div className="rounded-xl bg-card px-4 py-3 text-sm shadow-soft">
                  <p className="text-xs font-medium uppercase tracking-wide text-primary">English: suggested next lesson</p>
                  <p className="mt-1">{saved.englishSuggestion}</p>
                </div>
              )}
              {saved.mathSuggestion && (
                <div className="rounded-xl bg-card px-4 py-3 text-sm shadow-soft">
                  <p className="text-xs font-medium uppercase tracking-wide text-primary">Math: suggested next lesson</p>
                  <p className="mt-1">{saved.mathSuggestion}</p>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild className="sm:flex-1">
            <Link href={todayHref}>Back to Today</Link>
          </Button>
          <Button asChild variant="outline" className="sm:flex-1">
            <Link href="/cover">Cover another student</Link>
          </Button>
          <Button asChild variant="ghost" className="sm:flex-1">
            <Link href={`/students/${student.id}`}>View {student.name.split(" ")[0]}</Link>
          </Button>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------- banners
  const banners: React.ReactNode[] = [];
  if (entry.kind === "continue") {
    banners.push(
      <Banner key="continue" tone="info" title="You have a session in progress">
        Started {entry.sessionDate === today ? "today" : formatCalendarDate(entry.sessionDate)}. Log the debrief when you are done.
      </Banner>
    );
  }
  if (entry.kind === "resubmit") {
    banners.push(
      <Banner key="resubmit" tone="warning" title="Your debrief for this session was rejected">
        Session of {formatCalendarDate(entry.sessionDate)}. Submit a corrected debrief below; the rejected one is kept for the record.
      </Banner>
    );
  }
  if (entry.kind === "already_filed") {
    banners.push(
      <Banner key="filed" tone="info" title="You have already filed a debrief for this student today">
        {entry.state === "awaiting_verification" ? "It is awaiting verification." : "It is recorded."} Only one debrief per student per day is allowed. You can still review their progress below.
      </Banner>
    );
  }
  for (const o of otherSessions) {
    banners.push(
      <Banner
        key={o.sessionId}
        tone="warning"
        title={o.state === "in_progress" ? `Unfinished session from ${formatCalendarDate(o.sessionDate)}` : `Rejected debrief from ${formatCalendarDate(o.sessionDate)}`}
      >
        <span className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href={`/cover/${student.id}?session=${o.sessionId}`}>{o.state === "in_progress" ? "Finish it" : "Resubmit it"}</Link>
          </Button>
          {o.state === "in_progress" && <CancelSessionButton sessionId={o.sessionId} label="Cancel it" />}
        </span>
      </Banner>
    );
  }

  const selected = state.subjects;
  const started = state.phase === "in_progress" || state.phase === "submitting";

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
        <Link href="/cover">← All students</Link>
      </Button>
      {header}
      {banners}

      {/* ---------------- subjects: learning info doubles as the subject selector before the session starts */}
      {!started && (
        <section aria-labelledby="subjects-heading" className="flex flex-col gap-3">
          <div>
            <h2 id="subjects-heading" className="font-display text-sm font-semibold">
              What will you teach?
            </h2>
            <p className="text-sm text-muted-foreground">Choose one or both subjects. You can see where {student.name.split(" ")[0]} is in each.</p>
            {classStructureNote && <p className="mt-1 text-xs text-muted-foreground">{classStructureNote}</p>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2" role="group" aria-labelledby="subjects-heading">
            {SUBJECTS.map((subject) => {
              const on = selected.includes(subject);
              return (
                <button
                  key={subject}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={`Teach ${LABEL[subject]}`}
                  disabled={alreadyFiled || state.phase === "starting"}
                  onClick={() => dispatch({ type: "toggle_subject", subject })}
                  className={cn(
                    "rounded-2xl border bg-card p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                    on ? "border-primary ring-1 ring-primary" : "border-border hover:bg-secondary"
                  )}
                >
                  <span className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span>{on ? "Teaching today" : "Not teaching"}</span>
                    <span aria-hidden="true" className={cn("flex h-5 w-5 items-center justify-center rounded-full border", on ? "border-primary bg-primary text-primary-foreground" : "border-border")}>
                      {on ? "✓" : ""}
                    </span>
                  </span>
                  <SubjectSummaryCard summary={summary.subjects[subject]} />
                </button>
              );
            })}
          </div>

          {state.error && (
            <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {state.error}
            </p>
          )}

          <Button type="button" size="lg" className="w-full sm:w-auto sm:self-start" onClick={onStart} disabled={!canStart(state) || alreadyFiled}>
            {state.phase === "starting" && <Loader2 className="animate-spin" />}
            {state.phase === "starting" ? "Starting…" : "Start session"}
          </Button>
        </section>
      )}

      {/* ---------------- while teaching: compact reminder + the debrief form */}
      {started && state.sessionId && (
        <>
          <section aria-label="Student progress reminder" className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2">
            {selected.map((subject) => (
              <SubjectSummaryCard key={subject} summary={summary.subjects[subject]} compact />
            ))}
          </section>

          {state.continued && entry.kind !== "continue" && (
            <Banner tone="info" title="This session was already open">
              We reopened it instead of starting a second one.
            </Banner>
          )}

          <ProgressForm
            student={student as Student}
            roadmap={roadmap}
            sessionId={state.sessionId}
            subjects={selected}
            draftKey={`${student.id}:${state.sessionId}`}
            onSaved={onSaved}
            onCancel={() => router.push(todayHref)}
          />

          {entry.kind !== "resubmit" && !state.resubmitting && (
            <div className="flex justify-start">
              <CancelSessionButton sessionId={state.sessionId} label="Cancel this session" />
            </div>
          )}
        </>
      )}

      {/* ---------------- recent history */}
      {summary.recentSessions.length > 0 && (
        <details className="group rounded-2xl border border-border bg-card">
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-semibold">
            Recent sessions
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <ul className="flex flex-col divide-y divide-border border-t border-border">
            {summary.recentSessions.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {formatCalendarDate(r.sessionDate, "EEE, MMM d")}
                  {r.volunteerName && <span>· {r.volunteerName}</span>}
                  {r.pending && <Badge variant="outline">Awaiting verification</Badge>}
                </span>
                {r.subjects.map((s) => (
                  <span key={s.subject} className="flex flex-wrap items-center gap-2">
                    <span className="w-14 text-xs text-muted-foreground">{LABEL[s.subject]}</span>
                    <span>{s.topic}</span>
                    <StatusBadge status={s.status} />
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Banner({ tone, title, children }: { tone: "info" | "warning"; title: string; children: React.ReactNode }) {
  return (
    <div
      role="status"
      className={cn("rounded-2xl border px-4 py-3 text-sm", tone === "warning" ? "border-warning/30 bg-warning/5" : "border-primary/20 bg-primary/5")}
    >
      <p className="font-medium">{title}</p>
      <div className="mt-1 text-muted-foreground">{children}</div>
    </div>
  );
}
