"use client";

import { useState } from "react";
import { recordFamilyEngagementReplyAction } from "@/app/actions/family-invites";
import { Button, Card } from "@/components/ui";
import type { InviteDesk, OldEngagementReply } from "@/lib/data/family-invites";

const digits = (phone: string) => phone.replace(/\D/g, "").slice(-10);

/**
 * Replies left on the old engagement site (one shared link, matched by phone). Each can be saved
 * as a family's engagement reply here; the old site's own records aren't changed.
 */
export function OldEngagementReplies({ desk, replies }: { desk: InviteDesk; replies: OldEngagementReply[] }) {
  const invited = desk.families.filter((row) => !row.removed && row.functionIds.length > 0);
  return <Card title="Replies from the old engagement link" subtitle="These came through the shared link before personal links. Save each one as a family's reply so it's counted here.">
    {!invited.length ? <p className="field-help">Invite families to the engagement first (More → Events and guests), then match these replies to them.</p>
      : <ul className="old-replies">{replies.map((reply) => <OldReply key={reply.id} desk={desk} reply={reply} families={invited} />)}</ul>}
  </Card>;
}

function OldReply({ desk, reply, families }: { desk: InviteDesk; reply: OldEngagementReply; families: InviteDesk["families"] }) {
  const suggested = families.find((row) => row.phone && digits(row.phone) === digits(reply.phone));
  const [family, setFamily] = useState(suggested?.id ?? "");
  const [status, setStatus] = useState<{ message?: string; error?: string }>({});
  const [busy, setBusy] = useState(false);
  const chosen = families.find((row) => row.id === family);
  const save = async () => {
    if (!chosen) return;
    setBusy(true);
    const result = await recordFamilyEngagementReplyAction({ weddingId: desk.weddingId, householdId: chosen.id, attending: reply.attending, guestCount: reply.attending ? reply.guests : 0, vegCount: reply.attending && reply.dietary === "veg" ? reply.guests : 0, message: reply.message.slice(0, 1000) });
    setBusy(false);
    setStatus(result.message ? { message: `Saved as ${chosen.name}'s engagement reply.` } : result);
  };
  const id = `old-${reply.id}`;
  return <li className="old-reply">
    <div>
      <strong>{reply.name}</strong> <span className="table-secondary">{reply.phone}</span>
      <span className="table-secondary">{reply.attending ? `Coming, ${reply.guests}${reply.dietary === "veg" ? " · veg" : reply.dietary === "non-veg" ? " · non-veg" : ""}` : "Not coming"}{reply.message ? ` · “${reply.message.slice(0, 120)}”` : ""}</span>
    </div>
    <div className="old-reply-actions">
      <label className="sr-only" htmlFor={id}>Family for {reply.name}</label>
      <select id={id} className="field-control" value={family} onChange={(event) => { setFamily(event.target.value); setStatus({}); }}>
        <option value="">Choose their family…</option>
        {families.map((row) => <option key={row.id} value={row.id}>{row.name}{row.id === suggested?.id ? " (same phone)" : ""}{row.reply ? " · already replied" : ""}</option>)}
      </select>
      <Button type="button" variant="secondary" disabled={!chosen || busy} onClick={save}>{busy ? "Saving…" : "Save as their reply"}</Button>
    </div>
    {chosen?.reply && !status.message && <p className="field-help">{chosen.name} already has an engagement reply; saving replaces it.</p>}
    {status.error && <p className="field-error" role="alert">{status.error}</p>}
    {status.message && <p className="field-success" role="status">{status.message}</p>}
  </li>;
}
