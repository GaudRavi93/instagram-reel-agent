import { redirect } from "next/navigation";
import { listProjects } from "@/lib/data";

/** Entry: first active project's Overview, or project creation when none exists. */
export default async function Home() {
  const projects = await listProjects();
  if (projects.length === 0) redirect("/projects/new");
  redirect(`/p/${projects[0].slug}`);
}
