// Run: npx tsx scripts/check-engine.ts   — regression checks for continuity logic.
import { resolveRoadmapPosition } from "../lib/utils/roadmapEngine";
import type { LearningRoadmapEntry, Progress } from "../lib/types/database";

const rm = ["A", "B", "C"].map((t, i) => ({ id: `r${i}`, subject: "math", grade: 5, topic: t, order_index: i })) as unknown as LearningRoadmapEntry[];
const row = (o: Partial<Progress>) => ({ math_topic: null, math_status: null, math_roadmap_id: null, english_topic: null, english_status: null, english_roadmap_id: null, created_at: "2026-11-01T10:00:00Z", session_date: "2026-11-01", ...o }) as Progress;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => { const ok = got === want; if (!ok) fail++; console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `got ${got}, want ${want}`); };

const old = [row({ math_topic: "A", math_status: "independent", math_roadmap_id: "r0" })];
const draftB = row({ math_topic: "B", math_status: "independent", math_roadmap_id: "r1", session_date: "2026-11-08", created_at: "2026-11-08T10:00:00Z" });

eq("OLD behaviour (history without this session) echoes taught topic", resolveRoadmapPosition("math", 5, rm, old, null)?.topic, "B");
eq("FIXED: after teaching B independently, next is C", resolveRoadmapPosition("math", 5, rm, [draftB, ...old], null)?.topic, "C");
const draftBhelp = { ...draftB, math_status: "needs_help" } as Progress;
eq("needs_help on B -> revise B", resolveRoadmapPosition("math", 5, rm, [draftBhelp, ...old], null)?.topic, "B");
const backdated = row({ math_topic: "A", math_status: "not_understood", math_roadmap_id: "r0", session_date: "2026-10-20", created_at: "2026-11-09T10:00:00Z" });
eq("back-dated older session cannot override a later one", resolveRoadmapPosition("math", 5, rm, [backdated, draftB, ...old], null)?.topic, "C");
process.exit(fail ? 1 : 0);
