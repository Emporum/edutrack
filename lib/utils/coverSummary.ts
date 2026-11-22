import { compareNewestFirst, resolveRoadmapPosition, type RoadmapPosition } from "@/lib/utils/roadmapEngine";
import type { LearningRoadmapEntry, Progress, Subject, UnderstandingStatus } from "@/lib/types/database";

/**
 * What a volunteer needs to know about a student before teaching them, derived from the SAME
 * roadmap engine that decides the suggested next lesson (no second rule set). Pure.
 *
 * The student's SCHOOL GRADE is reported separately from their curriculum position: a Grade 4
 * student can be anywhere in their learning roadmap, and nothing here ever changes the grade.
 * "Revision topics" are topics whose most recent status is not_understood/needs_help — they drop
 * off as soon as a later session records the topic as understood.
 */

export type HistoryRow = Pick<
  Progress,
  | "id" | "session_date" | "created_at" | "verification_status"
  | "english_topic" | "english_status" | "english_roadmap_id"
  | "math_topic" | "math_status" | "math_roadmap_id"
> & { volunteers?: { name: string; preferred_name: string | null } | null };

export type SubjectSummary = {
  subject: Subject;
  /** False when no roadmap exists for this subject and grade yet (the form falls back to free text). */
  hasRoadmap: boolean;
  /** e.g. "Grade 4 English roadmap" — the grade here is the ROADMAP's grade metadata. */
  curriculumLabel: string;
  lessonCount: number;
  position: RoadmapPosition | null;
  /** 1-based place of the suggested lesson within the roadmap ("Lesson 12 of 30"), null if unknown. */
  lessonNumber: number | null;
  lastTaught: { topic: string; status: UnderstandingStatus | null; sessionDate: string; pending: boolean } | null;
  revisionTopics: { topic: string; status: UnderstandingStatus; sessionDate: string }[];
};

export type RecentSession = {
  id: string;
  sessionDate: string;
  pending: boolean;
  volunteerName: string | null;
  subjects: { subject: Subject; topic: string; status: UnderstandingStatus | null }[];
};

export type CoverSummary = {
  schoolGrade: number;
  subjects: Record<Subject, SubjectSummary>;
  recentSessions: RecentSession[];
};

const SUBJECT_LABEL: Record<Subject, string> = { english: "English", math: "Math" };
const RED: UnderstandingStatus[] = ["not_understood", "needs_help"];

function field(row: HistoryRow, subject: Subject) {
  return subject === "english"
    ? { topic: row.english_topic, status: row.english_status }
    : { topic: row.math_topic, status: row.math_status };
}

function summarizeSubject(
  subject: Subject,
  schoolGrade: number,
  roadmap: LearningRoadmapEntry[],
  history: HistoryRow[],
  baseline: LearningRoadmapEntry | null
): SubjectSummary {
  const subjectRoadmap = roadmap
    .filter((r) => r.subject === subject && r.grade === schoolGrade)
    .sort((a, b) => a.order_index - b.order_index);

  // Newest first, exactly as the engine orders it.
  const rows = history.filter((h) => field(h, subject).topic).sort(compareNewestFirst);

  // The engine filters by subject only and trusts the caller to pass the student's grade's roadmap, so
  // enforce that here rather than depend on every caller remembering to (a Grade 7 student must never be
  // placed in a Grade 4 roadmap).
  const gradeRoadmap = roadmap.filter((r) => r.grade === schoolGrade);
  const position = resolveRoadmapPosition(subject, schoolGrade, gradeRoadmap, history as Progress[], baseline);
  const lessonIndex = position
    ? subjectRoadmap.findIndex((r) => (position.roadmapEntryId ? r.id === position.roadmapEntryId : r.topic.toLowerCase() === position.topic.toLowerCase()))
    : -1;

  const newest = rows[0];
  const lastTaught = newest
    ? {
        topic: field(newest, subject).topic as string,
        status: field(newest, subject).status,
        sessionDate: newest.session_date,
        pending: newest.verification_status === "pending",
      }
    : null;

  // latest status per topic -> red ones are "needs revision"
  const seen = new Set<string>();
  const revisionTopics: SubjectSummary["revisionTopics"] = [];
  for (const row of rows) {
    const { topic, status } = field(row, subject);
    const key = (topic as string).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (status && RED.includes(status)) revisionTopics.push({ topic: topic as string, status, sessionDate: row.session_date });
  }

  return {
    subject,
    hasRoadmap: subjectRoadmap.length > 0,
    curriculumLabel: `Grade ${schoolGrade} ${SUBJECT_LABEL[subject]} roadmap`,
    lessonCount: subjectRoadmap.length,
    position,
    lessonNumber: lessonIndex >= 0 ? lessonIndex + 1 : null,
    lastTaught,
    revisionTopics: revisionTopics.slice(0, 5),
  };
}

/**
 * @param history  rows that COUNT toward continuity (everything except rejected debriefs — a pending
 *                 debrief counts provisionally, the same rule the progress API uses).
 */
export function buildCoverSummary(input: {
  schoolGrade: number;
  roadmap: LearningRoadmapEntry[];
  history: HistoryRow[];
  baselines: Partial<Record<Subject, LearningRoadmapEntry | null>>;
  recentLimit?: number;
}): CoverSummary {
  const history = input.history.filter((h) => h.verification_status !== "rejected");
  const recentSessions = [...history]
    .sort(compareNewestFirst)
    .slice(0, input.recentLimit ?? 5)
    .map((row): RecentSession => ({
      id: row.id,
      sessionDate: row.session_date,
      pending: row.verification_status === "pending",
      volunteerName: row.volunteers?.preferred_name || row.volunteers?.name || null,
      subjects: (["english", "math"] as Subject[]).flatMap((s) => {
        const f = field(row, s);
        return f.topic ? [{ subject: s, topic: f.topic, status: f.status }] : [];
      }),
    }));

  return {
    schoolGrade: input.schoolGrade,
    subjects: {
      english: summarizeSubject("english", input.schoolGrade, input.roadmap, history, input.baselines.english ?? null),
      math: summarizeSubject("math", input.schoolGrade, input.roadmap, history, input.baselines.math ?? null),
    },
    recentSessions,
  };
}
