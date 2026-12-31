import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { can } from "@/lib/authz/permissions.mjs";
import type { PortalUser } from "@/lib/authz/session";
import { loadAssignedCustomerIds } from "@/lib/authz/user-repository";
import { collectionsData } from "@/lib/sales-tools/receivables-service";
import { paidApplies, type PaidEvent } from "@/lib/sales/analyticsPaid.mjs";
import type { SalesFilter } from "@/lib/sales/queries";

/**
 * Uplate za Analitiku, u opsegu korisnika i suženo na izabranog kupca ili dodelu.
 * `null` kada korisnik ne vidi dugovanja, kada filter ne odgovara naplati ili tabela nije učitana.
 */
export async function loadAnalyticsPaid(user: PortalUser, filter: SalesFilter): Promise<{ firstDay: string; events: PaidEvent[] } | null> {
  if (!can(user, "view:dugovanja") || !paidApplies(filter)) return null;
  const onlyCustomers = filter.customerId ? [filter.customerId] : filter.assignedTo ? await loadAssignedCustomerIds(filter.assignedTo) : undefined;
  const data = await collectionsData(user, { onlyCustomers });
  if (!data.firstDay) return null;
  return { firstDay: data.firstDay, events: data.events.map((e) => ({ day: e.day, amount: e.amount, customerId: e.customerId })) };
}

/** Ključ reda „Po komercijalisti“ za kupca bez komercijaliste na fakturi: imena dodeljenih, abecedno (kao `DODELA_KUPCA`). */
export async function loadCustomerRepKeys(customerIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!customerIds.length) return out;
  const rows = await getDb().execute<{ id: string; key: string }>(sql`
    SELECT c.id::text AS id,
           coalesce((SELECT string_agg(u.name, ', ' ORDER BY u.name)
                       FROM customer_assignments ca JOIN users u ON u.id = ca.user_id
                      WHERE ca.customer_id = c.id), 'Bez dodele') AS key
      FROM customers c
     WHERE c.id IN (${sql.join(customerIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  for (const r of rows) out.set(r.id, r.key);
  return out;
}
