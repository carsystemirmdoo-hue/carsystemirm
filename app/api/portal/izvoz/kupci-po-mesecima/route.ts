import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import { can, seesAllCustomers } from "@/lib/authz/permissions.mjs";
import { ApiAuthError, apiAuthResponse, requireApiCapability } from "@/lib/authz/session";
import { EXPORT_FORMATS } from "@/lib/export/serializers.mjs";
import { listSalesReps } from "@/lib/partners/assignment-service";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { customerMonthReport, customerMonthTable, customerPeriod, monthKeys } from "@/lib/sales/customerMonths.mjs";
import { loadCustomerMonths } from "@/lib/sales/queries";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Excel (ili CSV) „Kupci po mesecima“ sa ekrana Prodaja i naplata po mesecu: isti period i isti
 * opseg kupaca. Komercijalista dobija samo svoje kupce; `komercijalista` iz adrese se čita samo
 * onome ko vidi sve kupce.
 */
export async function GET(request: Request) {
  try {
    const user = await requireApiCapability("view:promet_mesecno");
    if (!can(user, "export:data")) throw new ApiAuthError(403, "Nemate dozvolu za izvoz.");
    const q = new URL(request.url).searchParams;
    const today = belgradeDate(new Date());
    const year = /^\d{4}$/.test(q.get("godina") ?? "") ? Number(q.get("godina")) : Number(today.slice(0, 4));
    const period = customerPeriod({ year, today, month: q.get("mesec"), od: q.get("od"), do: q.get("do") });
    const all = seesAllCustomers(user);
    const repParam = q.get("komercijalista") ?? "";
    const assignedTo = all && UUID.test(repParam) ? repParam : null;
    const format = q.get("format") === "csv" ? "csv" : "xlsx";

    const keys = monthKeys(period.from, period.to);
    const table = customerMonthTable(await loadCustomerMonths(user, { ...period, assignedTo }), keys);
    const { columns, rows } = customerMonthReport(table, keys, period);
    const repName = assignedTo ? ((await listSalesReps()).find((r) => r.id === assignedTo)?.name ?? assignedTo) : null;
    const meta = {
      title: "Poslovni sistem · Kupci po mesecima",
      generatedAt: new Intl.DateTimeFormat("sr-Latn-RS", { dateStyle: "medium", timeStyle: "short" }).format(new Date()),
      generatedBy: `${user.name} (${user.role})`,
      filters: [
        { label: "Period", value: period.label },
        { label: "Poređenje", value: period.previousLabel },
        { label: "Kupci", value: all ? (repName ? `kupci komercijaliste ${repName}` : "svi kupci") : "samo Vaši kupci" },
      ],
      note: "Prodaja je bez PDV-a, posle rabata (isto kao Analitika i Prodaja). Kupci se vode po današnjoj dodeli komercijalisti.",
    };
    const serializer = EXPORT_FORMATS[format];
    const body = serializer.render(columns, rows, meta);
    await recordAudit({
      actor: { id: user.id, name: user.name, role: user.role },
      action: AUDIT_ACTIONS.exportGenerated,
      entityType: "Izveštaj",
      entityId: "kupci-po-mesecima",
      entityLabel: `Kupci po mesecima (${format})`,
      after: { redova: rows.length, filteri: meta.filters },
      reason: `Izvoz u ${format.toUpperCase()}`,
    });
    const fileName = `carsystem-kupci-po-mesecima-${period.from}-${period.to}.${serializer.extension}`;
    return new Response(typeof body === "string" ? body : new Uint8Array(body), {
      headers: { "Content-Type": serializer.mime, "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" },
    });
  } catch (error) {
    const denied = apiAuthResponse(error);
    if (denied) return denied;
    throw error;
  }
}
