"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { submitFamilyEngagementReplyAction } from "@/app/actions/family-reply";
import { engagementReplySchema, type EngagementReplyFields } from "@/lib/family-invites/rules";
import { cardDate, cardTime, venueParts } from "@/lib/invite/engagement";

export type EngagementCardProps = {
  code: string;
  family: string;
  maxGuests: number | null;
  bride: string;
  groom: string;
  event: { date: string | null; start: string | null; venue: string | null; mapUrl: string | null };
  saved: { attending: boolean; guest_count: number; veg_count: number | null; nonveg_count: number | null; message: string } | null;
  music: { src: string; title: string };
  fontClass: string;
  /** The couple's preview (Guests → Invitation): a banner, and replies are never sent. */
  preview?: boolean;
};

type Done = { name: string; attending: boolean; guests: number; veg: number; updated: boolean; preview?: boolean };
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),textarea,select,[tabindex]:not([tabindex="-1"])';
const reduceMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The engagement card, personalised for one family: their name on the cover, their guest limit,
 * and their family's reply (veg / non-veg counts). Ported from the engagement site.
 */
export function EngagementCard(props: EngagementCardProps) {
  const { code, family, bride, groom, event, saved, preview = false } = props;
  const max = Math.min(20, props.maxGuests ?? 10);
  const date = cardDate(event.date);
  const time = cardTime(event.start);
  const venue = venueParts(event.venue);
  const [open, setOpen] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [gone, setGone] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [petals, setPetals] = useState<Array<{ left: string; width: string; dx: string; r: string; duration: string; delay: string; marigold: boolean }>>([]);
  const gate = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  // ── music: starts softly with the tap on the seal; the gold button mutes it (remembered on this device)
  const audio = useRef<HTMLAudioElement>(null);
  const fade = useRef<number | null>(null);
  const want = useRef(true);
  const isPlaying = useRef(false);
  const [playing, setPlaying] = useState(false);
  function fadeTo(target: number, ms: number, done?: () => void) {
    const el = audio.current; if (!el) return;
    if (fade.current) window.clearInterval(fade.current);
    const start = el.volume, t0 = performance.now();
    fade.current = window.setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      el.volume = start + (target - start) * k;
      if (k === 1) { if (fade.current) window.clearInterval(fade.current); done?.(); }
    }, 40);
  }
  function play() {
    const el = audio.current; if (!el) return;
    el.volume = 0;
    setPlaying(true);
    el.play().then(() => fadeTo(0.6, 2500)).catch(() => setPlaying(false));
  }
  function pause() { setPlaying(false); fadeTo(0, 400, () => audio.current?.pause()); }
  function toggleMusic() {
    want.current = !playing;
    try { window.localStorage.setItem("invite-music", want.current ? "on" : "off"); } catch { /* preference only */ }
    if (want.current) play(); else pause();
  }
  useEffect(() => {
    try { want.current = window.localStorage.getItem("invite-music") !== "off"; } catch { /* preference only */ }
    // Music pauses while the page is hidden and comes back when it's shown again.
    const onVisible = () => {
      const el = audio.current; if (!el || !document.documentElement.dataset.engagementOpen) return;
      if (document.hidden) { if (fade.current) window.clearInterval(fade.current); el.pause(); }
      else if (want.current && isPlaying.current) el.play().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // ── the gate: the seal eases down and the doors part; the card comes alive behind them
  function startPetals() {
    if (reduceMotion()) return;
    const n = Math.max(14, Math.min(30, Math.round(window.innerWidth / 28)));
    const order = [...Array(n).keys()].sort(() => Math.random() - 0.5);
    setPetals(Array.from({ length: n }, (_, i) => ({
      left: `${(((i + 0.15 + Math.random() * 0.7) / n) * 100).toFixed(2)}%`,
      width: `calc(${((1.4 + Math.random() * 1.1) / 2).toFixed(2)} * clamp(7px, .9vmax, 12px))`,
      dx: `${Math.random() * 80 - 40}px`, r: `${Math.random() * 540 - 270}deg`,
      duration: `${9 + Math.random() * 8}s`, delay: `${(1.5 + (order[i]! / n) * 11 + Math.random() * 0.6).toFixed(2)}s`, marigold: i % 4 === 0,
    })));
  }
  function openInvite(instant = false) {
    if (open) return;
    setOpen(true);
    document.documentElement.dataset.engagementOpen = "1";
    if (want.current) play();
    if (instant) { setReveal(true); setGone(true); startPetals(); return; }
    window.setTimeout(() => { setReveal(true); startPetals(); }, 700);
    window.setTimeout(() => setGone(true), 1600);
  }

  // ── the reply sheet: focus moves in, Tab stays inside, Escape closes, focus returns
  const [done, setDone] = useState<Done | null>(saved ? { name: "", attending: saved.attending, guests: saved.guest_count, veg: saved.veg_count ?? 0, updated: false } : null);
  function showSheet() {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setSheet(true);
    window.setTimeout(() => (panel.current?.querySelector<HTMLElement>(done ? ".e-x" : "#e-name") ?? panel.current?.querySelector<HTMLElement>(".e-x"))?.focus({ preventScroll: true }), 350);
  }
  function hideSheet() { setSheet(false); returnFocus.current?.focus?.({ preventScroll: true }); }
  function onSheetKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") { e.preventDefault(); hideSheet(); return; }
    if (e.key !== "Tab") return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    if (e.shiftKey && document.activeElement === items[0]) { e.preventDefault(); items.at(-1)!.focus(); }
    else if (!e.shiftKey && document.activeElement === items.at(-1)) { e.preventDefault(); items[0]!.focus(); }
  }

  // Opens straight away for #open, #rsvp or reduced motion; otherwise the seal takes focus.
  const opener = useRef<{ open: (instant?: boolean) => void; sheet: () => void } | null>(null);
  useEffect(() => { opener.current = { open: openInvite, sheet: showSheet }; });
  useEffect(() => {
    const hash = window.location.hash;
    const timer = window.setTimeout(() => {
      if (/^#(open|rsvp)$/.test(hash) || reduceMotion()) { opener.current?.open(true); if (hash === "#rsvp") window.setTimeout(() => opener.current?.sheet(), 300); }
      else gate.current?.focus({ preventScroll: true });
    }, /^#(open|rsvp)$/.test(hash) ? 0 : 400);
    return () => window.clearTimeout(timer);
  }, []);
  // The page stays still until the doors open.
  useEffect(() => {
    const html = document.documentElement;
    html.style.overflow = open ? "" : "hidden";
    return () => { html.style.overflow = ""; delete html.dataset.engagementOpen; };
  }, [open]);

  // ── the form
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [attending, setAttending] = useState<"accept" | "decline" | "">(saved ? (saved.attending ? "accept" : "decline") : "");
  const [guests, setGuests] = useState(saved?.attending ? Math.min(saved.guest_count, max) : 1);
  const [veg, setVeg] = useState<number | null>(saved?.attending ? saved.veg_count : null);
  const [message, setMessage] = useState(saved?.message ?? "");
  const [errors, setErrors] = useState<Partial<Record<EngagementReplyFields, string>>>({});
  const [formError, setFormError] = useState("");
  const [sending, setSending] = useState(false);
  const changeGuests = (next: number) => { const value = Math.max(1, Math.min(max, next)); setGuests(value); setVeg((current) => (current === null ? null : Math.min(current, value))); };
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sending) return;
    if (String(new FormData(e.currentTarget).get("website") ?? "")) return; // bots fill this in; people never see it
    setFormError("");
    const checked = engagementReplySchema(props.maxGuests).safeParse({ fullName: name, phone, attending, guestCount: attending === "accept" ? guests : 0, vegCount: veg ?? 0, message });
    const found: Partial<Record<EngagementReplyFields, string>> = {};
    if (!checked.success) for (const issue of checked.error.issues) { const key = issue.path[0] as EngagementReplyFields; found[key] ??= issue.message; }
    if (attending === "accept" && veg === null) found.vegCount = "Tell us how many of you are veg (0 if no one is).";
    if (Object.keys(found).length || !checked.success) {
      setErrors(found);
      const first = Object.keys(found)[0];
      if (first) panel.current?.querySelector<HTMLElement>(`[data-field="${first}"]`)?.focus();
      return;
    }
    setErrors({});
    const value = checked.data;
    if (preview) { setDone({ name: value.fullName, attending: value.attending, guests: value.guestCount, veg: value.vegCount, updated: false, preview: true }); return; }
    setSending(true);
    try {
      const result = await submitFamilyEngagementReplyAction(code, { fullName: value.fullName, phone: value.phone, attending, guestCount: value.guestCount, vegCount: value.vegCount, message: value.message });
      if (result.status === "saved") { setDone({ name: value.fullName, attending: value.attending, guests: value.guestCount, veg: value.vegCount, updated: Boolean(saved) }); window.setTimeout(() => panel.current?.querySelector<HTMLElement>(".e-x")?.focus({ preventScroll: true }), 50); return; }
      if (result.status === "invalid") {
        const field = (result.field ?? "") as EngagementReplyFields;
        setErrors(field === "guestCount" ? { guestCount: `Up to ${max} guests for your family.` } : field === "phone" ? { phone: "Please enter a valid phone number." } : field === "fullName" ? { fullName: "Please enter your full name." } : field === "vegCount" ? { vegCount: "Veg can't be more than the number coming." } : {});
        setFormError("Please check the highlighted fields.");
        return;
      }
      setFormError(result.status === "busy" ? "Too many attempts. Please wait a few minutes and try again." : "Your reply couldn't be saved. Please try again later, or reply to the family directly.");
    } catch {
      setFormError("You seem to be offline. Check your connection and try again.");
    } finally { setSending(false); }
  };
  const field = (key: EngagementReplyFields) => (errors[key] ? " e-bad" : "");

  const when = [date ? `${date.weekday.charAt(0)}${date.weekday.slice(1).toLowerCase()}, ${date.day}${date.suffix} ${date.monthYear.charAt(0)}${date.monthYear.slice(1).toLowerCase()}` : null, time?.toLowerCase().replace(" onwards", " onwards")].filter(Boolean).join(", ");
  const label = `Engagement ceremony. With the blessings of our families, we warmly invite you to join us in celebrating the engagement of ${bride} and ${groom}${when ? `, on ${when}` : ""}${venue ? `, at ${venue.title}${venue.line ? `, ${venue.line}` : ""}` : ""}.`;
  const nonveg = veg === null ? null : guests - veg;
  const firstName = (done?.name ?? "").split(" ")[0];

  return <div className={`e-root ${props.fontClass}${open ? " e-open" : ""}${reveal ? " e-reveal" : ""}${gone ? " e-gone" : ""}${sheet ? " e-rsvp-open" : ""}`}>
    <div className="e-backdrop" aria-hidden="true" />
    {preview && <p role="note" className="e-preview">Preview for {family} · replies here aren&rsquo;t saved</p>}

    {/* Opening gate */}
    <div ref={gate} className={`e-gate${pressed ? " e-pressed" : ""}`} role="button" tabIndex={0} aria-label={`Invitation for ${family}. Open the invitation. Press Enter or Space.`}
      onClick={() => openInvite()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInvite(); } }}
      onPointerDown={() => setPressed(true)} onPointerUp={() => setPressed(false)} onPointerLeave={() => setPressed(false)} onPointerCancel={() => setPressed(false)}>
      <div className="e-door e-l" /><div className="e-door e-r" />
      <div className="e-seal">
        {/* eslint-disable-next-line @next/next/no-img-element -- the wax seal is a fixed, preloaded artwork */}
        <span className="e-ring"><img src="/engagement/seal-gold.webp" width={640} height={640} alt="Gold wax seal with the SS monogram" decoding="async" fetchPriority="high" /><span className="e-shine" aria-hidden="true" /></span>
        <p className="e-dear">Dear {family},</p>
        <p>You&rsquo;re invited</p>
        <div className="e-tap" aria-hidden="true">TAP TO OPEN · WITH MUSIC</div>
      </div>
    </div>

    <main className="e-main">
      <div className="e-card">
        <div className="e-paper e-bg" aria-hidden="true" />
        <svg className="e-deco e-deco-tl" viewBox="0 0 736 1308" preserveAspectRatio="xMinYMin meet" aria-hidden="true">
          <g className="e-a e-in-leaf"><image className="e-sway-leaf e-loop" href="/engagement/banana-leaf.png" x="0" y="67" width="326" height="350" /></g>
          <g className="e-a e-in-banana"><image className="e-sway-banana e-loop" href="/engagement/bananas.png" x="0" y="415" width="164" height="239" /></g>
        </svg>
        <svg viewBox="0 0 736 1308" preserveAspectRatio="xMaxYMin meet" aria-hidden="true">
          <g className="e-a e-in-lamp1"><image className="e-swing1 e-loop" href="/engagement/lamp-left.png" x="480" y="0" width="100" height="229" /></g>
          <g className="e-a e-in-lamp2"><image className="e-swing2 e-loop" href="/engagement/lamp-right.png" x="615" y="0" width="100" height="338" /></g>
        </svg>
        <svg className="e-deco e-deco-bl" viewBox="0 0 736 1308" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
          <defs><radialGradient id="e-halo"><stop offset="0" stopColor="#ffd98a" stopOpacity=".9" /><stop offset="1" stopColor="#ffd98a" stopOpacity="0" /></radialGradient></defs>
          <g className="e-a e-in-ganesha">
            <ellipse className="e-glow e-loop" cx="125" cy="960" rx="70" ry="80" fill="url(#e-halo)" />
            <image href="/engagement/ganesha-lamp.png" x="0" y="886" width="285" height="422" />
          </g>
        </svg>
        <svg viewBox="0 0 736 1308" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
          <g className="e-a e-in-lotus"><image className="e-bob e-loop" href="/engagement/lotus-pot-right.png" x="445" y="1230" width="167" height="78" /></g>
          <g className="e-a e-in-bird">
            <ellipse className="e-glow e-loop" cx="668" cy="1080" rx="45" ry="50" fill="url(#e-halo)" style={{ animationDelay: "3.4s" }} />
            <image href="/engagement/bird-lamp.png" x="612" y="1052" width="114" height="256" />
          </g>
        </svg>
        <svg viewBox="0 0 736 1308" preserveAspectRatio="xMidYMid meet" role="img" aria-label={label}>
          <g transform="translate(-13 0)">
            <image className="e-a e-t e-t0" href="/engagement/monogram.webp" x="339.5" y="184" width="83" height="86" preserveAspectRatio="xMidYMid meet" />
            <g textAnchor="middle" fill="#4b1519">
              <text className="e-a e-t e-t1" x="381" y="334" fill="#3c4a19" stroke="#3c4a19" strokeWidth=".7" strokeLinejoin="round"><tspan className="e-ff-pinyon" fontSize="66" strokeWidth="1.8">E</tspan><tspan className="e-ff-marcellus" fontSize="41">NGAGEMENT</tspan></text>
              <text className="e-a e-t e-t1 e-ff-marcellus" x="381" y="382" fill="#3c4a19" stroke="#3c4a19" strokeWidth=".7" strokeLinejoin="round"><tspan fontSize="50">C</tspan><tspan fontSize="41">EREMONY</tspan></text>
              <g className="e-ff-sans" fontWeight="500" fontSize="22.5" fill="#48551d">
                <text className="e-a e-t e-t2" x="381" y="434">With the blessings of our families,</text>
                <text className="e-a e-t e-t3" x="381" y="463">we warmly invite you to join us</text>
                <text className="e-a e-t e-t4" x="381" y="492">in celebrating the engagement of</text>
              </g>
              <g className="e-ff-vibes" fill="#4b1519">
                <text className="e-a e-t e-t5" x="379" y="568" fontSize="62.5" stroke="#4b1519" strokeWidth="1.8" strokeLinejoin="round">{bride}</text>
                <text className="e-a e-t e-t6" x="378" y="616" fontSize="43.75">&amp;</text>
                <text className="e-a e-t e-t7" x="377" y="672" fontSize="62.5" stroke="#4b1519" strokeWidth="1.8" strokeLinejoin="round">{groom}</text>
              </g>
              <g className="e-ff-sans">
                <text className="e-a e-t e-t8" x="381" y="720" fontSize="21" fontWeight="500" fill="#48551d">on</text>
                {date ? <>
                  <text className="e-a e-t e-t8" x="381" y="750" fontSize="18.5" fontWeight="700" letterSpacing="5" fill="#48551d">{date.weekday}</text>
                  <text className="e-a e-t e-t9" x="381" y="786" fontSize="32" fontWeight="700" letterSpacing="1" fill="#3c4a19">{date.day}<tspan fontSize="18" dy="-12">{date.suffix}</tspan><tspan dy="12"> {date.monthYear}</tspan></text>
                </> : <text className="e-a e-t e-t9" x="381" y="786" fontSize="26" fontWeight="700" fill="#3c4a19">DATE TO BE ANNOUNCED</text>}
                {time && <text className="e-a e-t e-t10" x="381" y="817" fontSize="21.5" fontWeight="600" letterSpacing="1" fill="#48551d">{time}</text>}
              </g>
              {date && <a className="e-a e-t e-t10 e-callink" href={preview ? undefined : `/i/${code}/engagement/calendar`} aria-label="Add the engagement to your calendar" aria-disabled={preview || undefined}>
                <rect x="283" y="827" width="196" height="32" rx="16" fill="transparent" />
                <g transform="translate(288 832)" fill="none" stroke="#8a5d22" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="1" y="3" width="18" height="17" rx="2.5" /><path d="M1 8.5h18M6 1v4M14 1v4M10 11.5v6M7 14.5h6" />
                </g>
                <text className="e-ff-sans" x="315" y="849" textAnchor="start" fontSize="16.5" fontWeight="700" letterSpacing="1.5" fill="#8a5d22" textDecoration="underline">ADD TO CALENDAR</text>
              </a>}
              {venue && <g className="e-ff-sans" fill="#48551d">
                <text className="e-a e-t e-t11" x="381" y="895" fontSize="22.5" fontWeight="500">Venue:</text>
                <text className="e-a e-t e-t12" x="381" y="924" fontSize="22.5" fontWeight="600">{venue.title}</text>
                {venue.line && <text className="e-a e-t e-t13" x="381" y="948" fontSize="19" fontWeight="500">{venue.line}</text>}
              </g>}
            </g>
            <defs><linearGradient id="e-btnGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c9a04f" /><stop offset="1" stopColor="#9c6e28" /></linearGradient></defs>
            {event.mapUrl && /^https:\/\//.test(event.mapUrl) && <a className="e-a e-t e-t15 e-cardbtn" href={event.mapUrl} target="_blank" rel="noopener noreferrer" aria-label={`Get directions to ${venue?.title ?? "the venue"} (opens in a new tab)`}>
              <rect x="221" y="978" width="320" height="66" rx="33" fill="url(#e-btnGold)" stroke="#8a5d22" strokeWidth="1.5" style={{ filter: "drop-shadow(0 3px 5px rgba(90,55,15,.3))" }} />
              <rect x="226" y="983" width="310" height="56" rx="28" fill="none" stroke="#f3dca2" strokeOpacity=".55" strokeWidth="1" />
              <g transform="translate(271 996)" fill="none" stroke="#fff8ea" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 30s11-9.5 11-18.5a11 11 0 1 0-22 0C3 20.5 14 30 14 30z" /><circle cx="14" cy="11.5" r="4" />
              </g>
              <text className="e-ff-sans" x="407" y="1019" textAnchor="middle" fontWeight="700" fontSize="24" letterSpacing="1" fill="#fff8ea">OPEN IN MAPS</text>
            </a>}
            <a className="e-a e-t e-t16 e-cardbtn" href="#rsvp" role="button" aria-label="RSVP: reply to the invitation" onClick={(e) => { e.preventDefault(); showSheet(); }} onKeyDown={(e) => { if (e.key === " ") { e.preventDefault(); showSheet(); } }}>
              <rect x="241" y="1060" width="280" height="54" rx="27" fill="#fbf7ef" fillOpacity=".85" stroke="#b4853a" strokeWidth="1.6" />
              <g transform="translate(319 1073)" fill="none" stroke="#8a5d22" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <rect x="1.5" y="4" width="25" height="19" rx="2.5" /><path d="M2.5 6l11.5 8.5L25.5 6" />
              </g>
              <text className="e-ff-sans" x="417" y="1095" textAnchor="middle" fontWeight="700" fontSize="20" letterSpacing="1.5" fill="#4b1519">RSVP</text>
            </a>
          </g>
        </svg>
        <div className="e-petals" aria-hidden="true">
          {petals.map((petal, i) => <i key={i} className={`e-petal${petal.marigold ? " e-m" : ""}`} style={{ left: petal.left, width: petal.width, animationDuration: petal.duration, animationDelay: petal.delay, ["--dx" as string]: petal.dx, ["--r" as string]: petal.r }} />)}
        </div>
      </div>
    </main>

    <div className={`e-sheet${sheet ? " e-show" : ""}`} aria-hidden={!sheet} onKeyDown={onSheetKey}>
      <div className="e-shade" onClick={hideSheet} />
      <div ref={panel} className="e-panel" role="dialog" aria-modal="true" aria-labelledby="e-rsvp-title">
        <button className="e-x" type="button" aria-label="Close" onClick={hideSheet}>&times;</button>
        <h2 id="e-rsvp-title">RSVP</h2>
        <p className="e-sub">Replying for {family}</p>
        {done ? <div className="e-done" role="status">
          <div className="e-tick"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></div>
          <div className="e-script">Thank you{firstName ? `, ${firstName}` : ""}!</div>
          {done.preview && <p className="e-note">Preview: this reply was not sent or saved.</p>}
          <p>{done.name ? (done.updated ? "Your reply has been updated. " : "Your reply has been received. ") : "Your family's reply is saved. "}{done.attending ? `We can't wait to celebrate with you${date ? ` on ${date.day}${date.suffix} ${date.monthYear.split(" ")[0]!.charAt(0)}${date.monthYear.split(" ")[0]!.slice(1).toLowerCase()}` : ""}.` : "We'll miss you, and we're grateful for your wishes."}</p>
          <div className="e-summary">
            <div><span>Reply</span><b>{done.attending ? "Joyfully accepts" : "Regretfully declines"}</b></div>
            {done.attending && <div><span>Guests</span><b>{done.guests}</b></div>}
            {done.attending && <div><span>Food</span><b>{[done.veg ? `${done.veg} veg` : "", done.guests - done.veg ? `${done.guests - done.veg} non-veg` : ""].filter(Boolean).join(", ")}</b></div>}
          </div>
          <p className="e-note">Plans changed? Anyone in your family can change the reply from this link.</p>
          <button className="e-linkbtn" type="button" onClick={() => { setDone(null); window.setTimeout(() => panel.current?.querySelector<HTMLElement>("#e-name")?.focus(), 50); }}>Change our reply</button>
        </div> : <form noValidate onSubmit={submit} className={attending === "accept" ? "e-attending" : undefined}>
          <div className={`e-f${field("fullName")}`}><label htmlFor="e-name">Your name</label>
            <input id="e-name" data-field="fullName" type="text" autoComplete="name" maxLength={120} required value={name} onChange={(e) => { setName(e.target.value); setErrors((all) => ({ ...all, fullName: undefined })); }} aria-invalid={Boolean(errors.fullName) || undefined} aria-describedby={errors.fullName ? "e-err-name" : undefined} />
            {errors.fullName && <p className="e-err" id="e-err-name">{errors.fullName}</p>}</div>
          <div className={`e-f${field("phone")}`}><label htmlFor="e-phone">Phone number</label>
            <input id="e-phone" data-field="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={22} placeholder="98765 43210" required value={phone} onChange={(e) => { setPhone(e.target.value); setErrors((all) => ({ ...all, phone: undefined })); }} aria-invalid={Boolean(errors.phone) || undefined} aria-describedby={`e-phone-hint${errors.phone ? " e-err-phone" : ""}`} />
            <p className="e-hint" id="e-phone-hint">So we can reach you about the day. Outside India? Start with + and your country code.</p>
            {errors.phone && <p className="e-err" id="e-err-phone">{errors.phone}</p>}</div>
          <fieldset className={`e-f${field("attending")}`}><legend>Will you join us?</legend>
            <div className="e-choices">
              <label className="e-choice"><input type="radio" name="e-att" data-field="attending" value="accept" checked={attending === "accept"} onChange={() => { setAttending("accept"); setErrors((all) => ({ ...all, attending: undefined })); }} />Joyfully accept<small>We&rsquo;ll be there</small></label>
              <label className="e-choice"><input type="radio" name="e-att" value="decline" checked={attending === "decline"} onChange={() => { setAttending("decline"); setErrors((all) => ({ ...all, attending: undefined })); }} />Regretfully decline<small>We can&rsquo;t make it</small></label>
            </div>
            {errors.attending && <p className="e-err">{errors.attending}</p>}</fieldset>
          {attending === "accept" && <>
            <div className={`e-f${field("guestCount")}`}><label id="e-l-guests">How many of you are coming?</label>
              <div className="e-stepper" role="group" aria-labelledby="e-l-guests">
                <button type="button" data-field="guestCount" aria-label="One fewer guest" disabled={guests <= 1} onClick={() => changeGuests(guests - 1)}>&minus;</button>
                <output aria-live="polite">{guests}</output>
                <button type="button" aria-label="One more guest" disabled={guests >= max} onClick={() => changeGuests(guests + 1)}>+</button>
              </div>
              <p className="e-hint" aria-live="polite">{guests >= max ? `Up to ${max} ${max === 1 ? "guest" : "guests"} for your family.` : ""}</p>
              {errors.guestCount && <p className="e-err">{errors.guestCount}</p>}</div>
            <div className={`e-f${field("vegCount")}`}><label id="e-l-veg">How many of you are veg?</label>
              <div className="e-stepper" role="group" aria-labelledby="e-l-veg" aria-describedby="e-veg-hint">
                <button type="button" data-field="vegCount" aria-label="One fewer veg" disabled={veg === null || veg <= 0} onClick={() => { setVeg((veg ?? 0) - 1); setErrors((all) => ({ ...all, vegCount: undefined })); }}>&minus;</button>
                <output aria-live="polite">{veg ?? "–"}</output>
                <button type="button" aria-label="One more veg" disabled={veg !== null && veg >= guests} onClick={() => { setVeg(veg === null ? 0 : veg + 1); setErrors((all) => ({ ...all, vegCount: undefined })); }}>+</button>
              </div>
              <p className="e-hint" id="e-veg-hint" aria-live="polite">{nonveg === null ? "Tap + to set the number (0 if no one is veg)." : `${veg} veg, ${nonveg} non-veg`}</p>
              {errors.vegCount && <p className="e-err">{errors.vegCount}</p>}</div>
          </>}
          <div className="e-f"><label htmlFor="e-msg">A message for the couple <span className="e-optional">(optional)</span></label>
            <textarea id="e-msg" maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} /></div>
          <div className="e-hp" aria-hidden="true"><label>Website <input name="website" tabIndex={-1} autoComplete="off" /></label></div>
          <button className="e-send" type="submit" disabled={sending}>{sending ? "Sending…" : "Send reply"}</button>
          <p className="e-formerr" role="alert">{formError}</p>
        </form>}
      </div>
    </div>

    <audio ref={audio} src={props.music.src} loop preload="none" onPlay={() => { isPlaying.current = true; setPlaying(true); }} onPause={() => { if (!document.hidden) { isPlaying.current = false; setPlaying(false); } }} />
    <button className={`e-music${playing ? "" : " e-muted"}`} type="button" aria-label={playing ? "Mute music" : "Play music"} aria-pressed={!playing} onClick={toggleMusic}>
      <svg className="e-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
      <svg className="e-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /><path d="M3 3l18 18" /></svg>
    </button>
  </div>;
}
