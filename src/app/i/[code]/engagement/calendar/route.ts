import { NextResponse } from "next/server";
import { coupleNames } from "@/config/invitation";
import { getFamilyEngagementInvitation } from "@/lib/family-invites/public";
import { engagementIcs } from "@/lib/invite/engagement";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" };

/** "Add to calendar" on the engagement card: the engagement as an .ics event, from Plan → Functions. */
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const invitation = await getFamilyEngagementInvitation(code);
  const event = invitation?.functions[0];
  if (!invitation || !event?.date) return new NextResponse("Not found", { status: 404, headers });
  const ics = engagementIcs({ uid: `engagement-${event.id}@wedding-desk`, title: `${coupleNames} · Engagement`, date: event.date, start: event.start_time, end: event.end_time, timeZone: invitation.wedding.timezone, venue: event.venue, mapUrl: event.map_url });
  return new NextResponse(ics, { headers: { ...headers, "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="engagement.ics"' } });
}
