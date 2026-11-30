/** Engagement rules: occasions, links and messages, the reply form, food counts, the card's words and its calendar file. */
import { describe, expect, it } from "vitest";
import { DEFAULT_ENGAGEMENT_SITE, engagementReplySchema, engagementSiteFrom, foodText, inviteLink, mealsByFunction, occasionMessage, occasionOf, parseOccasion } from "../src/lib/family-invites/rules";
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

  it("gives each family one code: the wedding link here, the engagement card on the engagement site", () => {
    expect(inviteLink("https://app.example/", "ABCDEFGHJKLM")).toBe("https://app.example/i/ABCDEFGHJKLM");
    expect(inviteLink("https://app.example", "ABCDEFGHJKLM", "engagement")).toBe("https://sweekruti-siddhanth-engagement.vercel.app/f/ABCDEFGHJKLM");
    expect(inviteLink("https://app.example", "ABCDEFGHJKLM", "engagement", "https://engagement.example")).toBe("https://engagement.example/f/ABCDEFGHJKLM");
  });

  it("only takes an https engagement site address, without a path", () => {
    expect(engagementSiteFrom("https://engagement.example/some/path")).toBe("https://engagement.example");
    expect(engagementSiteFrom("http://engagement.example")).toBe(DEFAULT_ENGAGEMENT_SITE);
    expect(engagementSiteFrom("javascript:alert(1)")).toBe(DEFAULT_ENGAGEMENT_SITE);
    expect(engagementSiteFrom(undefined)).toBe(DEFAULT_ENGAGEMENT_SITE);
  });

  it("writes the engagement invitation, and the same reminder for both", () => {
    expect(occasionMessage("engagement", "invite", "Rao family", "LINK", "Sweekruti & Siddhanth")).toBe("Dear Rao family,\n\nWith the blessings of our elders and the love of our families, we invite you to be part of the engagement celebration of *Sweekruti & Siddhanth*.\n\nYour invitation, including the date, venue and RSVP details:\n\n❤️ LINK\n\nYour presence and blessings would mean a lot to us.");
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

describe("the engagement preview", () => {
  it("keeps the engagement off the wedding invitation and lists what the card is missing", () => {
    const functions = [fn("e", "Engagement", "Engagement"), fn("w", "Muhurtham", "Wedding", { function_date: "2027-12-24" })];
    expect(inviteEvents(functions).map((event) => event.id)).toEqual(["w"]);
    expect(inviteEvents(functions, "engagement").map((event) => event.id)).toEqual(["e"]);
    expect(engagementChecklist(functions, 0)).toEqual([]);
    expect(engagementChecklist([fn("e", "Engagement", "Engagement", { start_time: null, guest_map_url: null, venue_name: "The Brick House" })], 2).map((item) => item.text)).toEqual([
      "Engagement: no start time or map link.",
      "2 families have no link yet: tap Make their link on the families list.",
    ]);
    expect(engagementChecklist([functions[1]!], 0)[0]!.text).toMatch(/No engagement function yet/);
  });
});
