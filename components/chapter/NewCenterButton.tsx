"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CenterFormDialog } from "@/components/chapter/CenterFormDialog";

export function NewCenterButton({ label = "New center" }: { label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" /> {label}
      </Button>
      <CenterFormDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
