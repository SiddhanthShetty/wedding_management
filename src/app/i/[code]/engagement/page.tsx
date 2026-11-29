import { redirect } from "next/navigation";
import { InvitationNotFound } from "@/components/invite/InvitationView";
import { CODE_PATTERN, engagementSiteFrom } from "@/lib/family-invites/rules";

/**
 * The engagement card lives on the engagement site (one design); links made here before it moved
 * forward there, to the same family's card.
 */
export default async function FamilyEngagementPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!CODE_PATTERN.test(code)) return <InvitationNotFound />;
  redirect(`${engagementSiteFrom(process.env.ENGAGEMENT_SITE_URL)}/f/${code}`);
}
