"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Power } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { CenterFormDialog, type CenterFormCenter } from "@/components/chapter/CenterFormDialog";

/** Edit details and deactivate / reactivate a center. Deactivating hides nothing and deletes nothing; it marks the center inactive. */
export function CenterActions({ center, isActive }: { center: CenterFormCenter; isActive: boolean }) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function setActive(next: boolean) {
    const res = await fetch(`/api/centers/${center.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: next }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Couldn't update the center");
      return;
    }
    toast.success(next ? "Center reactivated" : "Center deactivated");
    router.refresh();
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => setEditOpen(true)}>
        <Pencil className="h-4 w-4" /> Edit details
      </Button>
      <Button variant="outline" onClick={() => (isActive ? setConfirmOpen(true) : setActive(true))}>
        <Power className="h-4 w-4" /> {isActive ? "Deactivate" : "Reactivate"}
      </Button>
      <CenterFormDialog open={editOpen} onOpenChange={setEditOpen} center={center} />
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Deactivate ${center.name}?`}
        description="The center, its people and all of its records are kept exactly as they are. It is only marked inactive, and you can reactivate it any time."
        confirmLabel="Deactivate"
        onConfirm={() => setActive(false)}
      />
    </div>
  );
}
