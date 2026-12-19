import { createClient } from "@/lib/supabase/server";
import type { AuthUser } from "@/lib/types";
import { displayName } from "@/lib/utils";
import { ApiError } from "@/lib/api/errors";
import { loadOrgContext } from "@/lib/orgContext";

/**
 * API-route equivalents of lib/auth.ts's requireUser()/requireAdmin().
 *
 * WHY THIS FILE EXISTS: `redirect()` (from next/navigation), which
 * requireUser()/requireAdmin() use, is designed for Server Components and
 * Server Actions — calling it throws a special NEXT_REDIRECT signal that
 * Next.js's rendering pipeline converts into a 307 redirect response. Route
 * Handlers (app/api/**\/route.ts) are plain HTTP endpoints, not part of that
 * rendering pipeline that many API consumers (fetch() calls, the mobile
 * app, curl, a future integration) expect to receive a JSON body with a
 * standard status code from — not a redirect.
 *
 * Before this fix, every API route that called requireUser()/requireAdmin()
 * directly would silently respond with `307 -> /login` (or `/dashboard` for
 * a non-admin hitting an admin-only route) instead of `401 Unauthorized` /
 * `403 Forbidden`. A browser `fetch()` follows redirects by default, so the
 * caller would receive the *login page's HTML* where it expected JSON —
 * `res.json()` then throws a confusing "Unexpected token '<'" SyntaxError
 * instead of a clean, catchable auth error. This is exactly the class of
 * bug the task's "return appropriate standard HTTP status codes" requirement
 * targets.
 *
 * These two functions never call redirect(). They throw ApiError, which
 * every route handler converts to a correct 401/403 JSON response via
 * apiError() (see lib/api/errors.ts). Server Components/layouts should
 * keep using lib/auth.ts's requireUser()/requireAdmin() — redirecting is
 * exactly the right behavior there.
 */
export async function requireUserApi(): Promise<AuthUser> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new ApiError(401, "Not authenticated");

  const { data: profile, error } = await supabase
    .from("volunteers")
    .select("*")
    .eq("id", user.id)
    .single();

  if (error || !profile) throw new ApiError(401, "Not authenticated");

  // A deactivated profile IS authenticated (they have a valid session) —
  // 401 would be wrong here and would look identical to "not logged in" to
  // a caller. 403 lets the client tell the two apart.
  if (!profile.is_active) throw new ApiError(403, "Your account has been deactivated.");

  return {
    id: profile.id,
    name: profile.name,
    preferredName: profile.preferred_name,
    displayName: displayName(profile),
    email: profile.email,
    role: profile.role,
    avatarUrl: profile.avatar_url,
    org: await loadOrgContext(supabase),
  };
}

/** Like requireUserApi, but throws a 403 ApiError for non-admins instead of redirecting. */
export async function requireAdminApi(): Promise<AuthUser> {
  const user = await requireUserApi();
  if (user.role !== "admin") throw new ApiError(403, "Admins only");
  return user;
}

/** Throws a 403 ApiError unless the caller is the chapter leader of their chapter. */
export async function requireChapterLeaderApi(): Promise<AuthUser> {
  const user = await requireUserApi();
  if (!user.org.isChapterLeader) throw new ApiError(403, "Only the chapter leader can do this");
  return user;
}

/**
 * For operations that create a record inside a center (a student, a Learning Circle, an invited
 * volunteer). A center leader's records go in their own center automatically. A chapter leader
 * works across centers, so when the chapter has more than one center they must say which one by
 * selecting it first; otherwise the record would land in a guessed center. Returns the center id
 * the new record will be created in (null while the chapter has a single center, where the
 * database itself resolves it).
 */
export function requireWorkingCenter(user: AuthUser): string | null {
  if (!user.org.isChapterLeader) return user.org.centerId;
  if (user.org.activeCenterId) return user.org.activeCenterId;
  if (user.org.chapterCenterCount > 1) {
    throw new ApiError(400, "Select a center in the top bar first, so this is added to the right center.");
  }
  return null;
}
