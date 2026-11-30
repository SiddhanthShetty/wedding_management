"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { CheckCircle2, Download, FileSpreadsheet, HardDrive, Table2, Upload } from "lucide-react";
import { importFamiliesAction, type ImportFamiliesResult } from "@/app/actions/family-invites";
import { Button, Card, EmptyState } from "@/components/ui";
import type { ImportContext } from "@/lib/data/family-invites";
import { checkImport, FIELD_LABELS, guessMapping, MAX_IMPORT_FAMILIES, MAX_IMPORT_ROWS, type ImportGrid, type ImportMapping, type MappedField, type Side } from "@/lib/family-invites/import";
import { inviteLink } from "@/lib/family-invites/rules";
import type { DriveConfig } from "@/lib/sheets/drive";
import { pickFromDrive } from "@/lib/sheets/google-picker";
import { SHEET_LIMITS } from "@/lib/sheets/rules";

type Source = { sourceName: string; fingerprint: string; sheets: Array<{ name: string; grid: ImportGrid; totalRows: number }> };
type Saved = Extract<ImportFamiliesResult, { status: "saved" }>["families"];

async function load(request: Promise<Response>): Promise<Source | { message: string }> {
  try {
    const response = await request;
    const body = await response.json().catch(() => null) as ({ ok?: boolean; message?: string } & Partial<Source>) | null;
    if (!response.ok || !body?.ok || !body.sheets) return { message: body?.message ?? "Something went wrong. Nothing was saved; try again." };
    return body as Source;
  } catch {
    return { message: "Couldn't reach the app. Check your connection; nothing was saved." };
  }
}

/**
 * Guests → Import from a sheet: choose a file (or a table in Sheets), match its columns, check every
 * row, then add the ready families in one step. Each family gets its own link.
 */
export function FamilyImport({ context, tables, drive }: { context: ImportContext; tables: Array<{ id: string; name: string; rows: number }>; drive: DriveConfig | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [mapping, setMapping] = useState<ImportMapping | null>(null);
  const [table, setTable] = useState("");
  const [reading, setReading] = useState<"" | "file" | "drive" | "table">("");
  const [error, setError] = useState("");
  const [serverProblems, setServerProblems] = useState<Map<number, string[]>>(new Map());
  const [repeatOf, setRepeatOf] = useState("");
  const [saved, setSaved] = useState<Saved | null>(null);
  const [showReady, setShowReady] = useState(false);
  const [saving, startSaving] = useTransition();

  const grid = source?.sheets[sheetIndex]?.grid ?? null;
  const result = useMemo(() => (grid && mapping ? checkImport(grid, mapping, { events: context.events, sideNames: context.sideNames, existingNames: context.existingNames }) : null), [grid, mapping, context]);
  const busy = reading !== "" || saving;

  function open(next: Source, index = 0) {
    setSource(next); setSheetIndex(index); setError(""); setServerProblems(new Map()); setRepeatOf(""); setSaved(null);
    setMapping(guessMapping(next.sheets[index]?.grid.headings ?? [], context.events));
  }
  function reset() {
    setSource(null); setMapping(null); setError(""); setServerProblems(new Map()); setRepeatOf(""); setTable("");
    if (input.current) input.current.value = "";
  }
  async function readFile(file: File) {
    if (/\.gsheet$/i.test(file.name)) { setError(`"${file.name}" is a shortcut to a Google Sheet, not the sheet itself.${drive ? " Use From Google Drive instead, or" : " In Google Sheets,"} choose File → Download → Microsoft Excel (.xlsx) and upload that file.`); return; }
    if (file.size > SHEET_LIMITS.bytes) { setError("Files can be up to 5 MB."); return; }
    const form = new FormData();
    form.set("weddingId", context.weddingId); form.set("file", file);
    setReading("file"); setError("");
    const reply = await load(fetch("/api/guests/import", { method: "POST", body: form, credentials: "same-origin", cache: "no-store" }));
    setReading("");
    if ("message" in reply) { setError(reply.message); if (input.current) input.current.value = ""; return; }
    open(reply);
  }
  async function fromDrive() {
    if (!drive) return;
    setReading("drive"); setError("");
    const picked = await pickFromDrive(drive, SHEET_LIMITS.bytes);
    setReading("");
    if (!picked) return;
    if ("problem" in picked) { setError(picked.problem); return; }
    await readFile(picked.file);
  }
  async function fromTable() {
    if (!table) return;
    setReading("table"); setError("");
    const reply = await load(fetch(`/api/guests/import?tableId=${encodeURIComponent(table)}`, { credentials: "same-origin", cache: "no-store" }));
    setReading("");
    if ("message" in reply) { setError(reply.message); return; }
    open(reply);
  }

  function save(allowRepeat: boolean) {
    if (!source || !result) return;
    setError(""); setServerProblems(new Map()); setRepeatOf("");
    startSaving(async () => {
      const reply = await importFamiliesAction({ weddingId: context.weddingId, fingerprint: source.fingerprint, sourceName: source.sourceName.slice(0, 255), allowRepeat, families: result.families });
      if (reply.status === "saved") { setSaved(reply.families); setSource(null); setMapping(null); return; }
      if (reply.status === "repeat_file") { setRepeatOf(reply.importedAt); return; }
      if (reply.status === "problems") {
        const readyRows = result.rows.filter((row) => row.status === "ready");
        setServerProblems(new Map(reply.problems.map((problem) => [readyRows[problem.index]?.line ?? -1, problem.messages])));
        setError("Some rows couldn't be added, so nothing was saved. Fix the rows marked below and try again.");
        return;
      }
      setError(reply.error);
    });
  }

  if (saved) return <ImportDone context={context} saved={saved} onAgain={() => { setSaved(null); reset(); }} />;

  const headings = grid?.headings ?? [];
  const columnOptions = headings.map((heading, index) => <option key={index} value={index}>{heading || `Column ${index + 1}`}</option>);
  const setField = (field: MappedField, value: string) => setMapping((current) => current && { ...current, [field]: value === "" ? null : Number(value), notes: current.notes.filter((index) => index !== Number(value)) });
  const used = new Set<number>(mapping ? [...(Object.keys(FIELD_LABELS) as MappedField[]).map((field) => mapping[field]), ...Object.values(mapping.events)].filter((value): value is number => typeof value === "number") : []);
  const shownRows = result ? result.rows.filter((row) => showReady || row.status !== "ready" || serverProblems.has(row.line)) : [];
  const sideLabel = (side: Side) => side === "couple_one" ? context.sideNames.couple_one : side === "couple_two" ? context.sideNames.couple_two : side === "shared" ? "Both sides" : "Not sure";

  return <div className="section-stack">
    <Card title="1. Choose your guest list" subtitle="Excel (.xlsx) or CSV, up to 5 MB: one heading row, then one row per family. Nothing is saved until you import.">
      <input ref={input} id="import-file" type="file" accept=".xlsx,.csv,.gsheet,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="sr-only" onChange={(event) => { const file = event.target.files?.[0]; if (file) void readFile(file); }} />
      {!source ? <div className="sheet-upload">
        <div className="sheet-sources">
          <Button type="button" onClick={() => input.current?.click()} disabled={busy}><Upload size={15} aria-hidden="true" /> {reading === "file" ? "Reading the file…" : "Choose a file"}</Button>
          {drive && <Button type="button" variant="secondary" onClick={() => void fromDrive()} disabled={busy}><HardDrive size={15} aria-hidden="true" /> {reading === "drive" ? "Opening Google Drive…" : "From Google Drive"}</Button>}
          <a className="button button-quiet" href="/guests/import/template" download><Download size={15} aria-hidden="true" /> Download the template</a>
        </div>
        {tables.length > 0 && <div className="sheet-options">
          <div className="field"><label className="field-label" htmlFor="import-table">Or a table in Sheets</label>
            <select id="import-table" className="field-control" value={table} onChange={(event) => setTable(event.target.value)} disabled={busy}>
              <option value="">Choose a table…</option>
              {tables.map((option) => <option key={option.id} value={option.id}>{option.name} ({option.rows} rows)</option>)}
            </select></div>
          <Button type="button" variant="secondary" onClick={() => void fromTable()} disabled={busy || !table}><Table2 size={15} aria-hidden="true" /> {reading === "table" ? "Opening…" : "Use this table"}</Button>
        </div>}
        <details className="import-format"><summary>How the sheet should look</summary>
          <ul>
            <li><strong>Family name</strong> (required): how they&apos;re greeted, each family once.</li>
            <li><strong>WhatsApp</strong>: a 10-digit mobile, or + and the country code. Format the column as Text in Excel.</li>
            <li><strong>Most guests</strong>: 1 to 20, or blank for no limit.</li>
            <li><strong>Side</strong>: {context.sideNames.couple_one.split(" ")[0]}, {context.sideNames.couple_two.split(" ")[0]} or Both.</li>
            <li><strong>One column per event</strong>, headed with its name ({context.events.map((event) => event.name).join(", ") || "add events on Plan → Functions first"}): Y if invited.</li>
            <li><strong>Group</strong>, <strong>Address</strong>, <strong>Notes</strong>: optional; group and notes go in the family&apos;s private notes.</li>
            <li>No total rows, merged cells or blank rows in between. Other columns can be kept in the notes.</li>
          </ul>
        </details>
      </div> : <p className="sheet-file"><FileSpreadsheet size={16} aria-hidden="true" /> <strong>{source.sourceName}</strong> <button type="button" className="text-button" onClick={reset} disabled={busy}>Choose another</button></p>}
      {error && !(source && mapping && result) && <p className="field-error" role="alert">{error}</p>}
    </Card>

    {source && mapping && grid && <Card title="2. Match the columns" subtitle="Guessed from your headings. Change any that are wrong.">
      {source.sheets.length > 1 && <div className="field"><label className="field-label" htmlFor="import-sheet">Sheet</label>
        <select id="import-sheet" className="field-control" value={sheetIndex} onChange={(event) => open(source, Number(event.target.value))} disabled={busy}>
          {source.sheets.map((sheet, index) => <option key={index} value={index}>{sheet.name}</option>)}
        </select></div>}
      {!headings.length ? <EmptyState title="This sheet is empty" description="Choose another sheet or file." /> : <div className="import-mapping">
        {(Object.keys(FIELD_LABELS) as MappedField[]).map((field) => <div className="field" key={field}>
          <label className="field-label" htmlFor={`map-${field}`}>{FIELD_LABELS[field]}{field === "name" && <span aria-hidden="true"> *</span>}</label>
          <select id={`map-${field}`} className="field-control" value={mapping[field] ?? ""} onChange={(event) => setField(field, event.target.value)} disabled={busy}>
            <option value="">{field === "name" ? "Choose a column…" : "Not in this sheet"}</option>{columnOptions}
          </select>
        </div>)}
        <div className="field"><label className="field-label" htmlFor="map-default-side">Side when none is given</label>
          <select id="map-default-side" className="field-control" value={mapping.defaultSide} onChange={(event) => setMapping({ ...mapping, defaultSide: event.target.value as Side })} disabled={busy}>
            {(["unknown", "couple_one", "couple_two", "shared"] as Side[]).map((side) => <option key={side} value={side}>{sideLabel(side)}</option>)}
          </select></div>
      </div>}
      {headings.length > 0 && <fieldset className="import-events">
        <legend className="field-label">Events</legend>
        {!context.events.length ? <p className="field-help">Add your events on <Link href="/functions">Plan → Functions</Link> first.</p> : <>
          <p className="field-help">For each event: the column that says who&apos;s invited (Y), or invite everyone in the sheet.</p>
          <div className="import-mapping">{context.events.map((event) => <div className="field" key={event.id}>
            <label className="field-label" htmlFor={`map-event-${event.id}`}>{event.name}</label>
            <select id={`map-event-${event.id}`} className="field-control" disabled={busy}
              value={mapping.events[event.id] === "all" ? "all" : mapping.events[event.id] ?? ""}
              onChange={(event2) => { const value = event2.target.value; setMapping({ ...mapping, events: { ...mapping.events, [event.id]: value === "" ? null : value === "all" ? "all" : Number(value) }, notes: mapping.notes.filter((index) => String(index) !== value) }); }}>
              <option value="">Nobody</option><option value="all">Everyone in the sheet</option>{columnOptions}
            </select></div>)}</div>
        </>}
      </fieldset>}
      {headings.length > 0 && <fieldset className="import-events">
        <legend className="field-label">Keep in the family&apos;s notes</legend>
        <div className="import-notes">{headings.map((heading, index) => used.has(index) ? null : <label key={index} className="check-row">
          <input type="checkbox" checked={mapping.notes.includes(index)} disabled={busy}
            onChange={(event) => setMapping({ ...mapping, notes: event.target.checked ? [...mapping.notes, index] : mapping.notes.filter((value) => value !== index) })} /> {heading || `Column ${index + 1}`}
        </label>)}</div>
      </fieldset>}
    </Card>}

    {result && source && mapping && headings.length > 0 && <Card title="3. Check and import" subtitle="Only the rows marked Ready are added. Fix the others in your sheet and import it again later; families already added are skipped.">
      <p className="import-counts" role="status"><strong>{result.counts.ready}</strong> ready · <strong>{result.counts.problems}</strong> to fix · <strong>{result.counts.skipped}</strong> skipped</p>
      {result.truncated && <p className="field-error" role="alert">Only the first {MAX_IMPORT_ROWS.toLocaleString("en-IN")} rows are read. Split the sheet and import the rest separately.</p>}
      {result.tooMany && <p className="field-error" role="alert">Up to {MAX_IMPORT_FAMILIES} families can be imported at a time. Split the sheet.</p>}
      <label className="check-row import-toggle"><input type="checkbox" checked={showReady} onChange={(event) => setShowReady(event.target.checked)} /> Show the ready rows too</label>
      {shownRows.length > 0 ? <div className="table-scroll stack-on-phone"><table className="data-table import-rows"><caption className="sr-only">Rows in the sheet</caption>
        <thead><tr><th scope="col">Row</th><th scope="col">Family</th><th scope="col">Status</th><th scope="col">Details</th></tr></thead>
        <tbody>{shownRows.map((row) => {
          const late = serverProblems.get(row.line);
          const status = late ? "problem" : row.status;
          const messages = late ?? row.messages;
          return <tr key={row.line}>
            <td data-label="Row">{row.line}</td>
            <td data-label="Family" className="table-primary">{row.name || "—"}</td>
            <td data-label="Status"><span className={`status ${status === "ready" ? "status-confirmed" : status === "skipped" ? "status-neutral" : "status-overdue"}`}>{status === "ready" ? "Ready" : status === "skipped" ? "Skipped" : "Fix this"}</span></td>
            <td data-label="Details">{status === "ready" && row.family
              ? <span className="table-secondary">{[row.family.phone || "No WhatsApp", row.family.maxGuests ? `up to ${row.family.maxGuests}` : "no limit", sideLabel(row.family.side), context.events.filter((event) => row.family!.functionIds.includes(event.id)).map((event) => event.name).join(", ")].join(" · ")}</span>
              : <ul className="import-messages">{messages.map((message) => <li key={message}>{message}</li>)}</ul>}</td>
          </tr>;
        })}</tbody>
      </table></div> : <p className="field-help">{result.counts.ready ? "Every row is ready." : "No rows to show."}</p>}
      {result.counts.ready > 0 && result.families.some((family) => !family.phone) && <p className="field-help">{result.families.filter((family) => !family.phone).length} ready {result.families.filter((family) => !family.phone).length === 1 ? "family has" : "families have"} no WhatsApp number. They&apos;ll get a link, but you&apos;ll need to add a number (or copy the link) to send it.</p>}
      {repeatOf && <div className="import-repeat" role="alert">
        <p>This file was already imported on {new Date(repeatOf).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}. Families already on your list are skipped either way.</p>
        <Button type="button" variant="secondary" onClick={() => save(true)} disabled={busy}>Import it again</Button>
      </div>}
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <Button type="button" variant="secondary" onClick={reset} disabled={busy}>Cancel</Button>
        <Button type="button" onClick={() => save(false)} disabled={busy || !result.counts.ready || result.tooMany || mapping.name === null}>
          {saving ? "Importing…" : `Import ${result.counts.ready} ${result.counts.ready === 1 ? "family" : "families"}`}
        </Button>
      </div>
    </Card>}
  </div>;
}

function ImportDone({ context, saved, onAgain }: { context: ImportContext; saved: Saved; onAgain: () => void }) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return <Card title={`Added ${saved.length} ${saved.length === 1 ? "family" : "families"}`} subtitle="Each has its own link, already working. Send them from the Guests page (Invite), or download the links.">
    <p className="field-success" role="status"><CheckCircle2 size={16} aria-hidden="true" /> Imported. Nothing has been sent to anyone.</p>
    <div className="sheet-sources">
      <a className="button button-primary" href="/guests/links" download><Download size={15} aria-hidden="true" /> Download all links (Excel)</a>
      <a className="button button-secondary" href="/guests/links?format=csv" download>CSV</a>
      <Link className="button button-secondary" href="/guests/simple?occasion=engagement">Go to Guests</Link>
      <button type="button" className="text-button" onClick={onAgain}>Import another sheet</button>
    </div>
    <div className="table-scroll stack-on-phone"><table className="data-table"><caption className="sr-only">Families added and their links</caption>
      <thead><tr><th scope="col">Family</th><th scope="col">WhatsApp</th><th scope="col">Engagement link</th><th scope="col">Wedding link</th></tr></thead>
      <tbody>{saved.map((family) => <tr key={family.code}>
        <td data-label="Family" className="table-primary">{family.name}</td>
        <td data-label="WhatsApp">{family.phone || "—"}</td>
        <td data-label="Engagement link" className="import-link">{inviteLink(origin, family.code, "engagement", context.engagementSite)}</td>
        <td data-label="Wedding link" className="import-link">{inviteLink(origin, family.code, "wedding", context.engagementSite)}</td>
      </tr>)}</tbody>
    </table></div>
  </Card>;
}
