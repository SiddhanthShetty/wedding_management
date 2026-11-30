# Import families from a sheet

**Page:** Guests → Add families → **Import from a sheet** (`/guests/import`). The couple and members who
can change guests only; checked on the server and again in the database.
**Downloads:** `/guests/import/template` (the template), `/guests/links` (every family's links, Excel or
`?format=csv`; also "Download links" on the Families list).
**Migration:** `supabase/migrations/20261202100000_family_import.sql` (additive).

## The sheet
One heading row, then one row per family. Headings are matched without case or punctuation; any can be
changed when importing.

| Heading | Required | What goes in it |
|---|---|---|
| Family name | Yes | How they're greeted. 2–120 characters, each family once (Name, Family, Guest also match). |
| WhatsApp | To send | 10-digit Indian mobile, or + and the country code (Phone, Mobile also match). Format as Text in Excel. |
| Most guests | No | 1–20; blank means no limit (Total, Guests, Pax also match). |
| Side | No | The couple's first names or Both; blank uses the side chosen when importing. |
| One column per event | Y under at least one | Headed with the event's name from Plan → Functions. Y / Yes / ✓ / a number above 0 = invited. |
| Group, Address, Notes | No | Group and notes go in the family's private notes. |

No total rows (a row saying TOTAL, SUBTOTAL or GRAND TOTAL is skipped), merged cells or blank rows in
between. Other columns can be ticked to keep in the notes as "Heading: value". An event can also be set to
"Everyone in the sheet" instead of a column. Up to 1,000 rows are read and 300 families imported at once.

## Steps
1. Choose an Excel or CSV file (up to 5 MB), a Google Drive file, or a table already in Sheets. The file
   is read on the server (same checks as Sheets) and not stored.
2. Match the columns (guessed from the headings).
3. Check: every row is Ready, Skipped (total rows; names already on the list) or Fix this, with the
   reason. Only Ready rows are imported.
4. Import: one transaction. Each family gets its contact person, events, side, limit, notes and a
   12-character code, so `/i/<code>` and the engagement site's `/f/<code>` work at once. Nothing is sent.
   A file imported before (same SHA-256 fingerprint) asks before importing again; families already on
   the list are left out either way.

## Database impact
Additive: `family_imports` (who imported, when, file name, fingerprint, count; readable by guest-list
readers, written only by the function) and `import_families(...)`. No existing row changes.

## Checks
`tests/family-import.test.ts` (matching, row checks, server re-check, links table),
`tests/family-import-db.test.ts` (saving, repeats, refusals, access).
