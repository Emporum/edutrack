import Link from "next/link";
import { cn } from "@/lib/utils";
import { COVER_STUDENT_ACTION, getActiveNavItem, type NavItem } from "@/lib/navigation";

/**
 * The navigation list shared by the desktop sidebar and the mobile drawer. Deliberately
 * presentational (it receives the pathname) so it renders identically in both places and can be
 * tested without a browser. Links are real anchors: keyboard focus, Enter to follow, and
 * `aria-current="page"` on the active section.
 */
export function NavList({
  items,
  pathname,
  onNavigate,
  touch = false,
}: {
  items: readonly NavItem[];
  pathname: string | null | undefined;
  /** Called when a link is followed (the drawer uses it to close itself). */
  onNavigate?: () => void;
  /** Larger tap targets for the mobile drawer. */
  touch?: boolean;
}) {
  const active = getActiveNavItem(items, pathname);
  const Cover = COVER_STUDENT_ACTION;
  const coverActive = !!pathname && (pathname === Cover.href || pathname.startsWith(`${Cover.href}/`));

  return (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
      <Link
        href={Cover.href}
        onClick={onNavigate}
        data-nav-action="cover"
        className={cn(
          "mb-2 flex items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-soft transition-opacity hover:opacity-90",
          touch ? "py-3" : "py-2.5",
          coverActive && "ring-2 ring-accent ring-offset-2 ring-offset-background"
        )}
        aria-current={coverActive ? "page" : undefined}
      >
        <Cover.icon className="h-4 w-4" aria-hidden="true" />
        {Cover.label}
      </Link>

      {items.map((item) => {
        const isActive = active?.id === item.id;
        return (
          <Link
            key={item.id}
            href={item.href}
            onClick={onNavigate}
            data-nav-section={item.id}
            className={cn(
              "relative flex items-center gap-2.5 rounded-full px-3.5 text-sm font-semibold transition-colors",
              touch ? "py-2.5" : "py-2",
              isActive
                ? "bg-accent/10 text-primary before:absolute before:bottom-2 before:left-0 before:top-2 before:w-0.5 before:rounded-full before:bg-accent"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            )}
            aria-current={isActive ? "page" : undefined}
          >
            <item.icon className="h-4 w-4" aria-hidden="true" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
