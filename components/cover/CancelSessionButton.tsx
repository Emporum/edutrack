"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cancelSession } from "@/lib/cover/coverClient";

/**
 * Cancels an unfinished session. Two taps (button, then an explicit confirm) so an accidental tap
 * cannot discard a session, and a guard against double requests.
 */
export function CancelSessionButton({ sessionId, label = "Cancel session" }: { sessionId: string; label?: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const result = await cancelSession(sessionId);
    if (result.ok) {
      toast.success("Session cancelled");
      router.refresh();
    } else {
      toast.error(result.message);
      inFlight.current = false;
      setBusy(false);
      setConfirming(false);
    }
  }

  if (!confirming) {
    return (
      <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(true)}>
        {label}
      </Button>
    );
  }
  return (
    <span className="inline-flex items-center gap-2" role="group" aria-label="Confirm cancelling this session">
      <span className="text-sm">Cancel this session?</span>
      <Button type="button" variant="destructive" size="sm" onClick={confirm} disabled={busy}>
        Yes, cancel
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(false)} disabled={busy}>
        Keep it
      </Button>
    </span>
  );
}
