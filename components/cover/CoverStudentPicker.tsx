"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { EmptyState } from "@/components/shared/EmptyState";
import { filterStudents } from "@/lib/utils/studentSearch";
import { formatCalendarDate } from "@/lib/utils/formatDate";
import { initials } from "@/lib/utils";
import type { PickerStudent } from "@/lib/repositories/coverRepository";

/**
 * Search-and-pick list for Cover a Student. It only ever receives ACTIVE students (the server
 * query filters them) and filters them in the browser as the volunteer types. Every row is a real
 * link to /cover/[id]; Enter in the search box follows the first match, and ArrowDown moves focus
 * into the list, so it can be driven entirely from the keyboard. Designed for a phone first: large
 * tap targets, one column.
 */
export function CoverStudentPicker({
  students,
  initialQuery = "",
  hrefBase = "/cover",
}: {
  students: PickerStudent[];
  initialQuery?: string;
  /** Where a row leads: "/cover" (start teaching) or "/students" (open the profile). */
  hrefBase?: "/cover" | "/students";
}) {
  const [query, setQuery] = useState(initialQuery);
  const listRef = useRef<HTMLUListElement>(null);
  const results = filterStudents(students, query);

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && results.length > 0) {
      e.preventDefault();
      listRef.current?.querySelector<HTMLAnchorElement>("a[data-student-link]")?.click();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      listRef.current?.querySelector<HTMLAnchorElement>("a[data-student-link]")?.focus();
    } else if (e.key === "Escape" && query) {
      setQuery("");
    }
  }

  function onListKeyDown(e: React.KeyboardEvent<HTMLUListElement>) {
    const links = Array.from(e.currentTarget.querySelectorAll<HTMLAnchorElement>("a[data-student-link]"));
    const i = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (i === -1) return;
    if (e.key === "ArrowDown" && i < links.length - 1) {
      e.preventDefault();
      links[i + 1]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (i === 0) (e.currentTarget.closest("[data-picker]")?.querySelector("input") as HTMLInputElement | null)?.focus();
      else links[i - 1]?.focus();
    }
  }

  if (students.length === 0) {
    return (
      <EmptyState
        title="There are no active students yet."
        description="An admin can add students from People → Students."
      />
    );
  }

  return (
    <div data-picker className="flex flex-col gap-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          inputMode="search"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search by name or grade"
          aria-label="Search students"
          className="h-12 pl-10 pr-10 text-base"
        />
        {query && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-1 top-1/2 h-9 w-9 -translate-y-1/2"
            onClick={() => setQuery("")}
            aria-label="Clear search"
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {query.trim()
          ? `${results.length} student${results.length === 1 ? "" : "s"} match “${query.trim()}”`
          : `${students.length} active student${students.length === 1 ? "" : "s"} · your regular students are listed first`}
      </p>

      {results.length === 0 ? (
        <EmptyState
          title={`No active student matches “${query.trim()}”.`}
          description="Check the spelling, or search by grade. Inactive students can't be covered."
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => setQuery("")}>
              Clear search
            </Button>
          }
        />
      ) : (
        <ul ref={listRef} onKeyDown={onListKeyDown} className="flex flex-col gap-2" aria-label="Students">
          {results.map((s) => (
            <li key={s.id}>
              <Link
                href={`${hrefBase}/${s.id}`}
                data-student-link
                className="flex min-h-[4rem] items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Avatar className="h-10 w-10 shrink-0 border border-border">
                  <AvatarImage src={s.photoUrl ?? undefined} alt="" />
                  <AvatarFallback className="text-xs">{initials(s.name)}</AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{s.name}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span>Grade {s.grade}</span>
                    <span>{s.lastSessionDate ? `Last taught ${formatCalendarDate(s.lastSessionDate)}` : "No sessions yet"}</span>
                    {s.isMine && <Badge variant="outline">Your student</Badge>}
                    {s.needsRevision && <Badge variant="warning">Needs revision</Badge>}
                    {s.hasOpenSession && <Badge>Session in progress</Badge>}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
