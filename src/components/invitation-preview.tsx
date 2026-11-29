"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ExternalLink, Laptop, MessageCircle, Smartphone } from "lucide-react";
import { Card } from "@/components/ui";
import { useRememberedState } from "@/components/use-remembered";
import { inviteLink } from "@/lib/family-invites/rules";
import { SAMPLE_FAMILY, type ChecklistItem } from "@/lib/family-invites/preview";
import { DEFAULT_ENGAGEMENT_SITE, OCCASION_LABELS, OCCASIONS, type Occasion } from "@/lib/family-invites/rules";
import type { PreviewFamily } from "@/lib/data/invitation-preview";

const DEVICES = ["phone", "computer"] as const;

/**
 * Guests → Invitation: the invitation a family sees, shown from this app in a frame (the preview
 * page never sends replies), with a family picker, phone or computer width, quick actions and
 * the list of what's still missing.
 */
export function InvitationPreviewPanel({ occasion = "wedding", engagementSite = DEFAULT_ENGAGEMENT_SITE, families, selected, checklist, canSeeFunctions, eventCount, editor, draftVersion }: { occasion?: Occasion; engagementSite?: string; families: PreviewFamily[]; selected: string; checklist: ChecklistItem[]; canSeeFunctions: boolean; eventCount: number; editor?: ReactNode; draftVersion?: string | null }) {
  const router = useRouter();
  const [device, setDevice] = useRememberedState("invitation-device", "phone", DEVICES, false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const family = families.find((item) => item.id === selected) ?? null;
  // Relative, so the server and the browser render the same address.
  const link = family?.code && !family.linkOff ? (occasion === "engagement" ? `${engagementSite}/f/${family.code}` : `/i/${family.code}`) : null;
  // The draft's save time is in the address, so the preview reloads after each save.
  // The engagement card is the engagement site itself, opened for the family in its preview mode (replies aren't sent).
  const src = occasion === "engagement"
    ? `${engagementSite}/${family?.code && !family.linkOff ? `f/${family.code}` : ""}?preview=1`
    : `/invitation-preview?family=${encodeURIComponent(selected)}${draftVersion ? `&v=${encodeURIComponent(draftVersion)}` : ""}`;
  const at = (next: { family?: string; occasion?: Occasion }) => `/guests/invitation?family=${encodeURIComponent(next.family ?? selected)}&occasion=${next.occasion ?? occasion}`;

  const copy = async () => {
    if (!family?.code) return;
    const full = inviteLink(window.location.origin, family.code, occasion, engagementSite);
    try { await navigator.clipboard.writeText(full); setCopied(true); setCopyError(""); window.setTimeout(() => setCopied(false), 2000); }
    catch { setCopyError(`Copy didn't work. The link is ${full}`); }
  };

  return <div className="invite-preview">
    <nav className="segmented occasion-switch" aria-label="Occasion">
      {OCCASIONS.map((item) => <Link key={item} href={at({ occasion: item })} className={item === occasion ? "is-active" : undefined} aria-current={item === occasion ? "page" : undefined}>{OCCASION_LABELS[item]}</Link>)}
    </nav>
    <div className="invite-preview-bar">
      <div className="field">
        <label className="field-label" htmlFor="preview-family">See it as</label>
        <select id="preview-family" className="field-control" value={selected} onChange={(event) => router.replace(at({ family: event.target.value }), { scroll: false })}>
          <option value={SAMPLE_FAMILY}>Sample family (every event)</option>
          {families.map((item) => <option key={item.id} value={item.id}>{item.name}{item.linkOff ? " (link turned off)" : !item.code ? " (no link yet)" : ""}</option>)}
        </select>
      </div>
      <div className="segmented" role="group" aria-label="Preview size">
        <button type="button" aria-pressed={device === "phone"} className={device === "phone" ? "is-active" : undefined} onClick={() => setDevice("phone")}><Smartphone size={15} aria-hidden="true" /> Phone</button>
        <button type="button" aria-pressed={device === "computer"} className={device === "computer" ? "is-active" : undefined} onClick={() => setDevice("computer")}><Laptop size={15} aria-hidden="true" /> Computer</button>
      </div>
    </div>

    {family && <div className="invite-preview-actions">
      {link ? <>
        <button type="button" className="button button-secondary" onClick={copy}>{copied ? <><Check size={15} aria-hidden="true" /> Copied</> : <><Copy size={15} aria-hidden="true" /> Copy their link</>}</button>
        <a className="button button-secondary" href={link} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} aria-hidden="true" /> Open as {family.name}</a>
      </> : <p className="field-help">{family.linkOff ? "Their link is turned off." : "They don't have a link yet."} You can still preview what they&apos;ll see.</p>}
      <Link className="button button-secondary" href={`/guests/simple?occasion=${occasion}#families`}><MessageCircle size={15} aria-hidden="true" /> Invite from the families list</Link>
      {copyError && <p className="field-error" role="alert">{copyError}</p>}
    </div>}
    {family && link && <p className="field-help">&ldquo;Open as&rdquo; opens their real link: a reply sent there is saved as theirs.</p>}

    <div className="invite-preview-layout">
      <div className={`invite-frame invite-frame-${device}`}>
        {/* Same-site frame only: the preview page allows this app, and nothing else, to show it. */}
        <iframe key={src} src={src} title={`Invitation preview for ${family?.name ?? "the sample family"}`} loading="lazy" referrerPolicy="no-referrer" />
      </div>
      <div className="invite-side">
      {editor}
      <Card title="Still to fill in" subtitle={checklist.length ? "Families don't see these notes. Each one is left out of the invitation until it's filled in." : undefined} className="invite-checklist">
        {!canSeeFunctions && <p className="field-help">Events need Plan access to show here; families still see them on their link.</p>}
        {canSeeFunctions && family && eventCount === 0 && <p className="field-error">{family.name} isn&apos;t invited to any events yet, so their invitation has none. Choose them under More → Events and guests.</p>}
        {checklist.length ? <ul>{checklist.map((item) => <li key={item.text}>{item.href ? <Link href={item.href}>{item.text}</Link> : item.text}</li>)}</ul>
          : <p className="field-success">Everything is filled in.</p>}
        <p className="field-help">Events come from Plan → Functions; everything else is under Wording.</p>
      </Card>
      </div>
    </div>
  </div>;
}
