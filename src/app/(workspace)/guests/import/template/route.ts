import { NextResponse } from "next/server";
import writeExcelFile from "write-excel-file/node";
import { AuthenticationRequiredError, AuthorizationDeniedError, requireCurrentWorkspace } from "@/lib/auth/access";
import { getImportContext } from "@/lib/data/family-invites";
import { templateHeadings, templateHelp } from "@/lib/family-invites/import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

/** The guest-list template: a Families sheet with one column per event, and a How to fill sheet. */
export async function GET() {
  try {
    const workspace = await requireCurrentWorkspace("guests");
    const context = await getImportContext(workspace.wedding.id);
    const headings = templateHeadings(context.events);
    const bold = (value: string) => ({ value, fontWeight: "bold" as const });
    const file = await writeExcelFile([
      { data: [headings.map(bold)], sheet: "Families", columns: headings.map((heading) => ({ width: Math.max(14, Math.min(30, heading.length + 4)) })), stickyRowsCount: 1 },
      { data: templateHelp(context.events, context.sideNames).map((row, index) => row.map((cell) => (index === 0 ? bold(cell) : { value: cell }))), sheet: "How to fill", columns: [{ width: 22 }, { width: 22 }, { width: 70 }, { width: 18 }] },
    ] as never).toBuffer();
    return new NextResponse(new Uint8Array(file), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="guest-list-template.xlsx"` } });
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    if (error instanceof AuthenticationRequiredError) return new NextResponse("Sign in required", { status: 401, headers });
    if (error instanceof AuthorizationDeniedError) return new NextResponse("Only guest-list editors can download the template.", { status: 403, headers });
    return new NextResponse("Couldn't make the template. Try again.", { status: 500, headers });
  }
}
