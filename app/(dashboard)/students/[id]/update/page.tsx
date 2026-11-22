import { redirect } from "next/navigation";

/**
 * The old "Update progress" URL. Logging progress now happens inside Cover a Student (start the
 * session, then the debrief), so existing links and bookmarks land there.
 */
export default async function UpdateProgressRedirect({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/cover/${id}`);
}
