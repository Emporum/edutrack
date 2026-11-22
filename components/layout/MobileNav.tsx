"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { getNavForRole } from "@/lib/navigation";
import { NavList } from "@/components/layout/NavList";
import { Button } from "@/components/ui/button";
import { Wordmark } from "@/components/brand/Wordmark";
import { Sheet, SheetContent, SheetTrigger, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import type { AuthUser } from "@/lib/types";

export function MobileNav({ user }: { user: AuthUser }) {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const items = getNavForRole(user.role);

  // Close the drawer automatically whenever the route changes.
  React.useEffect(() => {
    setOpen(false);
  }, [pathname]);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="p-0">
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <SheetDescription className="sr-only">
          Browse EduTrack sections
        </SheetDescription>

        <div className="flex h-16 items-center border-b border-border px-5 text-sm">
          <Wordmark />
        </div>

        <NavList items={items} pathname={pathname} onNavigate={() => setOpen(false)} touch />
      </SheetContent>
    </Sheet>
  );
}
