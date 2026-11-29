import type { Metadata } from "next";
import "./engagement.css";
import { engagementFontVariables } from "./fonts";
import { coupleNames, invitationConfig } from "@/config/invitation";
import { EngagementCard } from "@/components/invite/EngagementCard";
import { InvitationNotFound } from "@/components/invite/InvitationView";
import { getFamilyEngagementInvitation } from "@/lib/family-invites/public";

// What WhatsApp shows when the link is shared: the seal on maroon. Never the family's name.
export const metadata: Metadata = {
  title: `${coupleNames} · Engagement`,
  description: "Your invitation to our engagement ceremony, with the date, venue and a place to reply.",
  openGraph: { title: `${coupleNames} · Engagement Ceremony`, description: "Your invitation, with the date, venue and a place to reply.", images: [{ url: "/engagement/preview.jpg", width: 1080, height: 1080, alt: "Gold wax seal with the SS monogram on a maroon background" }], type: "website" },
  twitter: { card: "summary_large_image" },
};

/** A family's engagement card: the same code as their wedding link, with /engagement. */
export default async function FamilyEngagementPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const invitation = await getFamilyEngagementInvitation(code);
  if (!invitation) return <InvitationNotFound />;
  const event = invitation.functions[0]!;
  return <EngagementCard code={code} family={invitation.family} maxGuests={invitation.max_guests} bride={invitationConfig.brideName} groom={invitationConfig.groomName}
    event={{ date: event.date, start: event.start_time, venue: event.venue, mapUrl: event.map_url }} saved={invitation.reply}
    music={{ src: invitationConfig.music.src, title: invitationConfig.music.title }} fontClass={engagementFontVariables} />;
}
