"use client";

import { usePathname } from "next/navigation";
import { Wordmark } from "@/components/brand/Wordmark";
import { NavList } from "@/components/layout/NavList";
import { getNavForRole } from "@/lib/navigation";
import type { AuthUser } from "@/lib/types";

export function Sidebar({ user }: { user: AuthUser }) {
  const pathname = usePathname();
  const items = getNavForRole(user.role);

  return (
    <aside className="hidden w-60 shrink-0 flex-col border-r border-border bg-card/60 md:flex">
      <div className="flex h-16 items-center border-b border-border px-5">
        <div className="text-sm">
          <Wordmark />
        </div>
      </div>

      <NavList items={items} pathname={pathname} />
    </aside>
  );
}
