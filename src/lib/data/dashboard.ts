import "server-only";
import { daysBetween } from "@/lib/data/dashboard-dates";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cache } from "react";
import { authorizeWeddingOperation, type WeddingModule, type WorkspaceContext } from "@/lib/auth/access";
import { listWeddingFunctions } from "@/lib/data/functions";
import { listWeddingTasks } from "@/lib/data/tasks";
import { listWeddingDecisions } from "@/lib/data/decisions";
import { listWeddingSuppliers } from "@/lib/data/suppliers";
import { getFinanceDashboard } from "@/lib/data/finance";
import { getInviteDesk, generalLinkTotals, getOldEngagementReplies } from "@/lib/data/family-invites";
import { getCateringWorkspace } from "@/lib/data/catering";
import { getTravelWorkspace } from "@/lib/data/travel";
import { getOperationsWorkspace } from "@/lib/data/operations";
import { cateringReviewReasons } from "@/lib/planning/catering";
import { expiringSupplierItems, paymentsDueSoon, taskCounts, upcomingFunctions } from "@/lib/planning/dashboard";
import { instantToLocalDate } from "@/lib/planning/local-time";
import { sortIssues, unresolvedIssueCounts } from "@/lib/planning/operations-rules";
import { travelGapCounts } from "@/lib/planning/travel-rules";

/** A section either loaded, is outside the member's permissions, or failed. Failures never fall back to sample data. */
export type Section<T> = { state: "ok"; data: T } | { state: "forbidden" } | { state: "error" };

function canRead(context: WorkspaceContext, module: WeddingModule) {
  return context.membership.role === "owner" || context.membership.role === "co_owner" || Boolean(context.moduleAccess[module]);
}

async function section<T>(context: WorkspaceContext, module: WeddingModule, load: () => Promise<T>): Promise<Section<T>> {
  if (!canRead(context, module)) return { state: "forbidden" };
  try {
    return { state: "ok", data: await load() };
  } catch (error) {
    console.error("Dashboard section failed", module, error instanceof Error ? error.name : "unknown");
    return { state: "error" };
  }
}

/** Membership, timezone and today's date, resolved once per request. */
const dashboardBase = cache(async (weddingId: string) => {
  const context = await authorizeWeddingOperation(weddingId);
  return { context, today: instantToLocalDate(new Date(), context.wedding.timezone), userId: context.user.id };
});

// Each section is cached per request, so the streamed cards and "what needs you today" share one load.
export const loadFunctionsSection = cache(async (weddingId: string) => {
  const { context, today } = await dashboardBase(weddingId);
  return section(context, "planning", async () => {
    const rows = await listWeddingFunctions(weddingId);
    return { total: rows.filter((fn) => !fn.archived_at).length, upcoming: upcomingFunctions(rows, today) };
  });
});
export const loadTasksSection = cache(async (weddingId: string) => {
  const { context, today, userId } = await dashboardBase(weddingId);
  return section(context, "planning", async () => {
    const rows = await listWeddingTasks(weddingId);
    const counts = taskCounts(rows, userId, today);
    const mine = rows.filter((task) => task.owner_user_id === userId && task.status !== "completed" && task.status !== "cancelled")
      .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")).slice(0, 5);
    return { ...counts, total: rows.length, mine: mine.map((task) => ({ id: task.id, title: task.title, due_date: task.due_date, overdue: Boolean(task.due_date && task.due_date < today) })) };
  });
});
export const loadDecisionsSection = cache(async (weddingId: string) => {
  const { context } = await dashboardBase(weddingId);
  return section(context, "planning", async () => {
    const rows = await listWeddingDecisions(weddingId);
    const open = rows.filter((decision) => decision.status === "open");
    return { open: open.length, items: open.slice(0, 5).map((decision) => ({ id: decision.id, question: decision.question })) };
  });
});
export const loadSuppliersSection = cache(async (weddingId: string) => {
  const { context, today } = await dashboardBase(weddingId);
  return section(context, "suppliers_finance", async () => {
    const { suppliers: rows } = await listWeddingSuppliers(weddingId);
    return { items: expiringSupplierItems(rows, today) };
  });
});
export const loadFinanceSection = cache(async (weddingId: string) => {
  const { context, today } = await dashboardBase(weddingId);
  return section(context, "suppliers_finance", async () => {
    const data = await getFinanceDashboard(weddingId);
    const due = paymentsDueSoon(data.obligations as unknown as Array<{ id: string; label: string; booking_label: string; due_date: string; remaining: string; currency: string }>, today);
    return { totals: data.totals, due: due.map((row) => ({ id: row.id, label: row.label, booking: row.booking_label, due_date: row.due_date, remaining: row.remaining, currency: row.currency })) };
  });
});
export const loadRsvpSection = cache(async (weddingId: string) => {
  const { context } = await dashboardBase(weddingId);
  return section(context, "guests", async () => {
    // Families reply once per occasion: "yes" counts people coming, the rest count families. The totals
    // follow the next occasion still to come (the engagement until it has passed, then the wedding).
    const [engagement, wedding, general] = await Promise.all([getInviteDesk(weddingId, "engagement"), getInviteDesk(weddingId, "wedding"), getOldEngagementReplies(weddingId).catch(() => [])]);
    const upcoming = engagement.totals.invited > 0 && (!engagement.weddingDate || engagement.weddingDate >= engagement.today) ? engagement : wedding;
    // The engagement also counts its site's general-link replies not yet matched to a family.
    const extra = upcoming.occasion === "engagement" ? generalLinkTotals(general).coming : 0;
    const dates = new Map([...engagement.functions, ...wedding.functions].map((fn) => [fn.id, fn.date]));
    return {
      families: wedding.families.length, invited: upcoming.totals.invited, replied: upcoming.totals.replied, coming: upcoming.totals.coming + extra,
      occasion: upcoming.occasion,
      functions: [...engagement.headcounts, ...wedding.headcounts].filter((fn) => fn.families > 0).map((fn) => ({ id: fn.id, name: fn.name, date: dates.get(fn.id) ?? null, invited: fn.families, yes: fn.people, no: fn.notComing, pending: fn.waiting })),
    };
  });
});
export const loadCateringSection = cache(async (weddingId: string) => {
  const { context } = await dashboardBase(weddingId);
  return section(context, "logistics", async () => {
    const data = await getCateringWorkspace(weddingId);
    const flagged = data.services.map((service) => ({
      id: service.id, name: service.name, function_name: data.functions.find((fn) => fn.id === service.function_id)?.name ?? "Function",
      reasons: cateringReviewReasons({
        confirmed: service.family.coming_people,
        latestSnapshotConfirmed: service.latest_snapshot?.confirmed_count ?? null, finalCountDeadline: service.final_count_deadline, hasSnapshot: Boolean(service.latest_snapshot),
      }),
    })).filter((row) => row.reasons.length);
    return { services: data.services.length, flagged };
  });
});
export const loadTravelSection = cache(async (weddingId: string) => {
  const { context } = await dashboardBase(weddingId);
  return section(context, "logistics", async () => travelGapCounts((await getTravelWorkspace(weddingId)).states));
});
export const loadIssuesSection = cache(async (weddingId: string) => {
  const { context } = await dashboardBase(weddingId);
  return section(context, "logistics", async () => {
    const data = await getOperationsWorkspace(weddingId);
    const open = sortIssues(data.issues).filter((issue) => issue.status !== "resolved");
    return { ...unresolvedIssueCounts(data.issues), items: open.slice(0, 5).map((issue) => ({ id: issue.id, title: issue.title, severity: issue.severity })) };
  });
});

export async function getDashboardHeader(weddingId: string) {
  const { context, today } = await dashboardBase(weddingId);
  const supabase = await createSupabaseServerClient();
  // Names and date for the Overview header; a failure only hides the countdown.
  const { data: wedding } = await supabase.from("weddings").select("partner_one_display_name,partner_two_display_name,wedding_date").eq("id", weddingId).maybeSingle();
  const coupleNames = [wedding?.partner_one_display_name, wedding?.partner_two_display_name].filter(Boolean).join(" & ");
  return {
    wedding: context.wedding, displayName: context.displayName, isOwner: context.membership.role === "owner" || context.membership.role === "co_owner", today, generatedAt: new Date().toISOString(),
    coupleNames, weddingDate: (wedding?.wedding_date as string | null) ?? null, daysToGo: wedding?.wedding_date ? daysBetween(today, wedding.wedding_date as string) : null,
  };
}

export async function getDashboard(weddingId: string) {
  const [header, functions, tasks, decisions, suppliers, finance, rsvp, catering, travel, issues] = await Promise.all([
    getDashboardHeader(weddingId), loadFunctionsSection(weddingId), loadTasksSection(weddingId), loadDecisionsSection(weddingId), loadSuppliersSection(weddingId),
    loadFinanceSection(weddingId), loadRsvpSection(weddingId), loadCateringSection(weddingId), loadTravelSection(weddingId), loadIssuesSection(weddingId),
  ]);
  return { ...header, functions, tasks, decisions, suppliers, finance, rsvp, catering, travel, issues };
}
export type Dashboard = Awaited<ReturnType<typeof getDashboard>>;

/** Flat metric rows for CSV export. Only sections the member can read and that loaded are included. */
export function dashboardRows(dashboard: Dashboard) {
  const rows: Array<{ section: string; metric: string; value: string; link: string }> = [];
  const add = (section: string, metric: string, value: string | number, link: string) => rows.push({ section, metric, value: String(value), link });
  if (dashboard.functions.state === "ok") for (const fn of dashboard.functions.data.upcoming) add("Upcoming functions", fn.name, fn.function_date ?? "", "/functions");
  if (dashboard.tasks.state === "ok") {
    add("Tasks", "My open tasks", dashboard.tasks.data.mineOpen, "/tasks?view=mine-open");
    add("Tasks", "My overdue tasks", dashboard.tasks.data.mineOverdue, "/tasks?view=mine-overdue");
    add("Tasks", "All overdue tasks", dashboard.tasks.data.overdue, "/tasks?view=overdue");
  }
  if (dashboard.decisions.state === "ok") add("Decisions", "Awaiting a decision", dashboard.decisions.data.open, "/decisions?status=open");
  if (dashboard.suppliers.state === "ok") add("Venues & vendors", "Vendors with holds or quotes expiring in 14 days", new Set(dashboard.suppliers.data.items.map((item) => item.supplierId)).size, "/venues-vendors?filter=expiring");
  if (dashboard.finance.state === "ok") {
    add("Budget", "Payments due in 30 days", dashboard.finance.data.due.length, "/budget?due=30#upcoming-payments");
    for (const total of dashboard.finance.data.totals) {
      add("Budget", `Budget (${total.currency})`, total.budget ?? "Not set", "/budget");
      add("Budget", `Forecast (${total.currency})`, total.forecast, "/budget");
      add("Budget", `Committed (${total.currency})`, total.committed, "/budget");
      add("Budget", `Net paid (${total.currency})`, total.netPaid, "/budget");
      add("Budget", `Outstanding (${total.currency})`, total.outstanding, "/budget");
    }
  }
  if (dashboard.rsvp.state === "ok") for (const fn of dashboard.rsvp.data.functions) add("RSVPs", `${fn.name}: people coming / families not coming / families waiting / families invited`, `${fn.yes} / ${fn.no} / ${fn.pending} / ${fn.invited}`, "/guests/simple");
  if (dashboard.catering.state === "ok") add("Catering", "Meal services needing review", dashboard.catering.data.flagged.length, "/logistics");
  if (dashboard.travel.state === "ok") {
    add("Stays & transport", "Need a room, not assigned", dashboard.travel.data.roomsNotAssigned, "/travel?tab=needs&filter=rooms-missing");
    add("Stays & transport", "Need arrival transport, not assigned", dashboard.travel.data.arrivalsNotAssigned, "/travel?tab=needs&filter=arrivals-missing");
    add("Stays & transport", "Need departure transport, not assigned", dashboard.travel.data.departuresNotAssigned, "/travel?tab=needs&filter=departures-missing");
  }
  if (dashboard.issues.state === "ok") add("Wedding day", "Unresolved issues", dashboard.issues.data.total, "/schedule?tab=issues");
  return rows;
}
