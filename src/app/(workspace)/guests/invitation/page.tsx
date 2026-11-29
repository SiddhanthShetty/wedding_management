import { z } from "zod";
import { requireCurrentWorkspace } from "@/lib/auth/access";
import { getInvitationPreview } from "@/lib/data/invitation-preview";
import { SAMPLE_FAMILY } from "@/lib/family-invites/preview";
import { engagementSiteFrom, parseOccasion } from "@/lib/family-invites/rules";
import { PageHeading } from "@/components/ui";
import { InvitationPreviewPanel } from "@/components/invitation-preview";
import { InvitationEditor } from "@/components/invitation-editor";

export default async function GuestInvitationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const workspace = await requireCurrentWorkspace("guests");
  const params = await searchParams;
  const family = z.uuid().safeParse(params.family);
  const occasion = parseOccasion(params.occasion);
  const preview = await getInvitationPreview(workspace.wedding.id, family.success ? family.data : SAMPLE_FAMILY, occasion);
  return <>
    <PageHeading title="Invitation" description="What each family sees when they open their link." />
    <InvitationPreviewPanel occasion={occasion} engagementSite={engagementSiteFrom(process.env.ENGAGEMENT_SITE_URL)} families={preview.families} selected={preview.selected} checklist={preview.checklist} canSeeFunctions={preview.canSeeFunctions} eventCount={preview.invitation.functions.length}
      draftVersion={preview.editor.draftUpdatedAt}
      // The engagement card's words are fixed; its date, time and venue come from Plan → Functions.
      editor={occasion === "wedding" ? <InvitationEditor weddingId={workspace.wedding.id} state={preview.editor} /> : undefined} />
  </>;
}
