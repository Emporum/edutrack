import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserApi } from "@/lib/api/requireAuth";
import { apiError, ApiError } from "@/lib/api/errors";
import { progressSchema } from "@/lib/validations/progress";
import { progressRepository } from "@/lib/repositories/progressRepository";
import { sessionRepository } from "@/lib/repositories/sessionRepository";
import { roadmapRepository } from "@/lib/repositories/roadmapRepository";
import { studentRepository } from "@/lib/repositories/studentRepository";
import { studentRoadmapPositionRepository } from "@/lib/repositories/studentRoadmapPositionRepository";
import { resolveRoadmapPosition, validateTopicAgainstRoadmap } from "@/lib/utils/roadmapEngine";
import type { Progress } from "@/lib/types/database";
import { teachingToday } from "@/lib/utils/teachingCalendar";
import { heuristicSuggestion } from "@/lib/utils/suggestionEngine";

/**
 * POST /api/progress
 * Validates + writes a progress entry, then computes a "Suggested Next
 * Lesson" independently for EACH subject that was actually recorded this
 * session, using the same authoritative roadmap resolution logic as the
 * rest of the app (resolveRoadmapPosition — leader-set starting baseline
 * plus automatic recommendation) to decide WHAT to teach, and the
 * deterministic heuristic engine to decide HOW to phrase the teaching
 * advice.
 *
 * NOTE: this route used to also call out to Gemini for a richer suggestion.
 * That server-side Gemini path has been removed entirely (see CHANGELOG) —
 * this route, and everything downstream of it, is 100% deterministic now
 * and has zero external network dependency. The only AI system left in
 * EduTrack is Tsareena (components/ai/*), a separate client-side,
 * bring-your-own-key assistant that talks to Gemini directly from the
 * volunteer's browser and never touches this API route or the server at
 * all — see components/ai/TsareenaContext.ts.
 *
 * Math and English are resolved and suggested completely independently —
 * one subject's roadmap position/topic/status never influences the other's
 * suggestion.
 *
 * RLS on the `progress` table enforces that a volunteer can only write for
 * students assigned to them; admins bypass that check.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUserApi();
    const supabase = await createClient();

    const body = await request.json();
    const parsed = progressSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }

    const values = parsed.data;

    const student = await studentRepository.getById(supabase, values.student_id);
    // COUNTING history = everything except rejected debriefs. A debrief
    // still awaiting its Learning Circle lead counts provisionally, so the
    // next rotating volunteer always sees what was just taught; if the lead
    // rejects it, it drops out of this set on the next read and the position
    // self-corrects.
    const [roadmap, history] = await Promise.all([
      roadmapRepository.listByGrade(supabase, student.grade),
      progressRepository.listCountingForStudent(supabase, values.student_id),
    ]);

    // Server-side gate: never trust the client alone (the UI's Select can be
    // bypassed with a raw API call). If a roadmap exists for this grade/
    // subject, the submitted topic must exactly match one of its entries —
    // this is what makes the old silent "falls back to topic #1" failure
    // mode structurally impossible going forward. If no roadmap exists yet,
    // free text is allowed through, same as the form's fallback.
    const englishValidation = validateTopicAgainstRoadmap(
      "english",
      student.grade,
      values.english_topic,
      values.english_roadmap_id,
      roadmap
    );
    if (englishValidation.error) {
      return NextResponse.json({ error: englishValidation.error }, { status: 400 });
    }
    const mathValidation = validateTopicAgainstRoadmap(
      "math",
      student.grade,
      values.math_topic,
      values.math_roadmap_id,
      roadmap
    );
    if (mathValidation.error) {
      return NextResponse.json({ error: mathValidation.error }, { status: 400 });
    }

    // When the debrief is attached to a session the volunteer already began (or to one
    // whose earlier debrief was rejected), the session decides the date and must match
    // the student. The database re-checks all of this; doing it here gives a clean 4xx
    // and keeps the draft below dated correctly.
    let sessionDate = values.session_date ?? teachingToday();
    if (values.session_id) {
      const session = await sessionRepository.getById(supabase, values.session_id);
      if (!session) throw new ApiError(404, "Session not found.");
      if (session.student_id !== values.student_id || session.volunteer_id !== user.id) {
        throw new ApiError(409, "This debrief does not match the session's student and volunteer.");
      }
      if (session.status === "cancelled") {
        throw new ApiError(409, "This session was cancelled; start a new session.");
      }
      sessionDate = session.session_date;
    }

    // The suggestion must describe what comes AFTER this session, so the
    // session being logged has to be part of the history the engine reads.
    // `history` was loaded before the insert; without this draft row the
    // engine would answer from the previous session and echo back the topic
    // that was just taught. The draft is never persisted — the real row is
    // created below.
    const draft = {
      id: "draft",
      student_id: values.student_id,
      volunteer_id: user.id,
      english_topic: values.english_topic || null,
      english_status: values.english_status ?? null,
      english_roadmap_id: englishValidation.roadmapEntryId ?? null,
      math_topic: values.math_topic || null,
      math_status: values.math_status ?? null,
      math_roadmap_id: mathValidation.roadmapEntryId ?? null,
      session_date: sessionDate,
      created_at: new Date().toISOString(),
    } as unknown as Progress;
    const historyWithThisSession = [draft, ...history] as Progress[];

    // Resolve + suggest for each subject independently. A subject is only
    // processed at all if it was actually recorded this session (has both a
    // topic and a status) — we never generate an unnecessary AI request for
    // a subject that wasn't taught.
    async function suggestForSubject(subject: "english" | "math"): Promise<string | undefined> {
      const status = subject === "english" ? values.english_status : values.math_status;
      const topic = subject === "english" ? values.english_topic : values.math_topic;
      if (!status || !topic) return undefined;

      // Use the SAME authoritative resolution logic as every other roadmap
      // consumer (student profile, roadmap tracker) — a leader-set starting
      // baseline is a floor, not a permanent pin, so once progress has
      // advanced past it this naturally falls through to the automatic
      // engine's recommendation, exactly like resolveRoadmapPosition does
      // everywhere else. Each subject resolves against its OWN baseline and
      // history only.
      const baseline = await studentRoadmapPositionRepository.getForStudentSubject(
        supabase,
        values.student_id,
        subject
      );
      const recommendation = resolveRoadmapPosition(
        subject,
        student.grade,
        roadmap,
        historyWithThisSession,
        baseline?.learning_roadmap ?? null
      );

      return heuristicSuggestion({
        grade: student.grade,
        subject,
        topic,
        status,
        notes: values.notes,
        nextRoadmapTopic: recommendation?.topic,
        isRevision: recommendation?.isRevision,
      });
    }

    const [mathSuggestion, englishSuggestion] = await Promise.all([
      suggestForSubject("math"),
      suggestForSubject("english"),
    ]);

    // The `progress` table only has a single `suggested_next_lesson` column
    // (see supabase/schema.sql) — preserve it as-is rather than adding a
    // migration for this. When both subjects are present it stores both,
    // labeled, so nothing is silently discarded in the persisted record or
    // the timeline view that reads this column; when only one is present it
    // stores just that one, matching prior behavior exactly.
    const suggestedNextLesson =
      mathSuggestion && englishSuggestion
        ? `Math: ${mathSuggestion}\n\nEnglish: ${englishSuggestion}`
        : mathSuggestion ?? englishSuggestion;

    const created = await progressRepository.create(supabase, {
      ...values,
      volunteer_id: user.id,
      suggested_next_lesson: suggestedNextLesson,
      english_roadmap_id: englishValidation.roadmapEntryId,
      math_roadmap_id: mathValidation.roadmapEntryId,
    });

    // Whether this debrief was recorded immediately or is now waiting on a
    // Learning Circle lead is decided by the database trigger, not here —
    // so read it back off the inserted row rather than re-deriving it. The
    // volunteer needs to know which happened; silently showing "Progress
    // saved" for something sitting in a queue is how people end up assuming
    // a session was logged when it hasn't counted yet.
    const awaitingVerification = created.verification_status === "pending";
    let verifyingCircle: { id: string; name: string; leadName: string | null } | null = null;

    if (awaitingVerification && created.learning_circle_id) {
      const { data: circle } = await supabase
        .from("learning_circles")
        .select("id, name, lead:volunteers!learning_circles_lead_admin_id_fkey(name, preferred_name)")
        .eq("id", created.learning_circle_id)
        .maybeSingle();

      if (circle) {
        const row = circle as unknown as {
          id: string;
          name: string;
          lead: { name: string; preferred_name: string | null } | null;
        };
        verifyingCircle = {
          id: row.id,
          name: row.name,
          leadName: row.lead ? row.lead.preferred_name?.trim() || row.lead.name : null,
        };
      }
    }

    return NextResponse.json({
      progress: created,
      mathSuggestion: mathSuggestion ?? null,
      englishSuggestion: englishSuggestion ?? null,
      // Backwards-compatible combined field for existing consumers.
      suggestedNextLesson,
      verificationStatus: created.verification_status,
      awaitingVerification,
      verifyingCircle,
    });
  } catch (error) {
    return apiError(error);
  }
}
