import { redirect } from "next/navigation";
import { actor } from "../../lib/auth";
import { canUseVideoEditor } from "../../lib/video-editor/access";
import { VideoEditor } from "../components/video-editor";
import { EditorInstall } from "../components/video-editor/install";
export const dynamic = "force-dynamic";
export default async function EditorApp({
  searchParams,
}: {
  searchParams: Promise<{ capture?: string }>;
}) {
  const user = await actor().catch(() => null);
  if (!user) redirect("/?view=video-editor");
  if (!canUseVideoEditor(user)) redirect("/?view=account");
  const params = await searchParams;
  return (
    <main className="ve-app-page">
      <EditorInstall />
      <VideoEditor
        userId={user.id}
        captureFirst={params.capture === "1"}
        standalone
      />
    </main>
  );
}
