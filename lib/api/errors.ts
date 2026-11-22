import { NextResponse } from "next/server";
import { ZodError } from "zod";

/**
 * A deliberate, expected API error carrying its own HTTP status code
 * (401/403/404/400/etc). Thrown by requireUserApi()/requireAdminApi() and
 * repositories/handlers that need to signal something more specific than a
 * generic 500. Always caught by apiError() at the top of every route
 * handler's catch block.
 */
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/**
 * Database business-rule violations (attendance conflicts, duplicate debriefs, date
 * window, status machine…) are raised by triggers in migration 013 with the hint
 * "edutrack_rule" and a human-readable message written for volunteers. Only those are
 * surfaced to the client; any other database error stays an opaque 500. Also maps the
 * partial unique index that guarantees one live debrief per session.
 */
export function asBusinessRuleError(error: unknown): { status: number; message: string } | null {
  if (!error || typeof error !== "object") return null;
  const e = error as { code?: string; message?: string; hint?: string; details?: string; notFound?: boolean };
  if (e.notFound && e.message) return { status: 404, message: e.message };
  if (e.code === "23505" && (e.message ?? "").includes("uq_progress_one_live_debrief_per_session")) {
    return { status: 409, message: "This session already has a debrief awaiting or past verification." };
  }
  if (e.code === "23505" && (e.message ?? "").includes("uq_sessions_open")) {
    return { status: 409, message: "You already have an open session for this student today." };
  }
  if (e.hint !== "edutrack_rule" || !e.message) return null;
  const status =
    e.code === "42501" ? 403 : e.code === "P0002" ? 404 : e.code === "23505" || e.code === "23514" || e.code === "40001" ? 409 : 400;
  return { status, message: e.message };
}

/**
 * Converts any error thrown inside a route handler into the right
 * NextResponse. Route handlers should wrap their entire body in
 * try { ... } catch (error) { return apiError(error); } — including the
 * requireUserApi()/requireAdminApi() call — so an auth failure returns a
 * real 401/403 JSON body instead of an unhandled exception (which Next.js
 * would otherwise turn into an opaque 500) or, worse, a redirect (see
 * lib/api/requireAuth.ts for why that used to happen).
 *
 * Unexpected errors are logged server-side but never leak internal details
 * (stack traces, driver-specific messages) to the client beyond the
 * message text the codebase already surfaces intentionally (e.g.
 * repository "not found" errors) — those are treated as trusted,
 * human-readable strings written by this codebase, not raw driver output.
 */
export function apiError(error: unknown): NextResponse {
  if (error instanceof ApiError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }
  const rule = asBusinessRuleError(error);
  if (rule) {
    return NextResponse.json({ error: rule.message }, { status: rule.status });
  }
  console.error("[api] unhandled error:", error);
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}
