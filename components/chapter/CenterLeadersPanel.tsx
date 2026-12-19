"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, ShieldCheck, UserMinus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/shared/EmptyState";
import type { CenterPerson } from "@/lib/types/database";

/**
 * A center can have several leaders. The chapter leader makes someone a leader of this center by
 * picking one of the center's own volunteers, and can take the role away again (the person stays in
 * the center as a volunteer). People are added to a center by inviting them from that center's
 * People > Volunteers screen; this panel never moves anyone between centers.
 */
export function CenterLeadersPanel({ centerId, people }: { centerId: string; people: CenterPerson[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [pick, setPick] = useState<string>("");

  const leaders = people.filter((p) => p.role === "admin" && p.is_active && !p.is_chapter_leader);
  const candidates = people.filter((p) => p.role === "volunteer" && p.is_active);

  async function call(method: "POST" | "DELETE", userId: string, success: string) {
    setBusy(userId);
    try {
      const res = await fetch(`/api/centers/${centerId}/leaders`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Couldn't update leaders");
      }
      toast.success(success);
      setPick("");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't update leaders");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="leaders-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="leaders-heading" className="font-display text-lg font-semibold">
          Center leaders
        </h2>
        <p className="text-sm text-muted-foreground">
          Leaders manage this center&apos;s volunteers, students, attendance and reports. A center can have several.
        </p>
      </div>

      {leaders.length === 0 ? (
        <EmptyState title="This center has no leader yet." description="Invite a volunteer into this center, then make them its leader." className="py-2" />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {leaders.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{p.name}</p>
                <p className="truncate text-xs text-muted-foreground">{p.email}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Badge variant="default">
                  <ShieldCheck className="h-3 w-3" /> Leader
                </Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy === p.id}
                  onClick={() => call("DELETE", p.id, `${p.name} is no longer a leader of this center`)}
                  aria-label={`Remove ${p.name} as a leader`}
                >
                  {busy === p.id ? <Loader2 className="animate-spin" /> : <UserMinus className="h-4 w-4" />}
                  <span className="hidden sm:inline">Remove</span>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {candidates.length > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Select value={pick} onValueChange={setPick}>
            <SelectTrigger className="sm:max-w-xs" aria-label="Volunteer to make a leader">
              <SelectValue placeholder="Make a volunteer a leader…" />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button disabled={!pick || busy !== null} onClick={() => call("POST", pick, "Center leader added")}>
            {busy === pick && <Loader2 className="animate-spin" />}
            Make leader
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No other active volunteers in this center to promote yet.</p>
      )}
    </section>
  );
}
