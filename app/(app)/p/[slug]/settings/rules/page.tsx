import { RulesForm } from "@/components/settings/rules-form";
import { getProject } from "@/lib/data";

export default async function SettingsRulesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = (await getProject(slug))!;
  return <RulesForm project={project} />;
}
