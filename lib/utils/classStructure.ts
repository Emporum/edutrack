import { weekdayOf } from "@/lib/utils/teachingCalendar";
import type { ClassStructure, Subject } from "@/lib/types/database";

/**
 * Class structure (migration 016): chapter-wide, chosen by the chapter leader.
 *
 *   same_day       Mathematics and English are both taught on every class day (the behaviour
 *                  before centers existed — nothing changes for a chapter that keeps this).
 *   separate_days  each subject has its own weekday; on any other day no subject is scheduled.
 *
 * `subjectsTaughtOn` mirrors the database function teaching_subjects(center, date) exactly, so the
 * screens and the database never disagree. It is a SCHEDULING aid, never a write restriction: a
 * make-up session on an unscheduled day must still be recordable, so nothing here blocks a save.
 */
export type ClassStructureConfig = {
  classStructure: ClassStructure;
  mathWeekday: number | null;
  englishWeekday: number | null;
};

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export function weekdayName(day: number | null | undefined): string {
  if (day === null || day === undefined) return "—";
  return WEEKDAY_NAMES[day] ?? "—";
}

/** The subjects taught on a calendar date ("YYYY-MM-DD") under the chapter's class structure. */
export function subjectsTaughtOn(config: ClassStructureConfig, date: string): Subject[] {
  if (config.classStructure === "same_day") return ["math", "english"];
  const day = weekdayOf(date);
  if (config.mathWeekday !== null && day === config.mathWeekday) return ["math"];
  if (config.englishWeekday !== null && day === config.englishWeekday) return ["english"];
  return [];
}

/** Whether a classroom session on `date` is scheduled for `subject`. */
export function isSubjectScheduled(config: ClassStructureConfig, date: string, subject: Subject): boolean {
  return subjectsTaughtOn(config, date).includes(subject);
}

/** One plain-language line for banners and settings. */
export function describeClassStructure(config: ClassStructureConfig): string {
  if (config.classStructure === "same_day") return "Mathematics and English on the same class day";
  return `Mathematics on ${weekdayName(config.mathWeekday)} · English on ${weekdayName(config.englishWeekday)}`;
}

/** What is taught today, in words, for a banner: "Today: Mathematics" / "Today: Mathematics and English" / "No class scheduled today". */
export function describeToday(config: ClassStructureConfig, today: string): string {
  const subjects = subjectsTaughtOn(config, today);
  if (subjects.length === 0) return "No subject is scheduled today";
  const names = subjects.map((s) => (s === "math" ? "Mathematics" : "English"));
  return `Today: ${names.join(" and ")}`;
}
