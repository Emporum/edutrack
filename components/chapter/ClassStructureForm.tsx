"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { chapterUpdateSchema } from "@/lib/validations/chapter";
import { WEEKDAY_NAMES } from "@/lib/utils/classStructure";
import type { ClassStructure } from "@/lib/types/database";
import { cn } from "@/lib/utils";

type Props = { classStructure: ClassStructure; mathWeekday: number | null; englishWeekday: number | null; centerCount: number };

/**
 * The chapter-wide class structure. Option A teaches Mathematics and English on the same class day;
 * option B gives each subject its own weekday. Applies to every center of the chapter; changing it
 * rewrites no session, attendance or progress record.
 */
export function ClassStructureForm({ classStructure, mathWeekday, englishWeekday, centerCount }: Props) {
  const router = useRouter();
  const [structure, setStructure] = useState<ClassStructure>(classStructure);
  const [math, setMath] = useState<string>(mathWeekday === null ? "" : String(mathWeekday));
  const [english, setEnglish] = useState<string>(englishWeekday === null ? "" : String(englishWeekday));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty =
    structure !== classStructure ||
    (structure === "separate_days" && (math !== (mathWeekday === null ? "" : String(mathWeekday)) || english !== (englishWeekday === null ? "" : String(englishWeekday))));

  async function save() {
    const payload = {
      classStructure: structure,
      mathWeekday: math === "" ? null : Number(math),
      englishWeekday: english === "" ? null : Number(english),
    };
    const parsed = chapterUpdateSchema.safeParse(payload);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the settings");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/chapter", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Couldn't save");
      toast.success("Class structure saved", { description: `Applies to all ${centerCount} center${centerCount === 1 ? "" : "s"} in this chapter.` });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSaving(false);
    }
  }

  const options: { value: ClassStructure; title: string; body: string }[] = [
    { value: "same_day", title: "Mathematics and English on the same day", body: "Both subjects are taught in the same class day. This is how EduTrack has always worked." },
    { value: "separate_days", title: "Mathematics and English on separate days", body: "Each subject has its own class day, for example Mathematics on Saturday and English on Sunday." },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div role="radiogroup" aria-label="Class structure" className="grid gap-3 md:grid-cols-2">
        {options.map((o) => {
          const selected = structure === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setStructure(o.value)}
              className={cn(
                "rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "border-primary bg-accent/10" : "border-border hover:bg-secondary"
              )}
            >
              <p className="text-sm font-semibold">{o.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{o.body}</p>
            </button>
          );
        })}
      </div>

      {structure === "separate_days" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label>Mathematics day</Label>
            <Select value={math} onValueChange={setMath}>
              <SelectTrigger aria-label="Mathematics day"><SelectValue placeholder="Choose a day" /></SelectTrigger>
              <SelectContent>
                {WEEKDAY_NAMES.map((name, i) => (
                  <SelectItem key={name} value={String(i)}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>English day</Label>
            <Select value={english} onValueChange={setEnglish}>
              <SelectTrigger aria-label="English day"><SelectValue placeholder="Choose a day" /></SelectTrigger>
              <SelectContent>
                {WEEKDAY_NAMES.map((name, i) => (
                  <SelectItem key={name} value={String(i)}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        This applies to every center of the chapter. Existing sessions, attendance and student progress are never changed by it, and a
        session can still be recorded on an unscheduled day (for example a make-up class).
      </p>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div>
        <Button onClick={save} disabled={!dirty || saving}>
          {saving && <Loader2 className="animate-spin" />}
          Save class structure
        </Button>
      </div>
    </div>
  );
}
