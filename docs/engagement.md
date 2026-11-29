# The engagement in the app

**Pages:** each family's engagement card at `/i/<code>/engagement` (the same code as their wedding
link); Guests → **Engagement / Wedding** switch; Guests → Invitation → Engagement preview.
**Migrations:** `20261125230049` … `20261127231657` (the old engagement site's, copied from the live
database so the repo matches it) and `20261130100000_engagement_occasion.sql` (new).

## For the couple
- **Invite families to the engagement:** a function counts as the engagement when its type or name
  mentions it (Engagement, Ring ceremony, Nischay, Sakharpuda). Tick it for a family under More → Events
  and guests (both occasions' events are always listed there, so saving never drops the other's).
- **Guests → Engagement:** the same families list, counts, Invite / Remind / Copy link, Send an update and
  "Record their reply", for the engagement only. Invite sends the engagement card link with its own
  WhatsApp wording; sends are recorded apart from the wedding's.
- **Replies from the old link:** shown on the Engagement view until matched; "Save as their reply" saves
  one as a family's engagement reply (suggested by phone number). The old site's tables aren't changed.
- **Catering:** a meal for the Engagement function counts the families' engagement replies, with
  veg / non-veg from their counts. **Home** shows both occasions' events; its totals follow the next one.
- **Preview:** Guests → Invitation → Engagement shows any family's card; the reply form never sends.
  "Still to fill in" lists what the card is missing (date, start time, venue, map link).

## For the family: `/i/<code>/engagement`
The engagement site's card, rebuilt in the app: the gold seal cover with "Dear <family>," and "Tap to open
· with music", the animated card, petals, music (the invitation's own track), Open in Maps, **Add to
calendar** (`/i/<code>/engagement/calendar`, an .ics made from the function; three hours long when the end
isn't after the start) and the reply: name, phone, coming or not, how many (up to the family's limit,
default 10), **how many of them are veg** (non-veg is the rest), a message. Anyone in the family can change
the reply from the link; every version is kept.
The date, time and venue come from **Plan → Functions**: the venue's name is printed, then the text after
its first comma as the address line. Names, music and the card's wording are fixed (from
`src/config/invitation.ts`). Fonts are self-hosted, so guests' browsers contact no one else.

## Security and data
- Same as the wedding link: 12-character codes, the publishable key only, rate-limited reads and replies,
  `no-store` / `no-referrer` / `noindex` on `/i/*`. `get_family_engagement_invitation` and
  `submit_family_engagement_reply` are callable by family links only (anon), check the code, and return
  only the family's name, limit, engagement event and engagement reply.
- `record_family_engagement_reply` and `get_old_engagement_replies` need guest edit access.

## Database impact (`20261130100000_engagement_occasion.sql`)
- `family_replies` / `family_reply_history` gain `occasion` (existing rows: wedding) and `veg_count` /
  `nonveg_count`; a family has one reply per occasion (primary key + occasion).
- Existing wedding replies that listed the engagement are split: an engagement reply is saved with the same
  answers, and the engagement is taken off the wedding reply (a wedding reply that listed only the
  engagement is then removed; its answers live on in the engagement reply and the history).
- The wedding link shows and accepts wedding events only; catering reads the reply for the meal's own
  occasion; the desk's function list says each function's occasion.

## After 10 December (not done yet)
Redirect the old address (sweekruti-siddhanth-engagement.vercel.app) to the app, then, with approval, retire
the old site's replies page, its password function and tables.

## Checks
`tests/engagement-db.test.ts` (database and access), `tests/engagement-rules.test.ts` (rules, card words,
calendar file, preview). The test databases load pgcrypto, as on Supabase.
