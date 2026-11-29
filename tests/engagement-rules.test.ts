/** Engagement rules: occasions, links and messages, the reply form, food counts, the card's words and its calendar file. */
import { describe, expect, it } from "vitest";
import { engagementReplySchema, foodText, inviteLink, mealsByFunction, occasionMessage, occasionOf, parseOccasion } from "../src/lib/family-invites/rules";
import { cardDate, cardTime, engagementIcs, venueParts } from "../src/lib/invite/engagement";
import { engagementChecklist, inviteEvents, type FunctionRecord } from "../src/lib/family-invites/preview";

const fn = (id: string, name: string, type: string, overrides: Partial<FunctionRecord> = {}): FunctionRecord => ({
  id, name, function_type: type, description: "", function_date: "2026-12-10", start_time: "11:45:00", end_time: null, venue_name: "The Brick House, Sector 6, Kharghar", guest_map_url: "https://maps.app.goo.gl/x", dress_code: null, status: "confirmed", archived_at: null, ...overrides,
});

describe("occasions, links and messages", () => {
  it("matches the database's rule for engagement functions", () => {
    expect(occasionOf("Engagement", "Engagement")).toBe("engagement");
    expect(occasionOf("custom", "Ring ceremony")).toBe("engagement");
    expect(occasionOf("Wedding", "Muhuratham")).toBe("wedding");
    expect(occasionOf(null, "Nischay")).toBe("engagement");
    expect(parseOccasion("engagement")).toBe("engagement");
    expect(parseOccasion("other")).toBe("wedding");
  });

  it("gives each family one code for both occasions", () => {
    expect(inviteLink("https://app.example/", "ABCDEFGHJKLM")).toBe("https://app.example/i/ABCDEFGHJKLM");
    expect(inviteLink("https://app.example", "ABCDEFGHJKLM", "engagement")).toBe("https://app.example/i/ABCDEFGHJKLM/engagement");
  });

  it("writes the engagement invitation, and the same reminder for both", () => {
    expect(occasionMessage("engagement", "invite", "Rao family", "LINK", "Sweekruti & Siddhanth")).toBe("Dear Rao family,\n\nWith the blessings of our families, we warmly invite you to the engagement ceremony of Sweekruti & Siddhanth.\n\nYour invitation, with the date, venue and a place to reply: LINK");
    expect(occasionMessage("wedding", "invite", "Rao family", "LINK", "S & S")).toContain("to the wedding of S & S");
    expect(occasionMessage("engagement", "remind", "Rao family", "LINK", "S & S")).toBe(occasionMessage("wedding", "remind", "Rao family", "LINK", "S & S"));
  });
});

describe("the engagement reply", () => {
  const base = { fullName: "Ravi Rao", phone: "+91 98765 43210", attending: "accept", guestCount: 3, vegCount: 2, message: " See you! " };

  it("accepts a reply with veg counts, and clears counts on a decline", () => {
    expect(engagementReplySchema(4).parse(base)).toEqual({ fullName: "Ravi Rao", phone: "+91 98765 43210", attending: true, guestCount: 3, vegCount: 2, message: "See you!" });
    expect(engagementReplySchema(4).parse({ ...base, attending: "decline" })).toMatchObject({ attending: false, guestCount: 0, vegCount: 0 });
  });

  it("names the problem", () => {
    const issues = (value: Record<string, unknown>, max: number | null = 4) => { const result = engagementReplySchema(max).safeParse(value); return result.success ? [] : result.error.issues.map((issue) => `${String(issue.path[0])}: ${issue.message}`); };
    expect(issues({ ...base, guestCount: 5 })).toEqual(["guestCount: Up to 4 guests for your family."]);
    expect(issues({ ...base, vegCount: 4 })).toEqual(["vegCount: Veg can't be more than the number coming."]);
    expect(issues({ ...base, guestCount: 0 })).toEqual(["guestCount: Please tell us how many of you are coming."]);
    expect(issues({ ...base, phone: "call me", fullName: "R" })).toEqual(["fullName: Please enter your full name.", "phone: Please enter a valid phone number."]);
    expect(issues({ ...base, attending: "" })).toEqual(["attending: Please let us know if you can come."]);
    expect(issues({ ...base, guestCount: 20 }, null)).toEqual([]);
  });
});

describe("food", () => {
  it("shows counts, or the one choice", () => {
    expect(foodText({ dietary: "none", veg_count: 2, nonveg_count: 1 })).toBe("2 veg, 1 non-veg");
    expect(foodText({ dietary: "none", veg_count: 0, nonveg_count: 3 })).toBe("3 non-veg");
    expect(foodText({ dietary: "jain", veg_count: null, nonveg_count: null })).toBe("jain");
    expect(foodText(null)).toBe("");
  });

  it("splits meals by the counts when a reply has them", () => {
    const meals = mealsByFunction(["e"], [
      { attending: true, guest_count: 3, function_ids: ["e"], dietary: "none", veg_count: 2, nonveg_count: 1 },
      { attending: true, guest_count: 2, function_ids: ["e"], dietary: "vegetarian", veg_count: null, nonveg_count: null },
      { attending: false, guest_count: 0, function_ids: [], dietary: "none", veg_count: 0, nonveg_count: 0 },
    ]);
    expect(meals[0]).toMatchObject({ coming: 5, veg: 4, nonveg: 1, notSaid: 0 });
  });
});

describe("the card's words", () => {
  it("prints the date, time and venue from Plan → Functions", () => {
    expect(cardDate("2026-12-10")).toEqual({ weekday: "THURSDAY", day: 10, suffix: "th", monthYear: "DECEMBER 2026" });
    expect([1, 2, 3, 11, 12, 13, 21, 22, 23].map((d) => cardDate(`2026-12-${String(d).padStart(2, "0")}`)!.suffix)).toEqual(["st", "nd", "rd", "th", "th", "th", "st", "nd", "rd"]);
    expect(cardDate(null)).toBeNull();
    expect(cardTime("11:45:00")).toBe("11:45 AM ONWARDS");
    expect(cardTime("12:05")).toBe("12:05 PM ONWARDS");
    expect(cardTime("00:30")).toBe("12:30 AM ONWARDS");
    expect(venueParts("The Brick House, Sector 6, Kharghar, Panvel")).toEqual({ title: "THE BRICK HOUSE", line: "Sector 6, Kharghar, Panvel" });
    expect(venueParts("The Brick House")).toEqual({ title: "THE BRICK HOUSE", line: "" });
    expect(venueParts("  ")).toBeNull();
  });

  it("makes a calendar event in India time, three hours long when the end isn't after the start", () => {
    const ics = engagementIcs({ uid: "u1", title: "Sweekruti & Siddhanth · Engagement", date: "2026-12-10", start: "11:45:00", end: "03:30:00", timeZone: "Asia/Kolkata", venue: "The Brick House, Sector 6; Kharghar", mapUrl: "https://maps.app.goo.gl/x", now: new Date("2026-11-30T00:00:00Z") });
    expect(ics).toContain("DTSTART:20261210T061500Z\r\nDTEND:20261210T091500Z");
    expect(ics).toContain("LOCATION:The Brick House\\, Sector 6\\; Kharghar");
    expect(ics).toContain("URL:https://maps.app.goo.gl/x");
    expect(ics.split("\r\n").every((line) => line.length <= 75)).toBe(true);
    expect(engagementIcs({ uid: "u2", title: "E", date: "2026-12-10", start: "11:45", end: "15:30", timeZone: "Asia/Kolkata", venue: null, mapUrl: "javascript:alert(1)" })).not.toContain("URL:");
  });
});

describe("the engagement preview", () => {
  it("keeps the engagement off the wedding invitation and lists what the card is missing", () => {
    const functions = [fn("e", "Engagement", "Engagement"), fn("w", "Muhurtham", "Wedding", { function_date: "2027-12-24" })];
    expect(inviteEvents(functions).map((event) => event.id)).toEqual(["w"]);
    expect(inviteEvents(functions, "engagement").map((event) => event.id)).toEqual(["e"]);
    expect(engagementChecklist(functions, 0)).toEqual([]);
    expect(engagementChecklist([fn("e", "Engagement", "Engagement", { start_time: null, guest_map_url: null, venue_name: "The Brick House" })], 2).map((item) => item.text)).toEqual([
      "Engagement: no start time or map link.",
      "Engagement: the card prints the venue's name, then the address after the first comma. Add the address after a comma (e.g. \"The Brick House, Sector 6, Kharghar\").",
      "2 families have no link yet: tap Make their link on the families list.",
    ]);
    expect(engagementChecklist([functions[1]!], 0)[0]!.text).toMatch(/No engagement function yet/);
  });
});
