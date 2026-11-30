/** import_families: per-family side, events, notes and links in one step; repeat files; names already used; who may import. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { assumeUser, createTestDatabase, expectDenied, FUNCTION_A, OWNER_A, OWNER_B, READ_ONLY, WEDDING_A } from "./support/database";

let db: PGlite;
const ENGAGEMENT = "a2000000-0000-4000-8000-0000000000e1";
const PRINT = "a".repeat(64);
const code = (n: number) => `IMPORT${String(n).padStart(6, "0")}`;
const family = (n: number, extra: Record<string, unknown> = {}) => ({ name: `TEST family ${n}`, phone: "", max_guests: null, code: code(n), side: "couple_two", function_ids: [ENGAGEMENT], address: "", notes: "", ...extra });

beforeEach(async () => {
  db = await createTestDatabase();
  await db.query("insert into public.functions (id, wedding_id, name, function_type, function_date, status, created_by_user_id) values ($1,$2,'Engagement','Engagement','2026-12-10','confirmed',$3)", [ENGAGEMENT, WEDDING_A, OWNER_A]);
  await assumeUser(db, OWNER_A);
});
afterEach(async () => { await db.close(); });

const run = async (families: unknown[], print = PRINT, allowRepeat = false) =>
  (await db.query<{ r: { status: string; families?: Array<{ code: string }>; errors?: unknown[] } }>("select public.import_families($1,$2::jsonb,$3,'guests.xlsx',$4) r", [WEDDING_A, JSON.stringify(families), print, allowRepeat])).rows[0]!.r;
const peek = async <T>(sql: string, params: unknown[] = []) => { await db.exec("reset role"); const rows = (await db.query<T>(sql, params)).rows; await assumeUser(db, OWNER_A); return rows; };

describe("import_families", () => {
  it("adds each family with its own side, events, limit, notes, contact person and link", async () => {
    const result = await run([
      family(1, { phone: "+91 98765 43210", max_guests: 6, side: "couple_one", function_ids: [ENGAGEMENT, FUNCTION_A], address: "12 Test Road", notes: "Group: Dad" }),
      family(2),
    ]);
    expect(result.status).toBe("saved");
    expect(result.families!.map((row) => row.code)).toEqual([code(1), code(2)]);
    expect(await peek("select name, contact_phone, family_side, invite_max_guests, address, notes from public.guest_households where invite_code=$1", [code(1)])).toEqual([
      { name: "TEST family 1", contact_phone: "+91 98765 43210", family_side: "couple_one", invite_max_guests: 6, address: "12 Test Road", notes: "Group: Dad" }]);
    expect((await peek<{ n: number }>("select count(*)::int n from public.family_function_invites f join public.guest_households h on h.id=f.household_id where h.invite_code=$1", [code(1)]))[0]!.n).toBe(2);
    expect((await peek<{ n: number }>("select count(*)::int n from public.guests where full_name like 'TEST family %'"))[0]!.n).toBe(2);
    expect(await peek("select source_name, families_added from public.family_imports")).toEqual([{ source_name: "guests.xlsx", families_added: 2 }]);
    // The family's engagement card works straight away.
    await assumeUser(db, null, "anon");
    expect((await db.query<{ d: { family: string } }>("select public.get_family_engagement_invitation($1) d", [code(2)])).rows[0]!.d.family).toBe("TEST family 2");
  });

  it("saves nothing when a name is already on the list or repeated", async () => {
    await run([family(1)]);
    const result = await run([family(2), family(3, { name: "test family 1" }), family(4, { name: "TEST family 2" })], "b".repeat(64));
    expect(result).toEqual({ status: "invalid", errors: [{ index: 1, code: "exists" }, { index: 2, code: "repeat" }] });
    expect((await peek<{ n: number }>("select count(*)::int n from public.guest_households where name like 'TEST family %'"))[0]!.n).toBe(1);
  });

  it("warns about a file imported before, unless asked to import it again", async () => {
    await run([family(1)]);
    expect((await run([family(2)])).status).toBe("repeat_file");
    expect((await run([family(2)], PRINT, true)).status).toBe("saved");
  });

  it("refuses bad rows, cancelled events and non-editors", async () => {
    await expectDenied(run([family(1, { side: "dad" })]), /Invalid family row/);
    await expectDenied(run([family(1, { max_guests: 21 })]), /Invalid family row/);
    await expectDenied(run([family(1, { function_ids: [] })]), /Choose at least one function/);
    await expectDenied(run([family(1, { function_ids: ["not-a-uuid"] })]), /Invalid family row/);
    await expectDenied(run([family(1)], "not-a-hash"), /Invalid import/);
    await db.exec("reset role");
    await db.query("update public.functions set status='cancelled' where id=$1", [ENGAGEMENT]);
    await assumeUser(db, OWNER_A);
    await expectDenied(run([family(1)]), /still on/);
    await assumeUser(db, READ_ONLY);
    await expectDenied(run([family(1, { function_ids: [FUNCTION_A] })]), /permission/);
    await assumeUser(db, null, "anon");
    await expectDenied(run([family(1)]));
  });

  it("lets guest-list readers see the import log, and nobody write it directly", async () => {
    await run([family(1)]);
    await db.exec("reset role");
    await db.query("insert into public.member_module_permissions(wedding_id,membership_id,module,access_level) values($1,'a1000000-0000-4000-8000-000000000004','guests','read')", [WEDDING_A]);
    await assumeUser(db, READ_ONLY);
    expect((await db.query<{ n: number }>("select count(*)::int n from public.family_imports")).rows[0]!.n).toBe(1);
    await expectDenied(db.query("insert into public.family_imports(wedding_id,imported_by_user_id,fingerprint,families_added) values ($1,$2,$3,1)", [WEDDING_A, READ_ONLY, PRINT]));
    await assumeUser(db, OWNER_B);
    expect((await db.query<{ n: number }>("select count(*)::int n from public.family_imports")).rows[0]!.n).toBe(0);
  });
});
