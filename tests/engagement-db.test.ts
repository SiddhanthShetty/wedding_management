/** The engagement in the app: occasions, the family's engagement card and reply, planner replies, catering counts and the old site's replies. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { assumeUser, createTestDatabase, expectDenied, FUNCTION_A, OWNER_A, OWNER_B, READ_ONLY, SCOPED, WEDDING_A } from "./support/database";

let db: PGlite;
const ENGAGEMENT = "a2000000-0000-4000-8000-0000000000e1";
const code = (n: number) => `CODE${String(n).padStart(8, "0")}`;

beforeEach(async () => {
  db = await createTestDatabase();
  await db.query("insert into public.functions (id, wedding_id, name, function_type, function_date, start_time, venue_name, status, created_by_user_id) values ($1,$2,'Engagement','Engagement','2026-12-10','11:45','The Brick House, Sector 6, Kharghar','confirmed',$3)", [ENGAGEMENT, WEDDING_A, OWNER_A]);
  await assumeUser(db, OWNER_A);
});
afterEach(async () => { await db.close(); });

const peek = async <T>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); return (await db.query<T>(sql, params)).rows; };
const families = async (functions: string[], ...rows: Array<[string, number | null]>) => {
  await assumeUser(db, OWNER_A);
  await db.query("select public.create_family_invites_bulk($1,$2::jsonb,$3::uuid[],'shared')", [WEDDING_A, JSON.stringify(rows.map(([name, max], i) => ({ name, phone: "", max_guests: max, code: code(i + 1) }))), functions]);
};
const household = async (n: number) => (await peek<{ id: string }>("select id from public.guest_households where invite_code=$1", [code(n)]))[0]!.id;
const asGuest = async () => assumeUser(db, null, "anon");
type Card = { family: string; max_guests: number | null; functions: Array<{ id: string; name: string }>; reply: null | { attending: boolean; guest_count: number; veg_count: number | null; nonveg_count: number | null } };
const card = async (n: number) => { await asGuest(); return (await db.query<{ d: Card | null }>("select public.get_family_engagement_invitation($1) d", [code(n)])).rows[0]!.d; };
const wedding = async (n: number) => { await asGuest(); return (await db.query<{ d: { functions: Array<{ id: string }>; reply: unknown } | null }>("select public.get_family_invitation($1) d", [code(n)])).rows[0]!.d; };
const replyEngagement = async (n: number, attending: boolean, count: number, veg: number | null) => {
  await asGuest();
  return (await db.query<{ r: { status: string; field?: string } }>("select public.submit_family_engagement_reply($1,$2,$3,$4,'See you!','Ravi Rao','+91 98765 43210') r", [code(n), attending, count, veg])).rows[0]!.r;
};

describe("occasions", () => {
  it("tells engagement functions from wedding functions by type or name", async () => {
    const rows = await peek<{ a: string; b: string; c: string; d: string }>("select private.function_occasion('Engagement','x') a, private.function_occasion('custom','Ring ceremony') b, private.function_occasion('Wedding','Muhurtham') c, private.function_occasion(null,'Nischay tamboolam') d");
    expect(rows[0]).toEqual({ a: "engagement", b: "engagement", c: "wedding", d: "engagement" });
  });

  it("lists each function's occasion for the guest desk", async () => {
    const rows = (await db.query<{ id: string; occasion: string }>("select id, occasion from public.get_guest_function_references($1)", [WEDDING_A])).rows;
    expect(rows.find((row) => row.id === ENGAGEMENT)?.occasion).toBe("engagement");
    expect(rows.find((row) => row.id === FUNCTION_A)?.occasion).toBe("wedding");
  });
});

describe("the family's links", () => {
  it("shows the engagement only on the engagement card and the wedding events only on the wedding link", async () => {
    await families([FUNCTION_A, ENGAGEMENT], ["Rao family", 4]);
    expect((await card(1))).toMatchObject({ family: "Rao family", max_guests: 4, functions: [{ id: ENGAGEMENT, name: "Engagement" }], reply: null });
    expect((await wedding(1))!.functions.map((fn) => fn.id)).toEqual([FUNCTION_A]);
  });

  it("has no engagement card for a family not invited to it, or an unknown code", async () => {
    await families([FUNCTION_A], ["Rao family", 4]);
    expect(await card(1)).toBeNull();
    expect(await card(9)).toBeNull();
    expect(await replyEngagement(1, true, 2, 1)).toEqual({ status: "unavailable" });
  });

  it("saves the engagement reply with veg / non-veg counts, apart from the wedding reply", async () => {
    await families([FUNCTION_A, ENGAGEMENT], ["Rao family", 4]);
    expect(await replyEngagement(1, true, 3, 2)).toEqual({ status: "saved" });
    await asGuest();
    expect((await db.query<{ r: { status: string } }>("select public.submit_family_reply($1,true,2,$2::uuid[],'vegetarian','','','Ravi Rao','+91 98765 43210') r", [code(1), [FUNCTION_A]])).rows[0]!.r).toEqual({ status: "saved" });
    expect((await card(1))!.reply).toMatchObject({ attending: true, guest_count: 3, veg_count: 2, nonveg_count: 1 });
    expect((await wedding(1))!.reply).toMatchObject({ attending: true, guest_count: 2 });
    expect(await peek("select occasion, guest_count, function_ids, veg_count from public.family_replies order by occasion")).toEqual([
      { occasion: "engagement", guest_count: 3, function_ids: [ENGAGEMENT], veg_count: 2 }, { occasion: "wedding", guest_count: 2, function_ids: [FUNCTION_A], veg_count: null }]);
    expect((await peek<{ n: number }>("select count(*)::int n from public.family_reply_history where occasion='engagement'"))[0]!.n).toBe(1);
  });

  it("checks the guest limit, the veg count and declines, and the wedding link can't reply for the engagement", async () => {
    await families([FUNCTION_A, ENGAGEMENT], ["Rao family", 4]);
    expect(await replyEngagement(1, true, 5, 1)).toEqual({ status: "invalid", field: "guestCount" });
    expect(await replyEngagement(1, true, 2, 3)).toEqual({ status: "invalid", field: "vegCount" });
    expect(await replyEngagement(1, true, 2, null)).toEqual({ status: "invalid", field: "vegCount" });
    expect(await replyEngagement(1, false, 0, null)).toEqual({ status: "saved" });
    expect((await card(1))!.reply).toMatchObject({ attending: false, guest_count: 0, veg_count: 0, nonveg_count: 0 });
    await asGuest();
    expect((await db.query<{ r: { status: string; field?: string } }>("select public.submit_family_reply($1,true,2,$2::uuid[],'none','','','Ravi Rao','+91 98765 43210') r", [code(1), [ENGAGEMENT]])).rows[0]!.r).toEqual({ status: "invalid", field: "events" });
  });

  it("is open to family links only (not signed-in members calling it directly)", async () => {
    await families([ENGAGEMENT], ["Rao family", 4]);
    await assumeUser(db, OWNER_A);
    await expectDenied(db.query("select public.get_family_engagement_invitation($1)", [code(1)]), /permission denied/);
    await assumeUser(db, OWNER_A);
    await expectDenied(db.query("select public.submit_family_engagement_reply($1,true,1,1,'','Ravi Rao','9876543210')", [code(1)]), /permission denied/);
  });
});

describe("the couple's side", () => {
  it("records an engagement reply that came by phone, for guest editors only", async () => {
    await families([ENGAGEMENT], ["Rao family", 4]);
    const id = await household(1);
    await assumeUser(db, OWNER_A);
    expect((await db.query<{ r: unknown }>("select public.record_family_engagement_reply($1,$2,true,3,1,'by phone') r", [WEDDING_A, id])).rows[0]!.r).toEqual({ status: "saved" });
    expect(await peek("select source, guest_count, veg_count, nonveg_count from public.family_replies where occasion='engagement'")).toEqual([{ source: "planner", guest_count: 3, veg_count: 1, nonveg_count: 2 }]);
    for (const user of [READ_ONLY, SCOPED, OWNER_B]) {
      await assumeUser(db, user);
      await expectDenied(db.query("select public.record_family_engagement_reply($1,$2,true,1,0,'')", [WEDDING_A, id]));
    }
  });

  it("counts catering per occasion, once per family, with veg / non-veg from the counts", async () => {
    await families([FUNCTION_A, ENGAGEMENT], ["Rao family", 4], ["Pai family", 4]);
    await replyEngagement(1, true, 3, 2);
    await asGuest();
    await db.query("select public.submit_family_reply($1,true,2,$2::uuid[],'vegetarian','','','Ravi Rao','+91 98765 43210')", [code(1), [FUNCTION_A]]);
    await assumeUser(db, OWNER_A);
    const service = (await db.query<{ id: string }>("insert into public.catering_meal_services(wedding_id,function_id,name,final_count_deadline,currency,created_by_user_id) values($1,$2,'Lunch',now()+interval '1 day','INR',$3) returning id", [WEDDING_A, ENGAGEMENT, OWNER_A])).rows[0]!.id;
    expect((await db.query<{ c: unknown }>("select public.get_catering_family_counts($1,$2) c", [WEDDING_A, service])).rows[0]!.c).toEqual({ invited_families: 2, replied_families: 1, general_replies: 0, coming_people: 3, families: [{ name: "Rao family", people: 3, dietary: "none", veg: 2, nonveg: 1 }] });
    expect((await db.query<{ d: unknown }>("select public.get_catering_dietary_summary($1,$2) d", [WEDDING_A, service])).rows[0]!.d).toEqual({ preferences: [{ preference: "non-vegetarian", count: 1 }, { preference: "vegetarian", count: 2 }], assistance_count: 0 });
  });

  async function oldSite(...rows: Array<[string, string, boolean, number, string]>) {
    await db.exec("reset role");
    await db.query("insert into public.engagement_rsvp_settings(id, respond_by, password_hash, wedding_id) values (1, null, extensions.crypt('test-only-password', extensions.gen_salt('bf', 4)), $1) on conflict (id) do update set wedding_id = excluded.wedding_id", [WEDDING_A]);
    for (const [name, phone, attending, guests, dietary] of rows) await db.query("insert into public.engagement_rsvps(phone, full_name, attending, guest_count, dietary, message) values ($1,$2,$3,$4,$5,'Congratulations')", [phone, name, attending, guests, dietary]);
    return (await db.query<{ id: string; phone: string }>("select id, phone from public.engagement_rsvps order by phone")).rows;
  }
  const oldReplies = async () => (await db.query<{ r: Array<Record<string, unknown>> }>("select public.get_old_engagement_replies($1) r", [WEDDING_A])).rows[0]!.r;

  it("lists the engagement site's general-link replies to this wedding's guest-list readers only", async () => {
    await oldSite(["Ravi Rao", "9876543210", true, 3, "veg"]);
    await assumeUser(db, OWNER_A);
    expect(await oldReplies()).toMatchObject([{ name: "Ravi Rao", phone: "9876543210", attending: true, guests: 3, dietary: "veg", message: "Congratulations", matched_household_id: null }]);
    for (const user of [READ_ONLY, OWNER_B]) { await assumeUser(db, user); await expectDenied(oldReplies()); }
    await assumeUser(db, null, "anon");
    await expectDenied(db.query("select public.get_old_engagement_replies($1)", [WEDDING_A]), /permission denied/);
    // A wedding the engagement site doesn't belong to sees none.
    await db.exec("reset role");
    await db.query("update public.engagement_rsvp_settings set wedding_id = null");
    await assumeUser(db, OWNER_A);
    expect(await oldReplies()).toEqual([]);
  });

  it("matches a general-link reply to a family: saved as their reply, counted once, and can be undone", async () => {
    await families([ENGAGEMENT], ["Rao family", 4], ["Pai family", 4]);
    const [rsvp] = await oldSite(["Ravi Rao", "9876543210", true, 3, "veg"]);
    const rao = await household(1);
    await assumeUser(db, OWNER_A);
    const service = (await db.query<{ id: string }>("insert into public.catering_meal_services(wedding_id,function_id,name,final_count_deadline,currency,created_by_user_id) values($1,$2,'Lunch',now()+interval '1 day','INR',$3) returning id", [WEDDING_A, ENGAGEMENT, OWNER_A])).rows[0]!.id;
    const counts = async () => (await db.query<{ c: Record<string, unknown> }>("select public.get_catering_family_counts($1,$2) c", [WEDDING_A, service])).rows[0]!.c;
    expect(await counts()).toMatchObject({ replied_families: 0, general_replies: 1, coming_people: 3, families: [{ name: "Ravi Rao (general link)", people: 3, veg: 3, nonveg: 0 }] });
    expect((await db.query<{ r: unknown }>("select public.match_old_engagement_reply($1,$2,$3) r", [WEDDING_A, rsvp!.id, rao])).rows[0]!.r).toEqual({ status: "saved" });
    expect(await peek("select reply_name, guest_count, veg_count, source from public.family_replies where occasion='engagement'")).toEqual([{ reply_name: "Ravi Rao", guest_count: 3, veg_count: 3, source: "planner" }]);
    await assumeUser(db, OWNER_A);
    expect(await counts()).toMatchObject({ replied_families: 1, general_replies: 0, coming_people: 3, families: [{ name: "Rao family", people: 3 }] });
    expect((await oldReplies())[0]).toMatchObject({ matched_household_id: rao, matched_family: "Rao family" });
    await db.query("select public.match_old_engagement_reply($1,$2,null)", [WEDDING_A, rsvp!.id]);
    expect((await oldReplies())[0]).toMatchObject({ matched_household_id: null });
    await assumeUser(db, READ_ONLY);
    await expectDenied(db.query("select public.match_old_engagement_reply($1,$2,$3)", [WEDDING_A, rsvp!.id, rao]));
  });

  it("won't match to a family that isn't invited to the engagement", async () => {
    await families([FUNCTION_A], ["Rao family", 4]);
    const [rsvp] = await oldSite(["Ravi Rao", "9876543210", true, 3, "veg"]);
    await assumeUser(db, OWNER_A);
    expect((await db.query<{ r: unknown }>("select public.match_old_engagement_reply($1,$2,$3) r", [WEDDING_A, rsvp!.id, await household(1)])).rows[0]!.r).toEqual({ status: "invalid", field: "events" });
  });

  it("gives the replies page both kinds of reply, counted once, behind its password", async () => {
    await families([ENGAGEMENT], ["Rao family", 4]);
    const matched = (await oldSite(["Ravi Rao", "9876543210", true, 3, "veg"], ["Asha Pai", "9123456780", true, 2, "non-veg"])).find((row) => row.phone === "9876543210");
    await assumeUser(db, OWNER_A);
    await db.query("select public.match_old_engagement_reply($1,$2,$3)", [WEDDING_A, matched!.id, await household(1)]);
    await asGuest();
    await expectDenied(db.query("select public.engagement_rsvp_list('wrong')"), /BAD_PASSWORD/);
    await asGuest();
    const list = (await db.query<{ l: { totals: unknown; replies: Array<Record<string, unknown>>; family_replies: Array<Record<string, unknown>> } }>("select public.engagement_rsvp_list('test-only-password') l")).rows[0]!.l;
    expect(list.totals).toEqual({ replies: 2, attending: 2, declined: 0, guests: 5 });
    expect(list.replies.map((r) => [r.name, r.matched_family ?? null]).sort()).toEqual([["Asha Pai", null], ["Ravi Rao", "Rao family"]]);
    expect(list.family_replies).toMatchObject([{ family: "Rao family", name: "Ravi Rao", guests: 3, veg: 3, nonveg: 0, source: "planner" }]);
  });

  it("limits each family link to 30 replies an hour", async () => {
    await families([ENGAGEMENT], ["Rao family", 4]);
    await db.exec("reset role");
    await db.query("insert into public.family_link_attempts(household_id, created_at) select $1, now() from generate_series(1, 30)", [await household(1)]);
    expect(await replyEngagement(1, true, 2, 1)).toEqual({ status: "busy" });
    await db.exec("reset role");
    await db.query("update public.family_link_attempts set created_at = now() - interval '2 hours'");
    expect(await replyEngagement(1, true, 2, 1)).toEqual({ status: "saved" });
  });
});
