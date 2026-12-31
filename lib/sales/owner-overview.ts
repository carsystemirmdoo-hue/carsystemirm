import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { systemSettings } from "@/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import { can } from "@/lib/authz/permissions.mjs";
import type { PortalUser } from "@/lib/authz/session";
import { addDays, biggestDrops, comparedPeriods, goalProgress, parseGoal, sumRange, weekBuckets } from "@/lib/sales/ownerOverview.mjs";
import { earlierRanges, fillRanges, trendRanges } from "@/lib/sales/trend.mjs";
import { loadSalesBreakdown } from "@/lib/sales/queries";

/** Mesečni cilj prometa (neto, bez PDV-a): `{ amount: number }`. */
export const MONTHLY_GOAL_SETTING = "prodaja.mesecniCilj";
const WEEKS = 12;
/** 52 pune nedelje: iste nedelje prošle godine, isti dani u nedelji. Prodaja je sezonska. */
const YEAR_OF_WEEKS = 364;
/** Dve godine: 12 meseci i isto toliko pre njih za poređenje. */
const DAYS_BACK = 761;

export async function loadMonthlyGoal(): Promise<number | null> {
  const [row] = await getDb().select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, MONTHLY_GOAL_SETTING)).limit(1);
  const amount = Number((row?.value as { amount?: unknown } | undefined)?.amount);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

export class GoalError extends Error {}

export async function saveMonthlyGoal(user: PortalUser, text: string) {
  if (!can(user, "settings:manage")) throw new GoalError("Mesečni cilj menja vlasnik.");
  const amount = parseGoal(text);
  if (amount === null) throw new GoalError("Upišite ceo iznos veći od nule, bez decimala.");
  const before = await loadMonthlyGoal();
  await getDb().transaction(async (tx) => {
    await tx
      .insert(systemSettings)
      .values({ key: MONTHLY_GOAL_SETTING, value: { amount }, updatedBy: user.id })
      .onConflictDoUpdate({ target: systemSettings.key, set: { value: { amount }, updatedBy: user.id, updatedAt: new Date() } });
    await recordAudit(
      { actor: { id: user.id, name: user.name, role: user.role }, action: AUDIT_ACTIONS.settingChanged, entityType: "Mesečni cilj prometa", before: { cilj: before }, after: { cilj: amount }, reason: "Izmena mesečnog cilja" },
      tx,
    );
  });
}

/**
 * Promet za početni ekran vlasnika. Sve ide kroz `loadSalesBreakdown`, pa se
 * brojke slažu sa Analitikom za isti period.
 */
export async function loadOwnerOverview(user: PortalUser, today: string) {
  const { current, previous } = comparedPeriods(today);
  const [rows, customersNow, customersBefore, goal] = await Promise.all([
    loadSalesBreakdown(user, { from: addDays(today, -DAYS_BACK), to: today }, "dani"),
    loadSalesBreakdown(user, current, "kupci"),
    loadSalesBreakdown(user, previous, "kupci"),
    loadMonthlyGoal(),
  ]);
  const days = rows.map((r) => ({ day: r.key, net: r.net, invoiceCount: r.invoiceCount }));
  const sold = sumRange(days, { from: `${today.slice(0, 7)}-01`, to: today }).net;
  const dayRanges = trendRanges(current.from, today, "dan");
  const weekRanges = trendRanges(addDays(today, 1 - 7 * WEEKS), today, "nedelja");
  // Meseci od prvog sa fakturama; sa manje od četiri linija ne govori ništa što nedelje već ne pokazuju.
  const firstMonth = days.length ? `${days.reduce((min, d) => (d.day < min ? d.day : min), today).slice(0, 7)}-01` : today;
  const monthRanges = trendRanges(firstMonth, today, "mesec").slice(-12);
  const before = new Map(customersBefore.map((r) => [r.customerId, r.net]));
  return {
    current: { ...current, ...sumRange(days, current) },
    previous: { ...previous, ...sumRange(days, previous) },
    weeks: weekBuckets(days, today, WEEKS),
    trend: {
      days: { buckets: fillRanges(days, dayRanges), before: earlierRanges(days, dayRanges, 30) },
      weeks: { buckets: fillRanges(days, weekRanges), before: earlierRanges(days, weekRanges, YEAR_OF_WEEKS) },
      months: monthRanges.length >= 4 ? { buckets: fillRanges(days, monthRanges), before: earlierRanges(days, monthRanges, 365) } : null,
    },
    month: { sold, goal, progress: goal ? goalProgress({ sold, goal, today }) : null },
    top: customersNow.filter((r) => r.net > 0).slice(0, 5).map((r) => ({ customerId: r.customerId, label: r.label, net: r.net, previous: before.get(r.customerId) ?? 0 })),
    drops: biggestDrops(customersNow, customersBefore, 5),
  };
}
export type OwnerOverviewData = Awaited<ReturnType<typeof loadOwnerOverview>>;
