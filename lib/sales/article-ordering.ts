import "server-only";
import type { PortalUser } from "@/lib/authz/session";
import { can, seesAllCustomers } from "@/lib/authz/permissions.mjs";
import { internalStockQuantities } from "@/lib/stock/stock-import-service";
import { loadSalesBreakdown, type SalesFilter } from "@/lib/sales/queries";
import { averageWindow, orderingFact } from "@/lib/sales/orderingFacts.mjs";

export type OrderingFact = { stock: number | null; monthly: number | null; cover: number | null };

/**
 * Lager (samo ko sme da vidi Lager listu), prosečna mesečna prodaja i meseci zalihe po artiklu.
 * Prosek poštuje iste filtere (kupac, brend, komercijalista…) kao tabela, ali za poslednjih 6 meseci.
 */
export async function loadArticleOrderingFacts(
  user: PortalUser,
  filter: SalesFilter,
  today: string,
): Promise<{ facts: Map<string, OrderingFact>; showStock: boolean; showCover: boolean; stockDate: string | null }> {
  const showStock = can(user, "view:lager_lista");
  const [window, stock] = await Promise.all([
    loadSalesBreakdown(user, { ...filter, ...averageWindow(today) }, "artikli"),
    showStock ? internalStockQuantities().catch(() => null) : Promise.resolve(null),
  ]);
  const sold = new Map(window.map((r) => [r.key, r.quantity]));
  const keys = new Set([...sold.keys(), ...(stock ? stock.byArticle.keys() : [])]);
  const facts = new Map<string, OrderingFact>();
  for (const key of keys) {
    facts.set(key, orderingFact(showStock && stock ? (stock.byArticle.get(key) ?? null) : null, sold.get(key) ?? 0));
  }
  // Komercijalista vidi prosek samo SVOJIH kupaca, a lager je cele firme: njihov odnos nije
  // pokrivenost zalihe, pa „Meseci zalihe“ vidi samo ko vidi sve kupce.
  const showCover = seesAllCustomers(user);
  if (!showCover) for (const f of facts.values()) f.cover = null;
  return { facts, showStock: showStock && Boolean(stock?.snapshot), showCover, stockDate: stock?.snapshot?.stockDate ?? null };
}
