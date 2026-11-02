import { notFound } from "next/navigation";
import { getProject } from "@/lib/data";

export default async function ProjectLayout({ params, children }: { params: Promise<{ slug: string }>; children: React.ReactNode }) {
  const { slug } = await params;
  const project = await getProject(slug);
  if (!project) notFound();
  return <>{children}</>;
}
