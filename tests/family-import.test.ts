/** Importing families from a sheet: column matching, row checks, the server re-check, the template and the links download. All data is made up. */
import { describe, expect, it } from "vitest";
import { checkImport, familyProblems, gridFrom, guessMapping, invitedValue, linksTable, recheckFamilies, sideOf, templateHeadings, type ImportFamily } from "../src/lib/family-invites/import";

const ENG = "a2000000-0000-4000-8000-0000000000e1";
const REC = "a2000000-0000-4000-8000-0000000000e2";
const events = [{ id: ENG, name: "Engagement" }, { id: REC, name: "Reception" }];
const sideNames = { couple_one: "Sweekruti", couple_two: "Siddhanth" };
const context = { events, sideNames, existingNames: ["Rao family"] };

describe("reading the sheet", () => {
  it("takes the first filled row as the headings and keeps each row's number in the file", () => {
    const grid = gridFrom([[], ["Family name", "WhatsApp", ""], ["Test Iyer", "98765 43210", ""], ["", "", ""], ["Test Nair", "", ""]]);
    expect(grid.headings).toEqual(["Family name", "WhatsApp"]);
    expect(grid.rows).toEqual([{ line: 3, cells: ["Test Iyer", "98765 43210"] }, { line: 5, cells: ["Test Nair", ""] }]);
    expect(gridFrom([[""], []])).toEqual({ headings: [], rows: [] });
  });
});

describe("matching the columns", () => {
  it("guesses from the template's headings and from common ones", () => {
    const mapping = guessMapping(templateHeadings(events), events);
    expect(mapping).toMatchObject({ name: 0, phone: 1, guests: 2, side: 3, group: 6, address: 7, notes: [8], events: { [ENG]: 4, [REC]: 5 } });
    // A sheet like the one the couple keeps: Group, Name, Breakdown, Total, Stay, All, Only Reception.
    const theirs = guessMapping(["Group", "Name", "Breakdown", "Total", "Stay(Y/N)", "Stay No", "All", "Only Reception", "Mobile"], events);
    expect(theirs).toMatchObject({ name: 1, guests: 3, group: 0, phone: 8, events: { [ENG]: null, [REC]: null } });
    expect(theirs.notes).toEqual([2, 4, 5, 6, 7]);
  });

  it("reads sides by first name, and yes / no for events", () => {
    expect(sideOf("Siddhanth", sideNames, "unknown")).toBe("couple_two");
    expect(sideOf("sweekruti's side", sideNames, "unknown")).toBe("couple_one");
    expect(sideOf("Both", sideNames, "unknown")).toBe("shared");
    expect(sideOf("", sideNames, "couple_two")).toBe("couple_two");
    expect(sideOf("Dad", sideNames, "unknown")).toBeNull();
    expect([invitedValue("Y"), invitedValue("yes"), invitedValue("6"), invitedValue("✓")]).toEqual([true, true, true, true]);
    expect([invitedValue(""), invitedValue("N"), invitedValue("0")]).toEqual([false, false, false]);
    expect(invitedValue("maybe")).toBeNull();
  });
});

describe("checking each row", () => {
  const grid = gridFrom([
    ["Group", "Family name", "WhatsApp", "Most guests", "Engagement", "Reception", "Notes"],
    ["Dad", "Test Iyer family", "9876543210", "6", "Y", "Y", "Needs a room"],
    ["Dad", "Test Nair family", "", "4", "", "Y", ""],
    ["Dad", "SUBTOTAL", "", "10", "", "", ""],
    ["Mom", "Rao family", "", "2", "Y", "", ""],
    ["Mom", "Test Iyer Family", "", "2", "Y", "", ""],
    ["Mom", "Test Big group", "12345", "30", "maybe", "", ""],
    ["Mom", "Test Nobody", "", "", "", "", ""],
    ["GRAND TOTAL", "", "", "44", "", "", ""],
  ]);
  const mapping = { ...guessMapping(grid.headings, events), defaultSide: "couple_two" as const };
  const result = checkImport(grid, mapping, context);
  const row = (line: number) => result.rows.find((item) => item.line === line)!;

  it("makes ready families with tidy numbers, events, side and notes", () => {
    expect(row(2)).toMatchObject({ status: "ready", family: { name: "Test Iyer family", phone: "+91 98765 43210", maxGuests: 6, side: "couple_two", functionIds: [ENG, REC], address: "", notes: "Group: Dad · Needs a room" } });
    expect(row(3).family).toMatchObject({ phone: "", functionIds: [REC] });
  });

  it("skips total rows and families already on the list", () => {
    expect(row(4)).toMatchObject({ status: "skipped", messages: ["A total row."] });
    expect(row(9)).toMatchObject({ status: "skipped", messages: ["A total row."] });
    expect(row(5)).toMatchObject({ status: "skipped", messages: ["Already on your list."] });
  });

  it("names every problem on its row", () => {
    expect(row(6)).toMatchObject({ status: "problem", messages: ["The same name as row 2. Give one of them a different name."] });
    expect(row(7).status).toBe("problem");
    expect(row(7).messages).toEqual(expect.arrayContaining([
      "“maybe” under Engagement: use Y, or leave it blank.",
      expect.stringMatching(/^WhatsApp: /),
      "Most guests: Enter a number from 1 to 20.",
    ]));
    expect(row(8).messages).toEqual(["Not invited to any event: put Y under at least one event, or choose events for everyone."]);
    expect(result.counts).toEqual({ ready: 2, skipped: 3, problems: 3 });
    expect(result.families.map((family) => family.name)).toEqual(["Test Iyer family", "Test Nair family"]);
  });

  it("can invite everyone in the sheet to an event", () => {
    const everyone = checkImport(grid, { ...mapping, events: { [ENG]: "all", [REC]: null } }, context);
    expect(everyone.rows.find((item) => item.line === 8)).toMatchObject({ status: "ready", family: { functionIds: [ENG] } });
  });

  it("asks for a family name", () => {
    const missing = checkImport(gridFrom([["Family name", "Engagement"], ["", "Y"]]), { ...guessMapping(["Family name", "Engagement"], events) }, context);
    expect(missing.rows[0]).toMatchObject({ status: "problem", messages: ["No family name."] });
  });
});

describe("the server's own check", () => {
  const family: ImportFamily = { name: "  Test  Iyer family ", phone: "98765 43210", maxGuests: 4, side: "shared", functionIds: [ENG, ENG], address: "", notes: "" };

  it("tidies and accepts a good family", () => {
    expect(recheckFamilies([family])).toEqual({ problems: [], families: [{ ...family, name: "Test Iyer family", phone: "+91 98765 43210", functionIds: [ENG] }] });
  });

  it("refuses what the browser should have caught", () => {
    expect(familyProblems({ ...family, phone: "", name: "<b>", functionIds: [] })).toHaveLength(2);
    expect(recheckFamilies([family, { ...family, name: "test iyer FAMILY" }]).problems).toEqual([{ index: 1, messages: ["This name is in the list twice."] }]);
    expect(recheckFamilies([{ ...family, maxGuests: 21 }]).problems[0]!.messages).toEqual(["Most guests: Enter a number from 1 to 20."]);
    expect(recheckFamilies([{ ...family, notes: "x".repeat(4001) }]).problems[0]!.messages).toEqual(["The notes are too long (up to 4,000 characters)."]);
  });
});

describe("the links download", () => {
  it("gives each family the links for the occasions it's invited to", () => {
    const table = linksTable([
      { name: "Test Iyer family", phone: "+91 98765 43210", code: "ABCDEFGHJKLM", occasions: ["engagement"] },
      { name: "Test Nair family", phone: "", code: "NPQRSTUVWXYZ", occasions: [] },
    ], "https://app.example/", "https://engagement.example");
    expect(table).toEqual([
      ["Family name", "WhatsApp", "Engagement link", "Wedding link"],
      ["Test Iyer family", "+91 98765 43210", "https://engagement.example/f/ABCDEFGHJKLM", ""],
      ["Test Nair family", "", "https://engagement.example/f/NPQRSTUVWXYZ", "https://app.example/i/NPQRSTUVWXYZ"],
    ]);
  });
});
