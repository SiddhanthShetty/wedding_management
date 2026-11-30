import Link from "next/link";
import { FamilyImport } from "@/components/family-import";
import { PageHeading } from "@/components/ui";
import { AuthorizationDeniedError, requireCurrentWorkspace } from "@/lib/auth/access";
import { getImportContext } from "@/lib/data/family-invites";
import { listSheets } from "@/lib/data/sheets";
import { driveConfigFrom } from "@/lib/sheets/drive";

/** Guests → Import from a sheet (guest-list editors only; checked again on the server and in the database). */
export default async function ImportFamiliesPage() {
  const workspace = await requireCurrentWorkspace("guests");
  const heading = <PageHeading eyebrow="Guests" title="Import families from a sheet" description="Add your guest list from Excel, a Google Sheet or CSV. Each family gets its own invitation link. Nothing is sent to anyone." action={<Link className="button button-secondary" href="/guests/simple">Back to Guests</Link>} />;
  let context;
  try {
    context = await getImportContext(workspace.wedding.id);
  } catch (error) {
    if (!(error instanceof AuthorizationDeniedError)) throw error;
    return <div className="section-stack">{heading}<p className="field-help" role="note">Only the couple and people who can change guests can import. Ask the couple for Guests edit access.</p></div>;
  }
  // Tables in Sheets, when this member can see them.
  const tables = await listSheets(workspace.wedding.id).then((data) => data.tables.map((table) => ({ id: table.id, name: table.name, rows: table.rows }))).catch(() => []);
  return <div className="section-stack">
    {heading}
    <FamilyImport context={context} tables={tables} drive={driveConfigFrom(process.env)} />
  </div>;
}
