/**
 * Client/server-shared student search for the Cover a Student and People screens. Pure: it ranks
 * and filters a list you already loaded (active students only — callers load them with
 * `is_active = true`), it never queries and never sees inactive students.
 */

/** Lowercase, strip accents and punctuation noise, collapse whitespace. "  Zoë  O'Neil " -> "zoe o'neil". */
export function normalizeForSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export type SearchableStudent = { name: string; grade?: number | null };

/**
 * 0 = the whole name starts with the query, 1 = a word in the name starts with every token,
 * 2 = every token appears somewhere in the name, null = no match. A purely numeric token also
 * matches the school grade (typing "4" finds Grade 4), mirroring the global search box.
 */
export function matchRank(student: SearchableStudent, query: string): 0 | 1 | 2 | null {
  const q = normalizeForSearch(query);
  if (!q) return 0;
  const name = normalizeForSearch(student.name);
  const words = name.split(" ");
  const tokens = q.split(" ");

  const tokenMatches = (token: string, mode: "prefix" | "substring") => {
    if (/^\d+$/.test(token) && student.grade != null && student.grade === Number(token)) return true;
    return mode === "prefix" ? words.some((w) => w.startsWith(token)) : name.includes(token);
  };

  if (name.startsWith(q)) return 0;
  if (tokens.every((t) => tokenMatches(t, "prefix"))) return 1;
  if (tokens.every((t) => tokenMatches(t, "substring"))) return 2;
  return null;
}

/**
 * Students matching `query`, best match first; ties keep their original order (so a caller that
 * pre-sorted "my students first" keeps that order within each rank). An empty query returns the
 * list unchanged.
 */
export function filterStudents<T extends SearchableStudent>(students: readonly T[], query: string): T[] {
  if (!normalizeForSearch(query)) return [...students];
  const ranked: { s: T; rank: number; i: number }[] = [];
  students.forEach((s, i) => {
    const rank = matchRank(s, query);
    if (rank !== null) ranked.push({ s, rank, i });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.i - b.i);
  return ranked.map((r) => r.s);
}
