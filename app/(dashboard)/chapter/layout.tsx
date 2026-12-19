import { requireChapterLeader } from "@/lib/auth";
import { PageHeader } from "@/components/shared/PageHeader";
import { TabNav } from "@/components/shared/TabNav";

const tabs = [
  { href: "/chapter/overview", label: "Overview" },
  { href: "/chapter/centers", label: "Centers" },
  { href: "/chapter/settings", label: "Settings" },
];

/** Chapter leader workspace. Anyone else is redirected; the database enforces the same boundary. */
export default async function ChapterLayout({ children }: { children: React.ReactNode }) {
  const user = await requireChapterLeader();

  return (
    <div className="flex flex-col gap-0">
      <PageHeader title={user.org.chapterName ?? "Chapter"} description="Oversee every center in your chapter." />
      <TabNav items={tabs} />
      {children}
    </div>
  );
}
