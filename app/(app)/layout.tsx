import { isAdmin, listProjects } from "@/lib/data";
import { currentUser } from "@/lib/supabase/server";
import { ProjectProvider } from "@/components/shell/project-context";
import { SidebarSlot } from "@/components/shell/sidebar-slot";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [user, projects, admin] = await Promise.all([currentUser(), listProjects(), isAdmin()]);
  return (
    <ProjectProvider projects={projects}>
      <div className="flex min-h-screen max-md:flex-col">
        <SidebarSlot projects={projects} userEmail={user?.email ?? "operator"} admin={admin} />
        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </ProjectProvider>
  );
}
