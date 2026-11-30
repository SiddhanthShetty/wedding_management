import "server-only";

import { AuthorizationDeniedError, authorizeWeddingOperation } from "@/lib/auth/access";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isDuplicateSubmission } from "@/lib/data/travel";
import { instantToLocalDate } from "@/lib/planning/local-time";
import { deskTotals, engagementSiteFrom, familyRows, functionHeadcounts, newInviteCode, sortFamilies, withoutLink, type DeskFamily, type DeskInvite, type DeskMessage, type DeskReply, type Occasion } from "@/lib/family-invites/rules";
import type { CheckedFamily } from "@/lib/planning/family-entries";
import type { ImportFamily } from "@/lib/family-invites/import";

type FamilyDetailsRecord = { contact_name: string; contact_email: string; family_side: string; address: string; notes: string };
/** A person in a family, for stays, rides and food details. */
export type FamilyPerson = { id: string; household_id: string; full_name: string; phone: string; email: string; meal_preference: string; allergies: string; assistance_needs: string; notes: string; follow_up_owner_user_id: string | null; updated_at: string };
/** A family's own details and the people in it (edited under More → Family details). */
export type FamilyDetails = { contactName: string; contactEmail: string; familySide: string; address: string; notes: string; people: FamilyPerson[] };

/** A rule the planner can fix (shown as written). */
export class FamilyInviteRuleError extends Error { constructor(message: string) { super(message); this.name = "FamilyInviteRuleError"; } }

const canEditGuests = (context: Awaited<ReturnType<typeof authorizeWeddingOperation>>) =>
  context.membership.role === "owner" || context.membership.role === "co_owner" || context.moduleAccess.guests === "edit";

function check(error: { code?: string; message?: string } | null, message: string) {
  if (!error) return;
  if (error.code === "42501") throw new AuthorizationDeniedError();
  // Rule refusals (bad input, or a deletion blocked by stays, rides or files) are written for people.
  if ((error.code === "22023" || error.code === "23514" || error.code === "23503") && error.message) throw new FamilyInviteRuleError(error.message);
  throw new Error(message);
}

async function editor(weddingId: string) {
  const context = await authorizeWeddingOperation(weddingId, "guests", "edit");
  if (!canEditGuests(context)) throw new AuthorizationDeniedError();
  return { context, supabase: await createSupabaseServerClient() };
}

/** Message record keys: the engagement's invites and reminders are kept apart from the wedding's. */
const KINDS: Record<Occasion, Record<string, DeskMessage["kind"]>> = {
  wedding: { "family-invite:": "invite", "family-remind:": "remind", "family-update:": "update" },
  engagement: { "family-eng-invite:": "invite", "family-eng-remind:": "remind", "family-update:": "update" },
};
const dedupePrefix = (occasion: Occasion, kind: "invite" | "remind" | "update") => (kind === "update" ? "family-update" : occasion === "engagement" ? `family-eng-${kind}` : `family-${kind}`);

/**
 * The Guests page for one occasion (the engagement or the wedding): that occasion's events, each
 * family's invitations, reply and sends for it. Every event stays listed in `allFunctions`, and
 * `allInvites` has each family's events for both occasions, so choosing events never drops the other occasion's.
 */
export async function getInviteDesk(weddingId: string, occasion: Occasion = "wedding") {
  const context = await authorizeWeddingOperation(weddingId, "guests", "read");
  const supabase = await createSupabaseServerClient();
  const [families, invites, replies, guests, records, functions, wedding] = await Promise.all([
    supabase.from("guest_households").select("id,name,contact_name,contact_email,contact_phone,family_side,address,notes,invite_code,invite_max_guests,invite_removed_at,created_at").eq("wedding_id", weddingId).order("name"),
    supabase.from("family_function_invites").select("household_id,function_id").eq("wedding_id", weddingId),
    supabase.from("family_replies").select("household_id,attending,guest_count,function_ids,dietary,dietary_notes,veg_count,nonveg_count,message,reply_name,reply_phone,source,updated_at").eq("wedding_id", weddingId).eq("occasion", occasion),
    supabase.from("guests").select("id,household_id,full_name,phone,email,meal_preference,allergies,assistance_needs,notes,follow_up_owner_user_id,created_at,updated_at").eq("wedding_id", weddingId).order("created_at"),
    supabase.from("communication_records").select("guest_id,sent_at,dedupe_key").eq("wedding_id", weddingId).like("dedupe_key", "family-%"),
    supabase.rpc("get_guest_function_references", { p_wedding_id: weddingId }),
    supabase.from("weddings").select("partner_one_display_name,partner_two_display_name").eq("id", weddingId).maybeSingle(),
  ]);
  for (const result of [families, invites, replies, guests, records, functions, wedding]) check(result.error, "Could not load the Guest desk.");
  const householdOf = new Map((guests.data ?? []).map((row) => [String(row.id), String(row.household_id)]));
  const kinds = KINDS[occasion];
  const messages: DeskMessage[] = (records.data ?? []).flatMap((row) => {
    const prefix = Object.keys(kinds).find((key) => String(row.dedupe_key).startsWith(key));
    const household = householdOf.get(String(row.guest_id));
    return prefix && household ? [{ household_id: household, sent_at: row.sent_at as string | null, kind: kinds[prefix]! }] : [];
  });
  const people: Record<string, number> = {};
  for (const household of householdOf.values()) people[household] = (people[household] ?? 0) + 1;
  const familyRecords = (families.data ?? []) as Array<DeskFamily & FamilyDetailsRecord>;
  const details: Record<string, FamilyDetails> = Object.fromEntries(familyRecords.map((family) => [family.id, {
    contactName: family.contact_name, contactEmail: family.contact_email, familySide: family.family_side, address: family.address, notes: family.notes,
    people: ((guests.data ?? []) as FamilyPerson[]).filter((person) => person.household_id === family.id),
  }]));
  const allActive = ((functions.data ?? []) as Array<{ id: string; name: string; function_date: string | null; start_time: string | null; venue_name: string | null; status: string; archived_at: string | null; occasion: Occasion }>)
    .filter((fn) => !fn.archived_at && fn.status !== "cancelled")
    .sort((a, b) => (a.function_date ?? "9999").localeCompare(b.function_date ?? "9999"));
  const active = allActive.filter((fn) => (fn.occasion ?? "wedding") === occasion);
  const occasionIds = new Set(active.map((fn) => fn.id));
  const allInvites: Record<string, string[]> = {};
  for (const row of (invites.data ?? []) as DeskInvite[]) (allInvites[row.household_id] ??= []).push(row.function_id);
  const rows = sortFamilies(familyRows({ families: (families.data ?? []) as DeskFamily[], invites: ((invites.data ?? []) as DeskInvite[]).filter((row) => occasionIds.has(row.function_id)), replies: (replies.data ?? []) as DeskReply[], messages, people }));
  return {
    weddingId,
    canEdit: canEditGuests(context),
    timezone: context.wedding.timezone,
    coupleNames: [wedding.data?.partner_one_display_name, wedding.data?.partner_two_display_name].filter(Boolean).join(" & ") || context.wedding.name,
    familySideLabels: { couple_one: context.wedding.partner_one_display_name.trim() || "Couple one", couple_two: context.wedding.partner_two_display_name.trim() || "Couple two", shared: "Both sides", unknown: "Not sure" },
    occasion,
    /** Where engagement cards live (a setting; the engagement site by default). */
    engagementSite: engagementSiteFrom(process.env.ENGAGEMENT_SITE_URL),
    /** This occasion's events: counts, updates and the reply form. */
    functions: active.map((fn) => ({ id: fn.id, name: fn.name, date: fn.function_date, time: fn.start_time, venue: fn.venue_name })),
    /** Every event, both occasions (each tab lists only its own when choosing a family's events). */
    allFunctions: allActive.map((fn) => ({ id: fn.id, name: fn.name, date: fn.function_date, occasion: fn.occasion ?? "wedding" as Occasion })),
    allInvites,
    // When to send: counted back from the wedding date (the engagement's own date for the engagement).
    weddingDate: occasion === "engagement"
      ? active.map((fn) => fn.function_date).filter((date): date is string => Boolean(date)).sort()[0] ?? null
      : context.wedding.wedding_date ?? active.map((fn) => fn.function_date).filter((date): date is string => Boolean(date)).sort().at(-1) ?? null,
    today: instantToLocalDate(new Date(), context.wedding.timezone),
    details,
    // Every family on the list, as on the People tab. A family whose link was turned off earlier
    // (the old "Remove from list") stays listed so it can be turned back on or deleted.
    families: rows,
    totals: deskTotals(rows),
    headcounts: functionHeadcounts(active, rows),
  };
}
export type InviteDesk = Awaited<ReturnType<typeof getInviteDesk>>;

/** Adds every family from the form in one database transaction, each with its own link code. */
export async function addFamilies(weddingId: string, families: CheckedFamily[], input: { functionIds: string[]; familySide: string }):
  Promise<{ status: "invalid"; errors: Array<{ index: number; code: string }> } | { status: "saved"; added: number }> {
  const { supabase } = await editor(weddingId);
  const { data, error } = await supabase.rpc("create_family_invites_bulk", {
    p_wedding_id: weddingId,
    p_families: families.map((family) => ({ name: family.name, phone: family.phone, max_guests: family.maxGuests, code: newInviteCode() })),
    p_function_ids: input.functionIds, p_family_side: input.familySide,
  });
  check(error, "Couldn't add these families. Nothing was saved; refresh and try again.");
  const result = data as { status: "invalid"; errors: Array<{ index: number; code: string }> } | { status: "saved"; families: unknown[] };
  return result.status === "invalid" ? result : { status: "saved", added: result.families.length };
}

/** The family's link code: an existing one, or a new one (replacing the old link when asked). */
export async function familyCode(weddingId: string, householdId: string, replace: boolean) {
  const { supabase } = await editor(weddingId);
  const { data, error } = await supabase.rpc("set_family_invite_code", { p_wedding_id: weddingId, p_household_id: householdId, p_code: newInviteCode(), p_replace: replace });
  check(error, "Couldn't make the link. Nothing was changed; refresh and try again.");
  return String(data);
}

export async function updateFamily(weddingId: string, householdId: string, maxGuests: number | null, functionIds: string[]) {
  const { supabase } = await editor(weddingId);
  const { error } = await supabase.rpc("update_family_invite", { p_wedding_id: weddingId, p_household_id: householdId, p_max_guests: maxGuests, p_function_ids: functionIds });
  check(error, "Couldn't save these changes. Nothing was changed; refresh and try again.");
}

/**
 * Deletes the family and everyone in it, with their reply, messages and history. The database
 * refuses (and deletes nothing) while someone has an active stay, an upcoming ride, a plus-one in
 * another family, or the family has files attached.
 */
export async function deleteFamily(weddingId: string, householdId: string) {
  const { supabase } = await editor(weddingId);
  const { data, error } = await supabase.rpc("delete_guest_household", { p_wedding_id: weddingId, p_household_id: householdId, p_delete_members: true });
  check(error, "Couldn't delete this family. Nothing was deleted; refresh and try again.");
  return Number(data ?? 0);
}

export async function setFamilyRemoved(weddingId: string, householdId: string, removed: boolean) {
  const { supabase } = await editor(weddingId);
  const { error } = await supabase.rpc("set_family_removed", { p_wedding_id: weddingId, p_household_id: householdId, p_removed: removed });
  check(error, "Couldn't change this family. Nothing was changed; refresh and try again.");
}

export async function recordFamilyReply(weddingId: string, householdId: string, reply: { attending: boolean; guestCount: number; functionIds: string[]; dietary: string; message: string }) {
  const { supabase } = await editor(weddingId);
  const { data, error } = await supabase.rpc("record_family_reply", { p_wedding_id: weddingId, p_household_id: householdId, p_attending: reply.attending, p_guest_count: reply.guestCount, p_function_ids: reply.functionIds, p_dietary: reply.dietary, p_message: reply.message });
  check(error, "Couldn't save this reply. Nothing was changed; refresh and try again.");
  return data as { status: "saved" | "invalid"; field?: string };
}

export async function recordFamilyEngagementReply(weddingId: string, householdId: string, reply: { attending: boolean; guestCount: number; vegCount: number; message: string }) {
  const { supabase } = await editor(weddingId);
  const { data, error } = await supabase.rpc("record_family_engagement_reply", { p_wedding_id: weddingId, p_household_id: householdId, p_attending: reply.attending, p_guest_count: reply.guestCount, p_veg_count: reply.attending ? reply.vegCount : 0, p_message: reply.message });
  check(error, "Couldn't save this reply. Nothing was changed; refresh and try again.");
  return data as { status: "saved" | "invalid"; field?: string };
}

/** Replies from the engagement site's general link (its replies page), for anyone who can see the guest list. */
export type OldEngagementReply = { id: string; name: string; phone: string; attending: boolean; guests: number; dietary: string; message: string; updated_at: string; matched_household_id: string | null; matched_family: string | null };
export async function getOldEngagementReplies(weddingId: string): Promise<OldEngagementReply[]> {
  await authorizeWeddingOperation(weddingId, "guests", "read");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("get_old_engagement_replies", { p_wedding_id: weddingId });
  check(error, "Could not load the engagement site's replies.");
  return (data ?? []) as OldEngagementReply[];
}

/** General-link replies not yet matched to a family: counted alongside the families' replies. */
export function generalLinkTotals(replies: OldEngagementReply[]) {
  const open = replies.filter((reply) => !reply.matched_household_id);
  const coming = open.filter((reply) => reply.attending);
  return {
    replies: open.length, coming: coming.reduce((total, reply) => total + reply.guests, 0),
    veg: coming.filter((reply) => reply.dietary === "veg").reduce((total, reply) => total + reply.guests, 0),
    nonveg: coming.filter((reply) => reply.dietary === "non-veg").reduce((total, reply) => total + reply.guests, 0),
  };
}

/** Matches a general-link reply to a family (saved as their engagement reply), or undoes it with null. */
export async function matchOldEngagementReply(weddingId: string, rsvpId: string, householdId: string | null) {
  const { supabase } = await editor(weddingId);
  const { data, error } = await supabase.rpc("match_old_engagement_reply", { p_wedding_id: weddingId, p_rsvp_id: rsvpId, p_household_id: householdId });
  check(error, "Couldn't save this. Nothing was changed; refresh and try again.");
  return data as { status: "saved" | "invalid"; field?: string };
}

/**
 * Records that the planner sent the invitation or a reminder themselves, against the family's
 * contact person (at most one record of each kind a day). The link is never stored.
 */
export async function recordFamilySend(weddingId: string, input: { householdId: string; kind: "invite" | "remind" | "update"; message: string; link: string; functionId?: string | null; occasion?: Occasion }) {
  const occasion = input.occasion ?? "wedding";
  const { context, supabase } = await editor(weddingId);
  const { data: people, error: peopleError } = await supabase.from("guests").select("id,full_name").eq("wedding_id", weddingId).eq("household_id", input.householdId).order("created_at").limit(1);
  check(peopleError, "Could not record this.");
  const contact = people?.[0];
  if (!contact) throw new FamilyInviteRuleError("Add a person to this family on the People page first, so the send can be recorded against them.");
  const sentAt = new Date().toISOString();
  const { data, error } = await supabase.from("communication_records").upsert([{
    wedding_id: weddingId, guest_id: contact.id, function_id: input.kind === "update" ? input.functionId ?? null : null, template_id: null, channel: "whatsapp",
    subject: input.kind === "invite" ? (occasion === "engagement" ? "Engagement invitation" : "Wedding invitation") : input.kind === "remind" ? "Reminder" : "Update",
    body_snapshot: withoutLink(input.message, input.link).slice(0, 6000), state: "sent", manual: true, sent_at: sentAt,
    notes: input.kind === "invite" ? (occasion === "engagement" ? "Engagement invitation" : "Family invitation") : input.kind === "remind" ? "Reminder to reply" : "Update before the event",
    dedupe_key: `${dedupePrefix(occasion, input.kind)}:${input.householdId}:${input.kind === "update" ? `${input.functionId}:` : ""}${sentAt.slice(0, 10)}`, recorded_by_user_id: context.user.id,
  }], { onConflict: "wedding_id,dedupe_key", ignoreDuplicates: true }).select("id");
  if (isDuplicateSubmission(error)) return { recorded: 0 };
  check(error, "Could not record this.");
  return { recorded: data?.length ?? 0 };
}

/** Guest-list editors only (the import, the template and the links download). */
export async function requireGuestEditor(weddingId: string) { await editor(weddingId); }

/** What the import page needs: every active event, the side names and the families already listed. */
export async function getImportContext(weddingId: string) {
  const { context, supabase } = await editor(weddingId);
  const [functions, families] = await Promise.all([
    supabase.rpc("get_guest_function_references", { p_wedding_id: weddingId }),
    supabase.from("guest_households").select("name").eq("wedding_id", weddingId),
  ]);
  check(functions.error, "Could not load the import.");
  check(families.error, "Could not load the import.");
  const events = ((functions.data ?? []) as Array<{ id: string; name: string; function_date: string | null; status: string; archived_at: string | null; occasion: Occasion | null }>)
    .filter((fn) => !fn.archived_at && fn.status !== "cancelled")
    .sort((a, b) => (a.function_date ?? "9999").localeCompare(b.function_date ?? "9999"))
    .map((fn) => ({ id: fn.id, name: fn.name, date: fn.function_date, occasion: fn.occasion ?? "wedding" as Occasion }));
  return {
    weddingId,
    events,
    sideNames: { couple_one: context.wedding.partner_one_display_name.trim() || "Couple one", couple_two: context.wedding.partner_two_display_name.trim() || "Couple two" },
    existingNames: (families.data ?? []).map((row) => String(row.name)),
    engagementSite: engagementSiteFrom(process.env.ENGAGEMENT_SITE_URL),
  };
}
export type ImportContext = Awaited<ReturnType<typeof getImportContext>>;

/**
 * Adds the imported families in one transaction, each with a new link code. Nothing is saved when
 * the file was imported before (unless allowRepeat) or a name is already on the list.
 */
export async function importFamilies(weddingId: string, input: { families: ImportFamily[]; fingerprint: string; sourceName: string; allowRepeat: boolean }):
  Promise<{ status: "repeat_file"; importedAt: string } | { status: "invalid"; errors: Array<{ index: number; code: string }> } | { status: "saved"; families: Array<{ name: string; phone: string; code: string }> }> {
  const { supabase } = await editor(weddingId);
  const rows = input.families.map((family) => ({ name: family.name, phone: family.phone, max_guests: family.maxGuests, code: newInviteCode(), side: family.side, function_ids: family.functionIds, address: family.address, notes: family.notes }));
  const { data, error } = await supabase.rpc("import_families", { p_wedding_id: weddingId, p_families: rows, p_fingerprint: input.fingerprint, p_source_name: input.sourceName, p_allow_repeat: input.allowRepeat });
  check(error, "Couldn't import these families. Nothing was saved; refresh and try again.");
  const result = data as { status: "repeat_file"; imported_at: string } | { status: "invalid"; errors: Array<{ index: number; code: string }> } | { status: "saved"; families: Array<{ index: number; code: string }> };
  if (result.status === "repeat_file") return { status: "repeat_file", importedAt: result.imported_at };
  if (result.status === "invalid") return result;
  return { status: "saved", families: result.families.map((row) => ({ name: rows[row.index]!.name, phone: rows[row.index]!.phone, code: row.code })) };
}

/** Every family with a working link, for the links download (guest-list editors only). */
export async function getFamilyLinks(weddingId: string) {
  const { supabase } = await editor(weddingId);
  const [families, invites, functions] = await Promise.all([
    supabase.from("guest_households").select("id,name,contact_phone,invite_code,invite_removed_at").eq("wedding_id", weddingId).not("invite_code", "is", null).is("invite_removed_at", null).order("name"),
    supabase.from("family_function_invites").select("household_id,function_id").eq("wedding_id", weddingId),
    supabase.rpc("get_guest_function_references", { p_wedding_id: weddingId }),
  ]);
  for (const result of [families, invites, functions]) check(result.error, "Could not load the links.");
  const occasionOf = new Map(((functions.data ?? []) as Array<{ id: string; occasion: Occasion | null }>).map((fn) => [fn.id, fn.occasion ?? "wedding"]));
  const occasions = new Map<string, Set<Occasion>>();
  for (const row of (invites.data ?? []) as DeskInvite[]) { const occasion = occasionOf.get(row.function_id); if (occasion) (occasions.get(row.household_id) ?? occasions.set(row.household_id, new Set()).get(row.household_id)!).add(occasion); }
  return {
    engagementSite: engagementSiteFrom(process.env.ENGAGEMENT_SITE_URL),
    families: (families.data ?? []).map((row) => ({ name: String(row.name), phone: String(row.contact_phone ?? ""), code: String(row.invite_code), occasions: [...(occasions.get(String(row.id)) ?? [])] })),
  };
}
