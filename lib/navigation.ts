import { BarChart3, BookOpen, Building2, CalendarDays, UserPlus, Users, type LucideIcon } from "lucide-react";

/**
 * The four sections every user sees, in this order. Roles differ only in WHERE a section leads
 * (admins land on the existing admin workspaces, volunteers on the volunteer-facing screens),
 * never in what the sections are called — so guidance like "go to People" is true for everyone.
 *
 *   Today       daily teaching activity: sessions, debriefs, attendance, Cover a Student
 *   People      students and volunteers
 *   Curriculum  subjects, grades-as-metadata, lessons and roadmaps
 *   Reports     coverage, progress, volunteer activity, effort leaderboard
 *
 * Existing routes are NOT removed: each one is claimed by exactly one section through `matches`
 * so deep links, bookmarks and the legacy redirects keep working and the right tab lights up.
 */
export type NavSectionId = "chapter" | "today" | "people" | "curriculum" | "reports";

export type NavItem = {
  id: NavSectionId;
  /** Where the nav link goes for this role. */
  href: string;
  label: string;
  icon: LucideIcon;
  /** Path prefixes (segment-aware) that belong to this section. */
  matches: readonly string[];
  /** Paths that belong to this section only on an EXACT match (e.g. "/admin" is Reports, but "/admin/anything" is not). */
  exact?: readonly string[];
};

export type NavAction = { href: string; label: string; icon: LucideIcon };

/** The one-tap way into teaching any active student, available from every screen. */
export const COVER_STUDENT_ACTION: NavAction = { href: "/cover", label: "Cover a Student", icon: UserPlus };

export const volunteerNav: NavItem[] = [
  { id: "today", href: "/dashboard", label: "Today", icon: CalendarDays, matches: ["/dashboard", "/cover"] },
  { id: "people", href: "/people", label: "People", icon: Users, matches: ["/people", "/students", "/volunteers"] },
  { id: "curriculum", href: "/curriculum", label: "Curriculum", icon: BookOpen, matches: ["/curriculum"] },
  { id: "reports", href: "/effort-leaderboard", label: "Reports", icon: BarChart3, matches: ["/effort-leaderboard"] },
];

export const adminNav: NavItem[] = [
  {
    id: "today",
    href: "/admin/today",
    label: "Today",
    icon: CalendarDays,
    // Debrief verification is a daily task, so it lives under Today. /dashboard (the volunteer view an admin can also open) and /cover too.
    matches: ["/admin/today", "/admin/verification", "/cover", "/dashboard"],
  },
  {
    id: "people",
    href: "/admin/people",
    label: "People",
    icon: Users,
    matches: ["/admin/people", "/admin/students", "/admin/volunteers", "/admin/attendance", "/people", "/students", "/volunteers"],
  },
  {
    id: "curriculum",
    href: "/admin/roadmap",
    label: "Curriculum",
    icon: BookOpen,
    matches: ["/admin/roadmap", "/curriculum"],
  },
  {
    id: "reports",
    href: "/admin/reports-coverage",
    label: "Reports",
    icon: BarChart3,
    matches: ["/admin/reports-coverage", "/admin/reports", "/admin/coverage", "/effort-leaderboard"],
    exact: ["/admin"],
  },
];

export function getNavForRole(role: string): NavItem[] {
  return role === "admin" ? adminNav : volunteerNav;
}

/**
 * The chapter leader's own section (migration 016): the chapter dashboard, centers, leaders and
 * class structure. It is ADDED to the existing admin sections — everything a leader already has
 * stays exactly where it was — and is shown to the chapter leader only.
 */
export const chapterNavItem: NavItem = {
  id: "chapter",
  href: "/chapter",
  label: "Chapter",
  icon: Building2,
  matches: ["/chapter"],
};

/** Navigation for a signed-in user: the role's sections, plus "Chapter" in front for the chapter leader. */
export function getNavForUser(user: { role: string; org?: { isChapterLeader?: boolean } | null }): NavItem[] {
  const base = getNavForRole(user.role);
  return user.org?.isChapterLeader === true && user.role === "admin" ? [chapterNavItem, ...base] : base;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * The section a pathname belongs to: the item with the LONGEST matching claim wins, so a more
 * specific route can never be swallowed by a broader one. null when no section claims the path.
 */
export function getActiveNavItem(items: readonly NavItem[], pathname: string | null | undefined): NavItem | null {
  if (!pathname) return null;
  let best: NavItem | null = null;
  let bestLen = -1;
  for (const item of items) {
    for (const prefix of item.matches) {
      if (matchesPrefix(pathname, prefix) && prefix.length > bestLen) {
        best = item;
        bestLen = prefix.length;
      }
    }
    for (const path of item.exact ?? []) {
      if (pathname === path && path.length > bestLen) {
        best = item;
        bestLen = path.length;
      }
    }
  }
  return best;
}

/** Whether `item` is the active section for `pathname` (kept for callers that test one item at a time). */
export function isNavItemActive(items: readonly NavItem[], item: NavItem, pathname: string | null | undefined): boolean {
  return getActiveNavItem(items, pathname)?.id === item.id;
}

/** Where a user should land after signing in. */
export function landingPathForRole(role: string | null | undefined): string {
  return role === "admin" ? "/admin/today" : "/dashboard";
}

/** Like landingPathForRole, but the chapter leader lands on the chapter dashboard. */
export function landingPathForUser(role: string | null | undefined, isChapterLeader: boolean): string {
  return isChapterLeader && role === "admin" ? "/chapter" : landingPathForRole(role);
}
