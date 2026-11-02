import { Header, PageTitle } from "@/components/shell/header";
import { NewProjectForm } from "@/components/settings/new-project-form";
import { listProjects, listRuns } from "@/lib/data";

/** A4b — create a project: the first screen for a new account, and "New project" from the switcher. */
export default async function NewProjectPage() {
  const [projects, runs] = await Promise.all([listProjects(), listRuns(1)]);
  const first = projects.length === 0;
  return (
    <>
      <Header crumbs={["New project"]} lastRunAt={runs[0]?.started_at ?? null} />
      <main className="flex w-full max-w-[1100px] flex-col gap-4 p-6">
        <PageTitle title={first ? "Welcome — create your first project" : "New project"} description={first ? "Give the brand a name; everything else is set on the Settings page afterwards." : "One more brand with its own Instagram account, rules and topics."} />
        <NewProjectForm first={first} />
      </main>
    </>
  );
}
