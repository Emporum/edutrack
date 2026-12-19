import { requireUser } from "@/lib/auth";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { AppFooter } from "@/components/layout/AppFooter";
import { Tsareena } from "@/components/ai/Tsareena";
import { ClassStructureBanner } from "@/components/layout/ClassStructureBanner";
import { ChapterScopeBar } from "@/components/chapter/ChapterScopeBar";
import { createClient } from "@/lib/supabase/server";
import { chapterRepository } from "@/lib/repositories/chapterRepository";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  // The chapter leader works across centers: they pick the center the screens below show (or the whole
  // chapter). Nobody else sees or needs this, and nothing extra is fetched for them.
  const switcherCenters = user.org.isChapterLeader
    ? (await chapterRepository.listCenterStats(await createClient())).map((c) => ({ id: c.center_id, name: c.name, isActive: c.is_active }))
    : [];

  return (
    <div className="flex min-h-screen">
      <Sidebar user={user} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar user={user} />
        {user.org.isChapterLeader && <ChapterScopeBar centers={switcherCenters} activeCenterId={user.org.activeCenterId} activeCenterName={user.org.activeCenterName} />}
        <ClassStructureBanner org={user.org} />
        <main className="flex-1 p-4 md:p-6">{children}</main>
        {/* pb-24 on mobile keeps the credit clear of the floating assistant button (same clearance main had) */}
        <AppFooter className="pb-24 md:pb-4" />
      </div>
      <Tsareena userId={user.id} />
    </div>
  );
}
