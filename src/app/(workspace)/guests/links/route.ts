import { NextRequest, NextResponse } from "next/server";
import writeExcelFile from "write-excel-file/node";
import { AuthenticationRequiredError, AuthorizationDeniedError, requireCurrentWorkspace } from "@/lib/auth/access";
import { getFamilyLinks } from "@/lib/data/family-invites";
import { linksTable } from "@/lib/family-invites/import";
import { protectSpreadsheetCell } from "@/lib/planning/guest-csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

/** Every family's personal links, as .xlsx (default) or CSV (?format=csv). Guest-list editors only. */
export async function GET(request: NextRequest) {
  const format = request.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  try {
    const workspace = await requireCurrentWorkspace("guests");
    const links = await getFamilyLinks(workspace.wedding.id);
    const table = linksTable(links.families, request.nextUrl.origin, links.engagementSite);
    const disposition = `attachment; filename="family-links.${format}"`;
    if (format === "csv") return new NextResponse(`﻿${table.map((row) => row.map(protectSpreadsheetCell).join(",")).join("\r\n")}`, { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": disposition } });
    // Every cell is written as text, never as a formula.
    const data = table.map((row, index) => row.map((value) => (index === 0 ? { value, fontWeight: "bold" as const } : { value, type: String })));
    const file = await writeExcelFile(data as never, { sheet: "Family links", columns: [{ width: 28 }, { width: 18 }, { width: 60 }, { width: 60 }], stickyRowsCount: 1 } as never).toBuffer();
    return new NextResponse(new Uint8Array(file), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": disposition } });
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    if (error instanceof AuthenticationRequiredError) return new NextResponse("Sign in required", { status: 401, headers });
    if (error instanceof AuthorizationDeniedError) return new NextResponse("Only guest-list editors can download the links.", { status: 403, headers });
    return new NextResponse("Couldn't make the download. Try again.", { status: 500, headers });
  }
}
