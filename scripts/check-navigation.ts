// Run: npx tsx scripts/check-navigation.ts
// Navigation + permission regression tests. No browser: presentational components are rendered to static
// markup, and the route tree / guards are checked statically against the real files on disk.
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NavList } from "../components/layout/NavList";
import { Sidebar } from "../components/layout/Sidebar";
import { MobileNav } from "../components/layout/MobileNav";
import { adminNav, volunteerNav, chapterNavItem, getActiveNavItem, getNavForRole, landingPathForRole, COVER_STUDENT_ACTION } from "../lib/navigation";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const section = (items: typeof adminNav, p: string | null) => getActiveNavItem(items, p)?.id ?? null;

// ---- 1. Both roles see the same four sections, in the same order
eq("volunteer sections", volunteerNav.map((i) => i.id), ["today", "people", "curriculum", "reports"]);
eq("admin sections", adminNav.map((i) => i.id), ["today", "people", "curriculum", "reports"]);
eq("labels are identical for both roles", volunteerNav.map((i) => i.label), adminNav.map((i) => i.label));
eq("labels", adminNav.map((i) => i.label), ["Today", "People", "Curriculum", "Reports"]);
eq("getNavForRole(admin)", getNavForRole("admin"), adminNav);
eq("getNavForRole(volunteer)", getNavForRole("volunteer"), volunteerNav);
eq("an unknown role gets the volunteer nav (least privilege)", getNavForRole("nobody"), volunteerNav);
eq("volunteer nav never links into /admin", volunteerNav.some((i) => i.href.startsWith("/admin")), false);
eq("Cover a Student is a one-tap action to /cover", COVER_STUDENT_ACTION.href, "/cover");
eq("every item's own href belongs to its own section (admin)", adminNav.every((i) => section(adminNav, i.href) === i.id), true);
eq("every item's own href belongs to its own section (volunteer)", volunteerNav.every((i) => section(volunteerNav, i.href) === i.id), true);
eq("landing: admin -> Today", landingPathForRole("admin"), "/admin/today");
eq("landing: volunteer -> Today", landingPathForRole("volunteer"), "/dashboard");
eq("landing: unknown/null -> volunteer Today", [landingPathForRole(null), landingPathForRole(undefined)], ["/dashboard", "/dashboard"]);

// ---- 2. Which section lights up for which URL
const A: [string, string][] = [
  ["/admin/today", "today"], ["/admin/verification", "today"], ["/cover", "today"], ["/cover/abc", "today"], ["/dashboard", "today"],
  ["/admin/people", "people"], ["/admin/people/students", "people"], ["/admin/people/volunteers", "people"], ["/admin/people/circles", "people"], ["/admin/people/attendance", "people"],
  ["/admin/students", "people"], ["/admin/volunteers", "people"], ["/admin/attendance", "people"], ["/students/abc", "people"], ["/students/abc/update", "people"], ["/volunteers/abc", "people"], ["/people", "people"],
  ["/admin/roadmap", "curriculum"], ["/curriculum", "curriculum"],
  ["/admin", "reports"], ["/admin/reports-coverage", "reports"], ["/admin/reports-coverage/analytics", "reports"], ["/admin/reports-coverage/coverage", "reports"], ["/admin/reports-coverage/alerts", "reports"],
  ["/admin/reports-coverage/effort", "reports"], ["/admin/reports-coverage/exports", "reports"], ["/admin/reports", "reports"], ["/admin/coverage", "reports"], ["/effort-leaderboard", "reports"],
];
for (const [p, want] of A) eq(`admin: ${p} -> ${want}`, section(adminNav, p), want);
const V: [string, string | null][] = [
  ["/dashboard", "today"], ["/cover", "today"], ["/cover/abc", "today"], ["/people", "people"], ["/students/abc", "people"], ["/volunteers/abc", "people"],
  ["/curriculum", "curriculum"], ["/effort-leaderboard", "reports"], ["/admin", null], ["/admin/today", null], ["/admin/people", null],
];
for (const [p, want] of V) eq(`volunteer: ${p} -> ${want}`, section(volunteerNav, p), want);
eq("segment-aware: /peoplex is not People", section(volunteerNav, "/peoplex"), null);
eq("segment-aware: /administrator is not Reports", section(adminNav, "/administrator"), null);
eq("'/admin' is Reports ONLY when exact: /admin/unknown claims nothing", section(adminNav, "/admin/unknown"), null);
eq("null pathname claims nothing", section(adminNav, null), null);

// ---- 3. Every real page in the app is claimed by a section (no orphan routes), checked against the files
const root = path.join(process.cwd(), "app/(dashboard)");
function pages(dir: string, urlParts: string[] = []): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...pages(path.join(dir, e.name), [...urlParts, e.name]));
    else if (e.name === "page.tsx") out.push("/" + urlParts.filter((p) => !/^\(.*\)$/.test(p)).map((p) => p.replace(/^\[.*\]$/, "sample-id")).join("/"));
  }
  return out;
}
const routes = pages(root).map((r) => (r === "/" ? "/" : r.replace(/\/$/, "")));
for (const r of ["/cover", "/cover/sample-id", "/people", "/curriculum", "/admin/today", "/admin/reports-coverage/analytics", "/admin/reports-coverage/effort"]) {
  eq(`route exists on disk: ${r}`, routes.includes(r), true);
}
// The chapter leader's section (migration 016) is separate from the role navs above: /chapter/* is claimed by the
// Chapter item (shown to the chapter leader only), never by an admin or volunteer section.
const isChapterRoute = (r: string) => r === "/chapter" || r.startsWith("/chapter/");
const chapterRoutes = routes.filter(isChapterRoute);
eq("the chapter pages exist on disk", chapterRoutes.length >= 4, true);
eq("every /chapter route is claimed by the Chapter nav item", chapterRoutes.filter((r) => getActiveNavItem([chapterNavItem], r) === null), []);
eq("no /chapter route is claimed by an admin or volunteer section", chapterRoutes.filter((r) => section(adminNav, r) !== null || section(volunteerNav, r) !== null), []);
const adminOrphans = routes.filter((r) => !isChapterRoute(r) && section(adminNav, r) === null);
eq("no dashboard route is orphaned from the ADMIN navigation", adminOrphans, []);
const nonAdmin = routes.filter((r) => !r.startsWith("/admin") && !isChapterRoute(r));
eq("no non-admin route is orphaned from the VOLUNTEER navigation", nonAdmin.filter((r) => section(volunteerNav, r) === null), []);

// ---- 4. Every admin page is guarded (own requireAdmin, an ancestor layout's, or is a pure redirect/alias)
function adminPageFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...adminPageFiles(p));
    else if (e.name === "page.tsx") out.push(p);
  }
  return out;
}
const adminRoot = path.join(root, "admin");
const hasGuard = (file: string) => /requireAdmin\(/.test(fs.readFileSync(file, "utf8"));
const ungated: string[] = [];
for (const file of adminPageFiles(adminRoot)) {
  const src = fs.readFileSync(file, "utf8");
  const isRedirect = /redirect\(/.test(src) && !/supabase/.test(src);
  const isAlias = /^export \{ default \} from/m.test(src);
  let dir = path.dirname(file);
  let layoutGuard = false;
  while (dir.startsWith(adminRoot)) {
    const layout = path.join(dir, "layout.tsx");
    if (fs.existsSync(layout) && hasGuard(layout)) layoutGuard = true;
    dir = path.dirname(dir);
  }
  if (!(hasGuard(file) || layoutGuard || isRedirect || isAlias)) ungated.push(path.relative(root, file));
}
eq("every admin page is guarded by requireAdmin (directly, via its layout, or is a redirect/alias)", ungated, []);
const aliasTargets = ["admin/page.tsx"];
eq("alias targets are themselves guarded", aliasTargets.every((f) => hasGuard(path.join(root, f))), true);
eq("admin/today is guarded", hasGuard(path.join(root, "admin/today/page.tsx")), true);

// ---- 5. No service-role access from the browser or from the new screens
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
const files = [...walk("components"), ...walk("app"), ...walk("hooks"), ...walk("lib")].filter((f) => /\.(ts|tsx)$/.test(f));
const clientFiles = files.filter((f) => /^\s*["']use client["']/.test(fs.readFileSync(f, "utf8").slice(0, 200)));
const badClient = clientFiles.filter((f) => /SERVICE_ROLE|supabase\/(admin|service)|createAdminClient|createServiceClient/.test(fs.readFileSync(f, "utf8")));
eq(`no client component touches the service role (${clientFiles.length} client files scanned)`, badClient, []);
const newScreens = files.filter((f) => /(app\/\(dashboard\)\/(cover|people|curriculum|admin\/today)|components\/(cover|today)|lib\/(cover|repositories\/(cover|today|people)Repository))/.test(f));
eq(`new screens never reference the service role (${newScreens.length} files)`, newScreens.filter((f) => /SERVICE_ROLE|createAdminClient|createServiceClient/.test(fs.readFileSync(f, "utf8"))), []);

// ---- 6. The shared nav list (markup)
const render = (items: typeof adminNav, pathname: string, touch = false) => renderToStaticMarkup(React.createElement(NavList, { items, pathname, touch }));
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
const currents = (html: string) => (html.match(/aria-current="page"/g) ?? []).length;
let html = render(volunteerNav, "/dashboard");
eq("volunteer nav hrefs: Cover first, then the 4 sections", hrefs(html), ["/cover", "/dashboard", "/people", "/curriculum", "/effort-leaderboard"]);
eq("volunteer markup contains no /admin link", html.includes("/admin"), false);
eq("exactly one section is aria-current on /dashboard", currents(html), 1);
eq("…and it is Today", /data-nav-section="today"[^>]*aria-current="page"|aria-current="page"[^>]*data-nav-section="today"/.test(html) || html.indexOf('aria-current="page"') > html.indexOf('data-nav-section="today"'), true);
html = render(adminNav, "/admin/verification");
eq("admin nav hrefs", hrefs(html), ["/cover", "/admin/today", "/admin/people", "/admin/roadmap", "/admin/reports-coverage"]);
eq("verification lights up exactly one item (Today)", currents(html), 1);
html = render(volunteerNav, "/cover/abc");
eq("on /cover/abc both the Cover action and Today are current", currents(html), 2);
html = render(volunteerNav, "/students/abc");
eq("a student profile lights up People only", [currents(html), /data-nav-section="people"[^>]*aria-current="page"/.test(html)], [1, true]);
html = render(volunteerNav, "/admin");
eq("an admin URL lights up nothing in the volunteer nav (and the Cover action is not current)", currents(html), 0);
eq("Cover a Student is labelled for assistive tech via its text", render(volunteerNav, "/dashboard").includes("Cover a Student"), true);
eq("icons are hidden from screen readers", (render(volunteerNav, "/dashboard").match(/aria-hidden="true"/g) ?? []).length >= 5, true);
eq("nav landmark is labelled", render(volunteerNav, "/dashboard").includes('aria-label="Main"'), true);
eq("mobile (touch) variant uses larger tap targets", [render(volunteerNav, "/dashboard", true).includes("py-3"), render(volunteerNav, "/dashboard", false).includes("py-3")], [true, false]);
eq("section links are real anchors (keyboard-followable)", (render(adminNav, "/admin/today").match(/<a /g) ?? []).length, 5);

// ---- 7. Responsive shell
const admin = { id: "u", name: "A", preferredName: null, displayName: "A", email: "a@x", role: "admin", avatarUrl: null } as never;
const sidebar = renderToStaticMarkup(React.createElement(Sidebar, { user: admin }));
eq("desktop sidebar is hidden below the md breakpoint", /<aside class="hidden[^"]*md:flex/.test(sidebar), true);
eq("desktop sidebar renders the admin sections", ["/admin/today", "/admin/people", "/admin/roadmap", "/admin/reports-coverage"].every((h) => sidebar.includes(`href="${h}"`)), true);
const mobile = renderToStaticMarkup(React.createElement(MobileNav, { user: admin }));
eq("mobile menu button is hidden from the md breakpoint up", /md:hidden/.test(mobile), true);
eq("mobile menu button has an accessible name", mobile.includes('aria-label="Open navigation menu"'), true);
process.exit(fail ? 1 : 0);
