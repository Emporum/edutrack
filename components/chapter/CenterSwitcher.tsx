"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2, Loader2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type SwitcherCenter = { id: string; name: string; isActive: boolean };

const ALL = "__all__";

/**
 * The chapter leader's "which center am I looking at" control. One selection scopes every existing
 * screen, report and list to that center (the database applies it, see set_active_center); "All
 * centers" returns to the chapter-wide view. Shown to the chapter leader only.
 */
export function CenterSwitcher({ centers, activeCenterId }: { centers: SwitcherCenter[]; activeCenterId: string | null }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function onChange(value: string) {
    const centerId = value === ALL ? null : value;
    setPending(true);
    try {
      const res = await fetch("/api/chapter/active-center", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ centerId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Couldn't switch center");
      }
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't switch center");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center gap-1.5">
      {pending ? (
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
      ) : (
        <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      )}
      <Select value={activeCenterId ?? ALL} onValueChange={onChange} disabled={pending}>
        <SelectTrigger className="h-9 w-[9.5rem] sm:w-[12rem]" aria-label="Center you are viewing">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All centers</SelectItem>
          {centers.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.name}
              {c.isActive ? "" : " (inactive)"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
