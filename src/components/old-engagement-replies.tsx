"use client";

import { useState } from "react";
import { matchOldEngagementReplyAction } from "@/app/actions/family-invites";
import { Button, Card } from "@/components/ui";
import type { InviteDesk, OldEngagementReply } from "@/lib/data/family-invites";

const digits = (phone: string) => phone.replace(/\D/g, "").slice(-10);

/**
 * Replies from the engagement site's general link (its replies page keeps working). Each counts in the
 * totals until it's matched to a family; matching saves it as that family's engagement reply, so it's
 * counted once, with the family. The site's own records are kept.
 */
export function OldEngagementReplies({ desk, replies }: { desk: InviteDesk; replies: OldEngagementReply[] }) {
  const invited = desk.families.filter((row) => !row.removed && row.functionIds.length > 0);
  const open = replies.filter((reply) => !reply.matched_household_id).length;
  return <Card id="general-link" title="Replies from the general link" subtitle={`From the engagement site's own link and replies page. ${open ? `${open} not yet matched to a family.` : "All matched to families."}`}>
    {desk.canEdit && !invited.length && <p className="field-help">Invite families to the engagement first (More → Events and guests), then match these replies to them.</p>}
    <ul className="old-replies">{replies.map((reply) => <OldReply key={reply.id} desk={desk} reply={reply} families={invited} />)}</ul>
  </Card>;
}

function OldReply({ desk, reply, families }: { desk: InviteDesk; reply: OldEngagementReply; families: InviteDesk["families"] }) {
  const suggested = families.find((row) => row.phone && digits(row.phone) === digits(reply.phone));
  const [family, setFamily] = useState(suggested?.id ?? "");
  const [status, setStatus] = useState<{ message?: string; error?: string }>({});
  const [busy, setBusy] = useState(false);
  const chosen = families.find((row) => row.id === family);
  const run = async (householdId: string | null) => {
    setBusy(true);
    setStatus(await matchOldEngagementReplyAction({ weddingId: desk.weddingId, rsvpId: reply.id, householdId }));
    setBusy(false);
  };
  const id = `general-${reply.id}`;
  return <li className="old-reply">
    <div>
      <strong>{reply.name}</strong> <span className="table-secondary">{reply.phone}</span>
      <span className="table-secondary">{reply.attending ? `Coming, ${reply.guests}${reply.dietary === "veg" ? " · veg" : reply.dietary === "non-veg" ? " · non-veg" : ""}` : "Not coming"}{reply.message ? ` · “${reply.message.slice(0, 120)}”` : ""}</span>
      {reply.matched_household_id && <span className="status status-confirmed"><span aria-hidden="true">✓</span>Matched to {reply.matched_family ?? "a family"}</span>}
    </div>
    {desk.canEdit && (reply.matched_household_id
      ? <div className="old-reply-actions"><Button type="button" variant="secondary" disabled={busy} onClick={() => run(null)}>{busy ? "Saving…" : "Undo match"}</Button></div>
      : families.length > 0 && <div className="old-reply-actions">
        <label className="sr-only" htmlFor={id}>Family for {reply.name}</label>
        <select id={id} className="field-control" value={family} onChange={(event) => { setFamily(event.target.value); setStatus({}); }}>
          <option value="">Choose their family…</option>
          {families.map((row) => <option key={row.id} value={row.id}>{row.name}{row.id === suggested?.id ? " (same phone)" : ""}{row.reply ? " · already replied" : ""}</option>)}
        </select>
        <Button type="button" variant="secondary" disabled={!chosen || busy} onClick={() => run(chosen!.id)}>{busy ? "Saving…" : "Match to this family"}</Button>
      </div>)}
    {!reply.matched_household_id && chosen?.reply && !status.message && <p className="field-help">{chosen.name} already has an engagement reply; matching replaces it with this one.</p>}
    {status.error && <p className="field-error" role="alert">{status.error}</p>}
    {status.message && <p className="field-success" role="status">{status.message}</p>}
  </li>;
}
