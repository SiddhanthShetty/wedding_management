import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireCurrentWorkspace } from "@/lib/auth/access";
import { requireGuestEditor } from "@/lib/data/family-invites";
import { getSheet } from "@/lib/data/sheets";
import { gridFrom, MAX_IMPORT_ROWS } from "@/lib/family-invites/import";
import { toCell, type Cell, type RawCell } from "@/lib/sheets/rules";
import { errorResponse, readUploadedSheets, replyJson } from "@/lib/sheets/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DENIED = "You can't add families. Ask the couple for Guests edit access.";
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
// Each cell as text: dates as 2027-12-05, numbers as written (never with thousands separators).
const text = (cell: RawCell) => { if (typeof cell === "number") return Number.isFinite(cell) ? String(cell) : ""; const value = toCell(cell, "text"); return value.ok ? String(value.value ?? "") : String(cell ?? "").slice(0, 2000); };
const limit = (rows: string[][]) => rows.slice(0, MAX_IMPORT_ROWS + 20);

/** Reads an uploaded file for the import (guest-list editors only). Returns each sheet's headings and rows as text. Saves nothing. */
export async function POST(request: NextRequest) {
  const upload = await readUploadedSheets(request, requireGuestEditor, DENIED);
  if (!upload.ok) return upload.response;
  try {
    const fingerprint = sha256(new Uint8Array(await upload.file.arrayBuffer()));
    return replyJson(200, {
      ok: true, sourceName: upload.filename, fingerprint,
      sheets: upload.sheets.map((sheet) => ({ name: sheet.name, grid: gridFrom(limit(sheet.rows.map((row) => (Array.isArray(row) ? row.map(text) : [])))), totalRows: sheet.rows.length })),
    });
  } catch (error) {
    return errorResponse(error, DENIED);
  }
}

/** A table already in Sheets, for the import (?tableId=…). */
export async function GET(request: NextRequest) {
  const id = z.uuid().safeParse(request.nextUrl.searchParams.get("tableId"));
  if (!id.success) return replyJson(400, { ok: false, message: "Choose a table." });
  try {
    const workspace = await requireCurrentWorkspace("guests");
    await requireGuestEditor(workspace.wedding.id);
    const sheet = await getSheet(workspace.wedding.id, id.data);
    if (!sheet) return replyJson(404, { ok: false, message: "That table isn't there any more." });
    const show = (value: Cell | undefined) => (value === null || value === undefined ? "" : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value));
    const rows = [sheet.table.columns.map((column) => column.name), ...sheet.rows.map((row) => sheet.table.columns.map((column) => show(row.cells[column.id])))];
    return replyJson(200, {
      ok: true, sourceName: `${sheet.table.name} (Sheets)`, fingerprint: sha256(`sheets-table:${sheet.table.id}:${sheet.table.updatedAt}`),
      sheets: [{ name: sheet.table.name, grid: gridFrom(limit(rows)), totalRows: sheet.rows.length + 1 }],
    });
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    return errorResponse(error, DENIED);
  }
}
