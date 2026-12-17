"use server";

import { requireCapability } from "@/lib/authz/session";
import { loadArticleBuyers, type IdleBuyer } from "@/lib/stock/idle-stock-service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Kupci jednog artikla, na klik. Samo čitanje; ista sposobnost kao ekran. */
export async function articleBuyersAction(articleId: string): Promise<{ total: number; buyers: IdleBuyer[] }> {
  await requireCapability("view:roba_stoji", "/portal/roba-koja-stoji");
  if (!UUID.test(articleId)) return { total: 0, buyers: [] };
  return loadArticleBuyers(articleId);
}
