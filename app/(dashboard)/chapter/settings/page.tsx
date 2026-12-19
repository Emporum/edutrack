import { requireChapterLeader } from "@/lib/auth";
import { ClassStructureForm } from "@/components/chapter/ClassStructureForm";
import { ChapterNameForm } from "@/components/chapter/ChapterNameForm";

export default async function ChapterSettingsPage() {
  const user = await requireChapterLeader();

  return (
    <div className="flex max-w-3xl flex-col gap-10">
      <section aria-labelledby="structure-heading" className="flex flex-col gap-4">
        <div>
          <h2 id="structure-heading" className="font-display text-lg font-semibold">
            Class structure
          </h2>
          <p className="text-sm text-muted-foreground">
            How your chapter teaches Mathematics and English. Leaders and volunteers of every center see this setting.
          </p>
        </div>
        <ClassStructureForm
          classStructure={user.org.classStructure}
          mathWeekday={user.org.mathWeekday}
          englishWeekday={user.org.englishWeekday}
          centerCount={user.org.chapterCenterCount}
        />
      </section>

      <section aria-labelledby="name-heading" className="flex flex-col gap-4">
        <h2 id="name-heading" className="font-display text-lg font-semibold">
          Chapter name
        </h2>
        <ChapterNameForm name={user.org.chapterName ?? ""} />
      </section>
    </div>
  );
}
