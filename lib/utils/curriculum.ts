import type { LearningRoadmapEntry, Subject } from "@/lib/types/database";

/** Pure grouping of roadmap rows for the read-only Curriculum browser. Grades here are curriculum METADATA, not a student's school grade. */
export type CurriculumView = {
  subjects: { subject: Subject; grades: number[] }[];
  selectedSubject: Subject | null;
  selectedGrade: number | null;
  topics: LearningRoadmapEntry[];
};

export function buildCurriculumView(
  entries: readonly LearningRoadmapEntry[],
  requested: { subject?: string | null; grade?: string | number | null }
): CurriculumView {
  const subjects = (["english", "math"] as Subject[])
    .map((subject) => ({
      subject,
      grades: [...new Set(entries.filter((e) => e.subject === subject).map((e) => e.grade))].sort((a, b) => a - b),
    }))
    .filter((s) => s.grades.length > 0);

  const selectedSubject =
    (subjects.find((s) => s.subject === requested.subject)?.subject as Subject | undefined) ?? subjects[0]?.subject ?? null;
  const grades = subjects.find((s) => s.subject === selectedSubject)?.grades ?? [];
  const wanted = requested.grade == null || requested.grade === "" ? NaN : Number(requested.grade);
  const selectedGrade = grades.includes(wanted) ? wanted : (grades[0] ?? null);

  const topics = entries
    .filter((e) => e.subject === selectedSubject && e.grade === selectedGrade)
    .sort((a, b) => a.order_index - b.order_index);

  return { subjects, selectedSubject, selectedGrade, topics };
}
