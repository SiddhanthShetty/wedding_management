# Invitations: one link per family

**Pages:** **Guests** (`/guests/simple`, one page, no tabs) for the couple; `/i/<code>` for each family.
The old People (`/guests`) and Messages (`/messages`) pages redirect here.
**Migration:** `supabase/migrations/20261120100000_family_invitations.sql` (additive).

The couple's invitation site (the `wedding_invitation` repository) now lives inside this app. Families get
one link that never changes, open the invitation in the site's own design (emblem, temple-door cover,
music, family lines) and reply once for the whole family. The invitation studio, the Invitations page and
the per-person guest links are gone.

## For the couple: the Guest desk

- **Add families.** One row per family, with three boxes: **Family name** (how they're greeted: "Dear
  Rao family"), **WhatsApp number** (optional) and **Most guests** (optional, 1–20). "Add another family"
  adds rows (up to 50 at once). Choose the events they're invited to and whose side they're on.
  Each box is checked in the browser and again on the server, and problems show under the box:
  a name needs 2–120 characters with letters and no < or >; a phone must be a 10-digit Indian mobile
  (saved as +91 98765 43210, the box shows "Saved as …") or + and a country code; most guests is a whole
  number from 1 to 20; a name already on the list, or repeated in another row, is refused. All or
  nothing: if any box has a problem, nothing is added and everything typed stays. Each family also gets
  one contact person, named after the family, so messages and stays have someone to attach to.
- **Import from a sheet** (button on Add families): a whole guest list from Excel, CSV, Google Drive or
  Sheets, each family with its own side, events and link. See [family-import.md](family-import.md).
- **When to send** (folded at the top): suggested dates counted back from the wedding date (invite 8
  weeks before, reminder 4, last call 2, an update 3 days before), each linking to the right place.
- **Each row:** Invite (opens WhatsApp with the message and link; records "sent by you" in Messages),
  Remind (families who haven't replied), Copy link, and under More: change events and most guests, record a
  reply that came by phone, make a new link (the old one stops working), **Family details and people**,
  and **Delete family**.
- **Family details and people:** the family's name, WhatsApp number, side, address and private notes, and
  the people in it (name, phone, food, allergies, help they need), each with Edit and Delete. Add names only
  when needed: Stays & travel assigns rooms and pickups to people.
- **Send an update:** pick an event and "Families coming" or "Everyone invited", write the message once
  (`{family}` and `{link}` are filled in), then tap WhatsApp per family. Each send is recorded and shows on
  the family's row ("update 7 Dec"), at most once a day per family and event.
- **Delete family** (after a confirmation) permanently deletes the family and everyone in it, with their
  reply, link, events and message records. Nothing is deleted while someone has a room or an upcoming ride
  booked, or the family has files attached; the message says what to cancel first. A deleted family is gone
  from the People tab too: both tabs read the same families and people, and changes on either refresh both.
  Families whose link was turned off with the earlier "Remove from list" stay listed, marked "Link turned
  off", with **Turn their link back on**.
- **Counts:** families invited / replied / not yet / guests coming; per event, people coming, families not
  coming, families yet to reply. **Download CSV** exports families and replies (formulas defused).
- Families added before this change have no link yet: tap **Make their link**. Their events were copied from
  the per-person invitations they had (the migration's backfill).

## Guests → Invitation: preview and wording

- **Preview:** "See it as" any family (or a sample family with every event), at phone or computer
  width. It's the family's own invitation page in preview mode, shown in a frame from this app only
  (`/invitation-preview`, sign-in required): the reply form never sends, and missing lines are shown.
  "Still to fill in" lists what's empty, with links to fix it.
- **Wording** (owners and co-owners only, enforced in the database): names and place, family lines,
  event notes, Good to know, reply-by date and contact, and the music (one of the two included tracks).
  **Save draft** shows it in the preview only; **Publish to families** makes it what every family link
  shows. Every published version is kept; **Put in draft** brings an old one back to check and publish.
  **Discard draft** goes back to what families see. If a partner saved in the meantime, nothing is
  overwritten and you're asked to reload. Events (dates, venues, maps) stay in Plan → Functions.
- Until the first publish, family links use `src/config/invitation.ts`, which is also the first draft.
- Migration `20261123100000_invitation_settings.sql` (additive): tables `invitation_settings` and
  `invitation_settings_history`, functions to save, publish, discard and restore, and
  `get_family_invitation` also returns the published wording. Apply it before deploying this code.

## For the family: `/i/<code>`

The invitation site's page, greeting the family by name only: the family's phone number and guest
limit are never shown, and the page is never sent who replied before or their phone. The events are read from **Plan → Functions** (date, time, venue, map link,
dress code) and only the events this family is invited to. Wording, family lines, notes and music are edited
in Guests → Invitation (published version only). The reply form asks: name, phone, coming or not, how many (a list that stops at
the family's limit, without stating it), which events, food choice and notes, a message. Anyone in the family can reply, from any phone; the
latest reply counts and every version is kept in `family_reply_history`.

English only for now (as on the invitation site). The music is the invitation site's own track, "A Sacred
Carnatic Wedding Melody" by NirvanaSutra Music (credited in the footer). It is marked "All rights reserved"
and permission to use it hasn't been confirmed; if they say no, switch `music` in `src/config/invitation.ts`
to the original Hamsadhwani piece (`/audio/hamsadhwani.mp3`), which is already included.

## Elsewhere

- **Catering:** food counts and each meal service come from family replies (migration
  `20261121100000_catering_from_family_replies.sql`): families invited, people coming, each coming
  family's food choice, and families' food notes (for the couple and guest editors only). People coming
  count as adult meals unless adult and child counts are entered by hand. Saved final counts never change.
- **Home:** reply progress per event, and "X families · Y of Z replied · N guests coming".
- **Messages records:** every Invite, Remind and update is recorded against the family's contact person.
- Old `/guest#…` links show "This invitation link has changed". `/invitations`, `/guests` and `/messages`
  redirect to the Guests page.

## Security and data

- Link codes are 12 random characters (about 70 bits) and are stored, so the same link can be sent again.
  Members who can see the guest list can see them. Anyone holding a family's link can open it, as on the
  invitation site; make a new link if one reaches the wrong people.
- The guest side uses the publishable key only, through `get_family_invitation` and `submit_family_reply`,
  which check the code and return only that family's name, limit, events and reply. Both are rate-limited
  with the existing per-address limiter. Tables have RLS with read for guest-list readers and no direct
  writes; changes go through functions that check guest-edit permission.
- `/i/*` pages send `no-store`, `no-referrer` and `noindex`.

## Database impact (`20261120100000_family_invitations.sql`)

Additive. `guest_households` gains `invite_code`, `invite_max_guests`, `invite_removed_at`. New tables
`family_function_invites`, `family_replies`, `family_reply_history`. Backfill: each family is invited to
the active functions its people are invited to today. Per-person invitations, replies, links, proxies,
invitation designs and media stay in place, unused, until a later migration removes them with approval.

## Database impact (`20261121100000_catering_from_family_replies.sql`)

Functions only: a new `get_catering_family_counts`, and `get_catering_dietary_summary`,
`get_catering_allergy_details` and `capture_catering_count_snapshot` replaced with the same signatures and
permission checks, reading family replies. No table or row changes. Apply it before deploying this code.

## Checks

Database: `tests/family-invitations-db.test.ts`. Rules and paste: `tests/family-invites-rules.test.ts`.
Actions: `tests/family-invites-actions.test.ts`. Signed-in journey (staging only):
`tests/signed-in.spec.ts`, "guest desk: …".
