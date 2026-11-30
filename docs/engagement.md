# The engagement

**Guests see:** the engagement site, `https://sweekruti-siddhanth-engagement.vercel.app` (repository
`engagement-invite`). The plain address is the general invitation; **`/f/<code>`** is one family's personal
invitation, using the same 12-character code as the family's wedding link.
**The couple use:** Guests → **Engagement** (sending and tracking), Guests → Invitation → Engagement (preview),
Catering and Home. The engagement site's own replies page (`/replies.html`, password) keeps working.
**Setting:** `ENGAGEMENT_SITE_URL` (optional; https only) if the site's address ever changes.
**Migrations:** the engagement site's own five (`20261125230049` … `20261127231657`, copied from the live
database), `20261130100000_engagement_occasion.sql` and `20261201100000_engagement_site_links.sql`.

## A family's personal invitation (`/f/<code>`)
The site's card, with "Dear <family>," on the seal cover. The reply form says "Replying for <family>", stops
the guest count at the family's limit (10 if none), and asks **how many of you are veg** (the rest are
non-veg). The reply is saved as the family's engagement reply in the app; anyone in the family can change it
from the link, and every version is kept. The link preview (WhatsApp) never shows the family's name. An
unknown or replaced code shows the general invitation. With `?preview=1` nothing is ever sent (the app's
preview uses this). Personal pages send no referrer and aren't indexed; each link can send at most 30 replies
an hour.

## The general link and its replies page
Unchanged for guests: name, phone, coming or not, how many, Veg / Non-veg, saved by phone number. In the app,
Guests → Engagement shows these replies under **Replies from the general link** and counts the ones not yet
matched to a family in "Guests coming", catering and Home. **Match to this family** (suggested by phone)
saves the reply as that family's engagement reply, so it's counted once, with the family; **Undo match**
reverses it. The replies page lists every reply: family replies (from a personal link or added in the app)
and general-link replies (marked "matched" when they've been matched), with totals that count each once.

## For the couple in the app
- Invite families to the engagement on Guests → Engagement (a function counts as the engagement when its type
  or name mentions it). Each tab lists only its own events under "Invite them to" and "Invited to": the
  Engagement tab only the engagement, the Wedding tab every other event. Changing a family's events on one
  tab keeps its invitations for the other.
- Guests → Engagement: Invite, Remind, Copy link and Send an update use the site's `/f/<code>` link; sends
  are recorded apart from the wedding's. "Record their reply" asks how many are coming and how many are veg.
- Guests → Invitation → Engagement shows the engagement site itself, opened as the chosen family, in preview
  mode (the site allows only this app to show it in a frame).
- Old app links (`/i/<code>/engagement`) forward to the site's `/f/<code>`.
- The card's date, time and venue are written on the site itself; Plan → Functions holds the engagement's
  details for updates, reminders and catering, so keep the two the same.

## Security and data
- The site uses the publishable key only. `get_family_engagement_invitation` and
  `submit_family_engagement_reply` are callable by anyone with a code (not by signed-in members directly),
  check the code, and return only the family's name, limit, engagement event and engagement reply.
- The general link's replies belong to the wedding set in `engagement_rsvp_settings.wedding_id`; only that
  wedding's guest-list readers see them in the app, and only guest editors can match them.

## Database impact (`20261201100000_engagement_site_links.sql`)
Additive: `engagement_rsvp_settings.wedding_id` (set to the wedding with the engagement),
`engagement_rsvps.matched_household_id` / `matched_at`, a private `family_link_attempts` table (kept a day),
`match_old_engagement_reply`, and replaced `get_old_engagement_replies`, `submit_family_engagement_reply`
(hourly limit), `engagement_rsvp_list` (also lists family replies), and the catering counts (general-link
replies included for the engagement). No reply is deleted.

## Checks
`tests/engagement-db.test.ts` (database and access), `tests/engagement-rules.test.ts` (links, messages, reply
rules, food counts, preview checklist).
