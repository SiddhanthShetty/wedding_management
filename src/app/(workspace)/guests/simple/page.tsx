import { GuestDesk } from "@/components/guest-desk";
import { OldEngagementReplies } from "@/components/old-engagement-replies";
import { requireCurrentWorkspace } from "@/lib/auth/access";
import { getInviteDesk, getOldEngagementReplies } from "@/lib/data/family-invites";
import { parseOccasion } from "@/lib/family-invites/rules";

/** Invitations: add families, send each its link on WhatsApp, and see who has replied, per occasion. */
export default async function GuestDeskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const workspace = await requireCurrentWorkspace("guests");
  const occasion = parseOccasion((await searchParams).occasion);
  const desk = await getInviteDesk(workspace.wedding.id, occasion);
  // Replies left on the old engagement site, until each is matched to a family.
  const old = occasion === "engagement" && desk.canEdit ? await getOldEngagementReplies(workspace.wedding.id).catch(() => []) : [];
  return <>
    <GuestDesk desk={desk} />
    {old.length > 0 && <OldEngagementReplies desk={desk} replies={old} />}
  </>;
}
