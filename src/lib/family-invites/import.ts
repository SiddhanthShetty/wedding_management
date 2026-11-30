/**
 * Importing families from a spreadsheet (Guests → Import from a sheet). Pure functions shared by the
 * browser (matching columns, the preview) and the server (checking again before saving).
 *
 * The sheet: one heading row, then one row per family. Family name is required; WhatsApp, Most
 * guests, Side, Group, Address and Notes are optional; each event has its own column, with Y for
 * invited. Any other column can be kept in the family's notes.
 */
import { z } from "zod";
import { familyNameKey, guestsProblem, MAX_FAMILY_NAME, nameProblem, phoneProblem, tidyPhone } from "@/lib/planning/family-entries";

export const MAX_IMPORT_FAMILIES = 300;
export const MAX_IMPORT_ROWS = 1000;

export type Side = "couple_one" | "couple_two" | "shared" | "unknown";
export const SIDES: readonly Side[] = ["couple_one", "couple_two", "shared", "unknown"];
export type SideNames = { couple_one: string; couple_two: string };

/** A sheet as read from the file: its headings, then each row's cells as text with its row number in the file. */
export type ImportGrid = { headings: string[]; rows: Array<{ line: number; cells: string[] }> };
export type ImportEvent = { id: string; name: string };

/** Where each field comes from: a column number, or null. */
export type ImportMapping = {
  name: number | null;
  phone: number | null;
  guests: number | null;
  side: number | null;
  group: number | null;
  address: number | null;
  /** Columns kept in the family's private notes, as "Heading: value". */
  notes: number[];
  /** Per event: a column (Y = invited), "all" (every family), or null (nobody). */
  events: Record<string, number | "all" | null>;
  /** The side for families with no side given. */
  defaultSide: Side;
};

/** A family ready to save. */
export type ImportFamily = { name: string; phone: string; maxGuests: number | null; side: Side; functionIds: string[]; address: string; notes: string };
export type ImportRow = { line: number; name: string; status: "ready" | "skipped" | "problem"; messages: string[]; family?: ImportFamily };

export const FIELD_LABELS = { name: "Family name", phone: "WhatsApp", guests: "Most guests", side: "Side", group: "Group", address: "Address" } as const;
export type MappedField = keyof typeof FIELD_LABELS;
const FIELDS = Object.keys(FIELD_LABELS) as MappedField[];

/** Headings matched to each field, compared without case, spaces or punctuation. */
const ALIASES: Record<MappedField, string[]> = {
  name: ["family name", "family", "name", "guest name", "guest", "household", "invitee"],
  phone: ["whatsapp", "whatsapp number", "phone", "phone number", "mobile", "mobile number", "contact", "contact number", "number"],
  guests: ["most guests", "max guests", "guests", "total", "count", "pax", "people", "headcount"],
  side: ["side", "family side", "whose side"],
  group: ["group", "category", "relation", "circle"],
  address: ["address", "home address"],
};
const NOTE_HEADINGS = ["notes", "note", "remarks", "comments", "comment"];

const norm = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const cellAt = (cells: string[], index: number | null | undefined) => (index === null || index === undefined ? "" : (cells[index] ?? "").trim());
const TOTAL_ROW = /^(sub\s*-?\s*total|grand\s*total|total|totals)$/i;

/** First guess at the matching, from the headings. Columns left over are kept in the notes. */
export function guessMapping(headings: string[], events: ImportEvent[]): ImportMapping {
  const keys = headings.map(norm);
  const used = new Set<number>();
  const take = (aliases: string[]) => {
    for (const alias of aliases) {
      const index = keys.findIndex((key, i) => key === alias && !used.has(i));
      if (index >= 0) { used.add(index); return index; }
    }
    return null;
  };
  const mapping: ImportMapping = { name: null, phone: null, guests: null, side: null, group: null, address: null, notes: [], events: {}, defaultSide: "unknown" };
  for (const field of FIELDS) mapping[field] = take(ALIASES[field]);
  for (const event of events) {
    const index = keys.findIndex((key, i) => key === norm(event.name) && !used.has(i));
    mapping.events[event.id] = index >= 0 ? index : null;
    if (index >= 0) used.add(index);
  }
  mapping.notes = keys.flatMap((key, index) => (!used.has(index) && key ? [index] : []));
  // Notes columns first, so a "Notes" heading reads first in the family's notes.
  mapping.notes.sort((a, b) => Number(!NOTE_HEADINGS.includes(keys[a]!)) - Number(!NOTE_HEADINGS.includes(keys[b]!)) || a - b);
  return mapping;
}

/** "Siddhanth", "Sweekruti", "Both"… → a side, or null when the value isn't one of them. Blank → the default. */
export function sideOf(value: string, names: SideNames, fallback: Side): Side | null {
  const key = norm(value);
  if (!key) return fallback;
  const matches = (name: string) => { const full = norm(name); return Boolean(full) && (key === full || key === full.split(" ")[0] || key === `${full.split(" ")[0]} s side` || key === `${full.split(" ")[0]} side`); };
  if (matches(names.couple_one)) return "couple_one";
  if (matches(names.couple_two)) return "couple_two";
  if (["both", "both sides", "shared", "common", "mutual"].includes(key)) return "shared";
  if (["not sure", "unknown", "unsure"].includes(key)) return "unknown";
  return null;
}

/** Y / Yes / ✓ / a number above 0 → invited; blank / N / No / 0 → not; anything else → null. */
export function invitedValue(value: string): boolean | null {
  const key = value.trim().toLocaleLowerCase();
  if (!key || ["n", "no", "0", "false", "-", "–", "not invited"].includes(key)) return false;
  if (["y", "yes", "true", "✓", "✔", "x", "invited"].includes(key)) return true;
  if (/^\d+(\.\d+)?$/.test(key)) return Number(key) > 0;
  return null;
}

/** The problems with one family, in plain words (the same checks run on the server before saving). */
export function familyProblems(family: Pick<ImportFamily, "name" | "phone" | "maxGuests" | "functionIds" | "address" | "notes">): string[] {
  const problems: string[] = [];
  const name = nameProblem(family.name);
  if (name) problems.push(name);
  const phone = phoneProblem(family.phone);
  if (phone) problems.push(`WhatsApp: ${phone}`);
  if (family.maxGuests !== null) { const guests = guestsProblem(String(family.maxGuests)); if (guests) problems.push(`Most guests: ${guests}`); }
  if (!family.functionIds.length) problems.push("Not invited to any event: put Y under at least one event, or choose events for everyone.");
  if (family.address.length > 1200) problems.push("The address is too long (up to 1,200 characters).");
  if (family.notes.length > 4000) problems.push("The notes are too long (up to 4,000 characters).");
  return problems;
}

/**
 * Checks every row with the chosen matching. Total rows and families already on the list are
 * skipped; any other problem is listed on its row. Only "ready" rows are imported.
 */
export function checkImport(grid: ImportGrid, mapping: ImportMapping, context: { events: ImportEvent[]; sideNames: SideNames; existingNames: string[] }) {
  const existing = new Set(context.existingNames.map(familyNameKey));
  const seen = new Map<string, number>();
  const sideList = `${context.sideNames.couple_one.split(" ")[0]}, ${context.sideNames.couple_two.split(" ")[0]} or Both`;
  const rows: ImportRow[] = grid.rows.slice(0, MAX_IMPORT_ROWS).map(({ line, cells }) => {
    const name = cellAt(cells, mapping.name).replace(/\s+/g, " ");
    if (cells.some((cell) => TOTAL_ROW.test(cell.trim())) && (!name || TOTAL_ROW.test(name))) return { line, name, status: "skipped", messages: ["A total row."] };
    if (!name) return { line, name, status: "problem", messages: ["No family name."] };
    const messages: string[] = [];
    const phone = tidyPhone(cellAt(cells, mapping.phone));
    const guestsText = cellAt(cells, mapping.guests).replace(/\.0+$/, "");
    const guestsIssue = guestsProblem(guestsText);
    const side = sideOf(cellAt(cells, mapping.side), context.sideNames, mapping.defaultSide);
    if (side === null) messages.push(`Side: use ${sideList}, or leave it blank.`);
    const functionIds: string[] = [];
    for (const event of context.events) {
      const source = mapping.events[event.id];
      if (source === "all") { functionIds.push(event.id); continue; }
      if (source === null || source === undefined) continue;
      const value = cellAt(cells, source);
      const invited = invitedValue(value);
      if (invited === null) messages.push(`“${value.slice(0, 40)}” under ${grid.headings[source] || event.name}: use Y, or leave it blank.`);
      else if (invited) functionIds.push(event.id);
    }
    const notes = [
      ...(mapping.group !== null && cellAt(cells, mapping.group) ? [`Group: ${cellAt(cells, mapping.group)}`] : []),
      ...mapping.notes.flatMap((index) => {
        const value = cellAt(cells, index);
        if (!value) return [];
        const heading = grid.headings[index] ?? "";
        return [NOTE_HEADINGS.includes(norm(heading)) || !heading ? value : `${heading}: ${value}`];
      }),
    ].join(" · ");
    const family: ImportFamily = { name, phone, maxGuests: guestsText && !guestsIssue ? Number(guestsText) : null, side: side ?? "unknown", functionIds, address: cellAt(cells, mapping.address), notes };
    for (const problem of familyProblems(family)) if (!messages.includes(problem)) messages.push(problem);
    if (guestsIssue) messages.push(`Most guests: ${guestsIssue}`);
    const key = familyNameKey(name);
    if (!nameProblem(name)) {
      if (existing.has(key)) return { line, name, status: "skipped", messages: ["Already on your list."] };
      const earlier = seen.get(key);
      if (earlier !== undefined) messages.push(`The same name as row ${earlier}. Give one of them a different name.`);
      else seen.set(key, line);
    }
    return messages.length ? { line, name, status: "problem", messages } : { line, name, status: "ready", messages: [], family };
  });
  const ready = rows.filter((row) => row.status === "ready");
  return {
    rows,
    families: ready.map((row) => row.family!),
    counts: { ready: ready.length, skipped: rows.filter((row) => row.status === "skipped").length, problems: rows.filter((row) => row.status === "problem").length },
    tooMany: ready.length > MAX_IMPORT_FAMILIES,
    truncated: grid.rows.length > MAX_IMPORT_ROWS,
  };
}

/** What the server accepts: the checked families, checked again in full. */
export const importRequestSchema = z.object({
  weddingId: z.uuid(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  sourceName: z.string().max(255),
  allowRepeat: z.boolean(),
  families: z.array(z.object({
    name: z.string().max(MAX_FAMILY_NAME + 50),
    phone: z.string().max(40),
    maxGuests: z.number().int().nullable(),
    side: z.enum(SIDES as [Side, ...Side[]]),
    functionIds: z.array(z.uuid()).max(50),
    address: z.string().max(1300),
    notes: z.string().max(4100),
  })).min(1, "There are no families ready to import.").max(MAX_IMPORT_FAMILIES, `Import up to ${MAX_IMPORT_FAMILIES} families at a time.`),
});

/** Tidies and re-checks the families on the server; returns the problems by position, or the families. */
export function recheckFamilies(families: ImportFamily[]): { families: ImportFamily[]; problems: Array<{ index: number; messages: string[] }> } {
  const seen = new Set<string>();
  const problems: Array<{ index: number; messages: string[] }> = [];
  const tidy = families.map((family, index) => {
    const next = { ...family, name: family.name.trim().replace(/\s+/g, " "), phone: tidyPhone(family.phone), address: family.address.trim(), notes: family.notes.trim(), functionIds: [...new Set(family.functionIds)] };
    const messages = familyProblems(next);
    const key = familyNameKey(next.name);
    if (seen.has(key)) messages.push("This name is in the list twice.");
    seen.add(key);
    if (messages.length) problems.push({ index, messages });
    return next;
  });
  return { families: tidy, problems };
}

/** The template's headings: the fields, then one column per event, then group, address and notes. */
export function templateHeadings(events: ImportEvent[]): string[] {
  return ["Family name", "WhatsApp", "Most guests", "Side", ...events.map((event) => event.name), "Group", "Address", "Notes"];
}

/** The "How to fill" sheet of the template. */
export function templateHelp(events: ImportEvent[], names: SideNames): string[][] {
  const first = (name: string) => name.split(" ")[0] || name;
  return [
    ["Column", "Required?", "What to write", "Example"],
    ["Family name", "Yes", "How they're greeted (\"Dear …\"). 2–120 characters, each family once.", "Rao family"],
    ["WhatsApp", "Needed to send", "A 10-digit Indian mobile, or + and the country code. Format this column as Text so Excel keeps the number as typed.", "98765 43210"],
    ["Most guests", "No", "A whole number from 1 to 20. Blank: no limit.", "4"],
    ["Side", "No", `${first(names.couple_one)}, ${first(names.couple_two)} or Both. Blank: not sure (or the side you choose when importing).`, first(names.couple_one)],
    ...events.map((event) => [event.name, "Y under at least one event", "Y if they're invited to this event; leave blank if not.", "Y"]),
    ["Group", "No", "Your own grouping; kept in the family's private notes.", "Dad's side"],
    ["Address", "No", "Saved on the family's details.", ""],
    ["Notes", "No", "Private notes, such as stay needs.", "Needs a room"],
    [],
    ["One row per family. No total rows, merged cells or blank rows in between. Other columns are fine: you can keep them in the notes when importing."],
  ];
}

/**
 * The links download: one row per family with its wedding and engagement links (a link only for the
 * occasions the family is invited to, or both when it has no events yet).
 */
export function linksTable(families: Array<{ name: string; phone: string; code: string; occasions: Array<"wedding" | "engagement"> }>, origin: string, engagementSite: string): string[][] {
  const wedding = (code: string) => `${origin.replace(/\/$/, "")}/i/${code}`;
  const engagement = (code: string) => `${engagementSite.replace(/\/$/, "")}/f/${code}`;
  return [
    ["Family name", "WhatsApp", "Engagement link", "Wedding link"],
    ...families.map((family) => {
      const any = family.occasions.length === 0;
      return [family.name, family.phone, any || family.occasions.includes("engagement") ? engagement(family.code) : "", any || family.occasions.includes("wedding") ? wedding(family.code) : ""];
    }),
  ];
}

/** A sheet's rows (as text) → headings (the first filled row) and the rows below it, with their row numbers. */
export function gridFrom(rows: string[][]): ImportGrid {
  const filled = (row: string[]) => row.some((cell) => cell.trim() !== "");
  const head = rows.findIndex(filled);
  if (head < 0) return { headings: [], rows: [] };
  const width = Math.max(...rows.map((row) => { let w = row.length; while (w > 0 && !(row[w - 1] ?? "").trim()) w -= 1; return w; }));
  const pad = (row: string[]) => Array.from({ length: width }, (_, i) => (row[i] ?? "").trim());
  return {
    headings: pad(rows[head]!).map((text) => text.replace(/\s+/g, " ").slice(0, 80)),
    rows: rows.flatMap((row, index) => (index > head && filled(row) ? [{ line: index + 1, cells: pad(row) }] : [])),
  };
}
