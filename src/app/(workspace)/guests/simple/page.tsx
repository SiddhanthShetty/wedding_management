import { GuestDesk } from "@/components/guest-desk";
import { OldEngagementReplies } from "@/components/old-engagement-replies";
import { requireCurrentWorkspace } from "@/lib/auth/access";
import { generalLinkTotals, getInviteDesk, getOldEngagementReplies } from "@/lib/data/family-invites";
import { parseOccasion } from "@/lib/family-invites/rules";

/** Invitations: add families, send each its link on WhatsApp, and see who has replied, per occasion. */
export default async function GuestDeskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const workspace = await requireCurrentWorkspace("guests");
  const occasion = parseOccasion((await searchParams).occasion);
  const desk = await getInviteDesk(workspace.wedding.id, occasion);
  // The engagement site's general-link replies (its replies page) count here too, until matched to a family.
  const general = occasion === "engagement" ? await getOldEngagementReplies(workspace.wedding.id).catch(() => []) : [];
  return <>
    <GuestDesk desk={desk} general={occasion === "engagement" ? generalLinkTotals(general) : undefined} />
    {general.length > 0 && <OldEngagementReplies desk={desk} replies={general} />}
  </>;
}
