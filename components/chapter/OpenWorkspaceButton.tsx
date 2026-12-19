"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Selects a center as the one being viewed and opens its workspace (the existing leader screens,
 * now showing only that center). The selection is applied by the database, not by this button.
 */
export function OpenWorkspaceButton({
  centerId,
  href = "/admin/today",
  label = "Open workspace",
  variant = "default",
  size = "default",
}: {
  centerId: string;
  href?: string;
  label?: string;
  variant?: "default" | "outline" | "ghost";
  size?: "default" | "sm";
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function open() {
    setPending(true);
    try {
      const res = await fetch("/api/chapter/active-center", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ centerId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Couldn't open this center");
      }
      router.push(href);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't open this center");
      setPending(false);
    }
  }

  return (
    <Button variant={variant} size={size} onClick={open} disabled={pending}>
      {pending ? <Loader2 className="animate-spin" /> : null}
      {label}
      {!pending && <ArrowRight className="h-4 w-4" />}
    </Button>
  );
}
