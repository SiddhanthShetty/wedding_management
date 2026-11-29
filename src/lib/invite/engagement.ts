/**
 * The engagement card's words that come from Plan → Functions (date, time, venue), and its
 * "Add to calendar" file. Pure, so they can be tested.
 */
import { zonedDateTimeToUtc } from "@/lib/invite/datetime";

const ordinal = (day: number) => (day % 100 >= 11 && day % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th"));

/** "2026-12-10" → THURSDAY / 10 th / DECEMBER 2026, as the card prints it. */
export function cardDate(date: string | null): { weekday: string; day: number; suffix: string; monthYear: string } | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d, 12));
  const fmt = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", ...options }).format(at).toUpperCase();
  return { weekday: fmt({ weekday: "long" }), day: d, suffix: ordinal(d), monthYear: `${fmt({ month: "long" })} ${y}` };
}

/** "11:45:00" → "11:45 AM ONWARDS". */
export function cardTime(time: string | null): string | null {
  if (!time || !/^\d{2}:\d{2}/.test(time)) return null;
  const [hh, mm] = time.slice(0, 5).split(":").map(Number) as [number, number];
  return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"} ONWARDS`;
}

/** "The Brick House, Sector 6, Kharghar, …" → the venue's name, and the address under it. */
export function venueParts(venue: string | null): { title: string; line: string } | null {
  const text = (venue ?? "").trim();
  if (!text) return null;
  const at = text.indexOf(",");
  return at < 0 ? { title: text.toUpperCase(), line: "" } : { title: text.slice(0, at).trim().toUpperCase(), line: text.slice(at + 1).trim() };
}

const icsText = (value: string) => value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsStamp = (at: Date) => at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** Long lines are folded at 73 characters, as calendar files require. */
const fold = (line: string) => line.match(/.{1,73}/g)!.join("\r\n ");

/**
 * An .ics event for the engagement. With no end time, or one that isn't after the start (like
 * 03:30 for an 11:30 start), the event lasts three hours.
 */
export function engagementIcs(input: { uid: string; title: string; date: string; start: string | null; end: string | null; timeZone: string; venue: string | null; mapUrl: string | null; now?: Date }): string {
  const start = zonedDateTimeToUtc(input.date, (input.start ?? "10:00").slice(0, 5), input.timeZone);
  const ending = input.end ? zonedDateTimeToUtc(input.date, input.end.slice(0, 5), input.timeZone) : null;
  const end = ending && ending > start ? ending : new Date(start.getTime() + 3 * 60 * 60 * 1000);
  const description = input.mapUrl ? `Directions: ${input.mapUrl}` : "";
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Wedding Desk//Engagement//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT", `UID:${input.uid}`, `DTSTAMP:${icsStamp(input.now ?? new Date())}`, `DTSTART:${icsStamp(start)}`, `DTEND:${icsStamp(end)}`,
    fold(`SUMMARY:${icsText(input.title)}`), ...(input.venue ? [fold(`LOCATION:${icsText(input.venue)}`)] : []), ...(description ? [fold(`DESCRIPTION:${icsText(description)}`)] : []),
    ...(input.mapUrl && /^https:\/\//.test(input.mapUrl) ? [fold(`URL:${input.mapUrl}`)] : []),
    "BEGIN:VALARM", "TRIGGER:-P1D", "ACTION:DISPLAY", "DESCRIPTION:Engagement tomorrow", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
}
