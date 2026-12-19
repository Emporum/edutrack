"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { centerCreateSchema } from "@/lib/validations/chapter";

export type CenterFormCenter = {
  id: string;
  name: string;
  address: string | null;
  description: string | null;
  contact_phone: string | null;
  contact_email: string | null;
};

/** Create (no `center`) or edit a center. Creating one is the whole setup: it is ready for its leaders at once. */
export function CenterFormDialog({
  open,
  onOpenChange,
  center,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  center?: CenterFormCenter | null;
}) {
  const router = useRouter();
  const isEdit = Boolean(center);
  const [saving, setSaving] = useState(false);
  const [values, setValues] = useState({ name: "", address: "", description: "", contactPhone: "", contactEmail: "" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setValues({
      name: center?.name ?? "",
      address: center?.address ?? "",
      description: center?.description ?? "",
      contactPhone: center?.contact_phone ?? "",
      contactEmail: center?.contact_email ?? "",
    });
  }, [open, center]);

  const set = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = centerCreateSchema.safeParse(values);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the details");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(isEdit ? `/api/centers/${center!.id}` : "/api/centers", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Couldn't save the center");
      toast.success(isEdit ? "Center updated" : "Center created", {
        description: isEdit ? undefined : "It's ready: add its leaders, then they can add students and volunteers.",
      });
      onOpenChange(false);
      if (!isEdit && body.center?.id) router.push(`/chapter/centers/${body.center.id}`);
      else router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit center" : "Create a center"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Changing the name or details never affects the center's students, volunteers or records."
              : "A new center is fully set up automatically: it has its own students, volunteers, attendance, learning circles and reports, using the shared curriculum."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="center-name">Center name</Label>
            <Input id="center-name" value={values.name} onChange={set("name")} placeholder="e.g. Koramangala Center" autoFocus />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="center-address">Location / address (optional)</Label>
            <Input id="center-address" value={values.address} onChange={set("address")} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="center-description">Description (optional)</Label>
            <Textarea id="center-description" value={values.description} onChange={set("description")} rows={3} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="center-phone">Contact phone (optional)</Label>
              <Input id="center-phone" value={values.contactPhone} onChange={set("contactPhone")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="center-email">Contact email (optional)</Label>
              <Input id="center-email" type="email" value={values.contactEmail} onChange={set("contactEmail")} />
            </div>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              {isEdit ? "Save changes" : "Create center"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
