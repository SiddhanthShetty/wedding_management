import { z } from "zod";
import "../i/[code]/engagement/engagement.css";
import { engagementFontVariables } from "../i/[code]/engagement/fonts";
import { requireCurrentWorkspace } from "@/lib/auth/access";
import { invitationConfig } from "@/config/invitation";
import { getInvitationPreview } from "@/lib/data/invitation-preview";
import { SAMPLE_FAMILY } from "@/lib/family-invites/preview";
import { parseOccasion } from "@/lib/family-invites/rules";
import { EngagementCard } from "@/components/invite/EngagementCard";
import { InvitationView } from "@/components/invite/InvitationView";

/**
 * A family's invitation (or engagement card) exactly as their link shows it, in preview mode: a
 * banner, hints where lines are missing, and a reply form that is never sent.
 * `?family=<id>` or the sample family; `?occasion=engagement` for the engagement card.
 */
export default async function InvitationPreviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const workspace = await requireCurrentWorkspace("guests");
  const params = await searchParams;
  const family = z.uuid().safeParse(params.family);
  const occasion = parseOccasion(params.occasion);
  const preview = await getInvitationPreview(workspace.wedding.id, family.success ? family.data : SAMPLE_FAMILY, occasion);
  // "preview" isn't a valid link code, so even a reply sent by mistake would be refused.
  if (occasion === "engagement") {
    const event = preview.invitation.functions[0];
    if (!event) return <p style={{ padding: 24, fontFamily: "system-ui" }}>{preview.invitation.family} isn&apos;t invited to the engagement yet. Choose it under More → Events and guests.</p>;
    return <EngagementCard code="preview" preview family={preview.invitation.family} maxGuests={preview.invitation.max_guests} bride={preview.config.brideName} groom={preview.config.groomName}
      event={{ date: event.date, start: event.start_time, venue: event.venue, mapUrl: event.map_url }} saved={preview.engagementReply}
      music={{ src: invitationConfig.music.src, title: invitationConfig.music.title }} fontClass={engagementFontVariables} />;
  }
  return <InvitationView code="preview" invitation={preview.invitation} config={preview.config} preview draft={preview.editor.status === "unpublished" || preview.editor.status === "changes"} />;
}
