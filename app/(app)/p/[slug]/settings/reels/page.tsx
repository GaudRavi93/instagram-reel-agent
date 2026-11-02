import { ReelsList } from "@/components/settings/reels-list";
import { getProject, listBoard } from "@/lib/data";

/** B8a — every rendered Reel with status, duration and stats; expired ones show the "video deleted" marker. */
export default async function ReelsSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = (await getProject(slug))!;
  const topics = await listBoard(project.id);
  const reels = topics.filter((t) => ["rendered", "scheduled", "publishing", "published", "expired"].includes(t.status) || t.video_url);
  return <ReelsList slug={slug} reels={reels} />;
}
