import { GeneralForm, type IgConnectResult } from "@/components/settings/general-form";
import { getProject, listThemes } from "@/lib/data";
import { connectConfig } from "@/lib/instagram";

export default async function SettingsGeneralPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ ig?: string; user?: string; msg?: string }> }) {
  const { slug } = await params;
  const q = await searchParams;
  const [project, themes] = await Promise.all([getProject(slug), listThemes()]);
  const igResult: IgConnectResult = q.ig === "connected" ? { kind: "connected", user: q.user ?? "" } : q.ig === "error" ? { kind: "error", message: q.msg ?? "unknown error" } : null;
  return <GeneralForm project={project!} themes={themes} igConfig={connectConfig()} igResult={igResult} />;
}
