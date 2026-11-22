import type { createClient } from "@/lib/supabase/server";
import { sessionRepository } from "@/lib/repositories/sessionRepository";
import { studentRepository } from "@/lib/repositories/studentRepository";
import { roadmapRepository } from "@/lib/repositories/roadmapRepository";
import { progressRepository } from "@/lib/repositories/progressRepository";
import { studentRoadmapPositionRepository } from "@/lib/repositories/studentRoadmapPositionRepository";
import { addCalendarDays, teachingToday } from "@/lib/utils/teachingCalendar";
import { buildCoverSummary, type HistoryRow } from "@/lib/utils/coverSummary";
import { decideCoverEntry } from "@/lib/cover/coverEntry";
import type { ProficiencyLevel, Student } from "@/lib/types/database";

type Client = Awaited<ReturnType<typeof createClient>>;

export type PickerStudent = {
  id: string;
  name: string;
  grade: number;
  englishLevel: ProficiencyLevel | null;
  mathLevel: ProficiencyLevel | null;
  photoUrl: string | null;
  /** This volunteer is the student's regular tutor (an assignment) — informational only, never a permission. */
  isMine: boolean;
  lastSessionDate: string | null;
  needsRevision: boolean;
  /** This volunteer already has an open session for the student. */
  hasOpenSession: boolean;
};

/**
 * Data access for Cover a Student. Reads only: starting a session and filing the debrief go
 * through the existing sessions and progress APIs (so every database rule still applies).
 * Everything runs as the signed-in user under RLS — there is no service-role access here.
 */
export const coverRepository = {
  /**
   * The picker list: ACTIVE students only (inactive students are never fetched), the volunteer's
   * regular students first, then alphabetical. Any volunteer may cover any active student.
   */
  async pickerData(supabase: Client, volunteerId: string): Promise<PickerStudent[]> {
    const [students, assignments, latest, revision, openSessions] = await Promise.all([
      supabase.from("students").select("id, name, grade, english_level, math_level, photo_url").eq("is_active", true).order("name"),
      supabase.from("assignments").select("student_id").eq("volunteer_id", volunteerId),
      supabase.from("latest_progress").select("student_id, session_date"),
      supabase.from("students_needing_revision").select("student_id"),
      supabase.from("sessions").select("student_id").eq("volunteer_id", volunteerId).eq("status", "in_progress"),
    ]);
    for (const r of [students, assignments, latest, revision, openSessions]) if (r.error) throw r.error;

    const mine = new Set((assignments.data ?? []).map((a) => a.student_id));
    const lastDate = new Map((latest.data ?? []).map((p) => [p.student_id, p.session_date]));
    const red = new Set((revision.data ?? []).map((r) => r.student_id));
    const open = new Set((openSessions.data ?? []).map((s) => s.student_id));

    return (students.data ?? [])
      .map((s): PickerStudent => ({
        id: s.id,
        name: s.name,
        grade: s.grade,
        englishLevel: s.english_level ?? null,
        mathLevel: s.math_level ?? null,
        photoUrl: s.photo_url ?? null,
        isMine: mine.has(s.id),
        lastSessionDate: lastDate.get(s.id) ?? null,
        needsRevision: red.has(s.id),
        hasOpenSession: open.has(s.id),
      }))
      .sort((a, b) => Number(b.isMine) - Number(a.isMine) || a.name.localeCompare(b.name));
  },

  /** Everything the /cover/[id] screen needs, in one parallel load. Throws if the student does not exist. */
  async studentContext(
    supabase: Client,
    studentId: string,
    volunteerId: string,
    options: { requestedSessionId?: string | null; now?: Date } = {}
  ) {
    const today = teachingToday(options.now);
    const student = (await studentRepository.getById(supabase, studentId)) as Student;

    const [roadmap, baselinePositions, history, sessions, assigned] = await Promise.all([
      roadmapRepository.listByGrade(supabase, student.grade),
      studentRoadmapPositionRepository.listForStudent(supabase, studentId),
      progressRepository.listCountingForStudent(supabase, studentId),
      sessionRepository.overview(supabase, {
        studentId,
        volunteerId,
        from: addCalendarDays(today, -14),
        limit: 30,
      }),
      studentRepository.assignedVolunteers(supabase, studentId),
    ]);

    const summary = buildCoverSummary({
      schoolGrade: student.grade,
      roadmap,
      history: history as unknown as HistoryRow[],
      baselines: {
        english: baselinePositions.find((p) => p.subject === "english")?.learning_roadmap ?? null,
        math: baselinePositions.find((p) => p.subject === "math")?.learning_roadmap ?? null,
      },
    });
    const entry = decideCoverEntry({ sessions, today, requestedSessionId: options.requestedSessionId });

    return { student, roadmap, summary, entry, today, regularTutors: assigned };
  },
};
