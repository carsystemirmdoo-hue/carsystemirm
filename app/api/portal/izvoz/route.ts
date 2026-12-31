import { z } from "zod";
import { loadArticleOrderingFacts, type OrderingFact } from "@/lib/sales/article-ordering";
import { listSalesReps } from "@/lib/partners/assignment-service";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import {
  apiAuthResponse,
  requireApiCapability,
} from "@/lib/authz/session";
import { EXPORT_FORMATS } from "@/lib/export/serializers.mjs";
import {
  loadSalesBreakdown,
  loadSalesLines,
  loadSalesSummary,
  type SalesBreakdownRow,
  type SalesLine,
  type SalesSummary,
} from "@/lib/sales/queries";
import { isoDateOrNull } from "@/lib/sales/filterInput.mjs";

/**
 * Najviše stavki u izvozu „Stavke faktura" po formatu. Zbirni izvozi (po kupcu,
 * artiklu…) nemaju granicu — računaju se u bazi nad celim filtriranim skupom.
 * PDF je za štampu, pa je granica niža; kada je dostignuta, izveštaj to kaže.
 */
const STAVKE_GRANICA: Record<"csv" | "xlsx" | "pdf", number> = {
  csv: 200000,
  xlsx: 200000,
  pdf: 5000,
};

export const runtime = "nodejs";

const querySchema = z.object({
  format: z.enum(["csv", "xlsx", "pdf"]),
  view: z.enum(["stavke", "kupci", "komercijalisti", "brendovi", "artikli", "grupe", "dani", "meseci", "godine"]),
  // Stvaran kalendarski dan; `2026-02-31` je 400, ne 500 (B7).
  from: z.string().refine((v) => isoDateOrNull(v) !== null).optional(),
  to: z.string().refine((v) => isoDateOrNull(v) !== null).optional(),
  customerId: z.string().uuid().optional(),
  salespersonId: z.string().uuid().optional(),
  assignedTo: z.union([z.literal("bez"), z.string().uuid()]).optional(),
  productGroup: z.string().optional(),
  brand: z.string().max(60).optional(),
});

/**
 * Izvoz izveštaja.
 *
 * Podaci se učitavaju istim upitom kao i ekran, pa izvoz nikada ne može da
 * sadrži red koji korisnik ne sme da vidi — opseg je već u SQL-u.
 */
export async function GET(request: Request) {
  try {
    const user = await requireApiCapability("export:data");
    const url = new URL(request.url);
    const parsed = querySchema.safeParse(
      Object.fromEntries(url.searchParams.entries()),
    );
    if (!parsed.success) {
      return Response.json({ error: "Neispravni parametri." }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
    }

    const { format, view, ...filter } = parsed.data;
    const summary = await loadSalesSummary(user, filter);
    const lines =
      view === "stavke"
        ? await loadSalesLines(user, filter, STAVKE_GRANICA[format])
        : [];
    const breakdown =
      view === "stavke" ? [] : await loadSalesBreakdown(user, filter, view);
    const skraceno = view === "stavke" && summary.lineCount > lines.length;
    const ordering =
      view === "artikli"
        ? await loadArticleOrderingFacts(user, filter, new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade" }).format(new Date()))
        : null;

    const generatedAt = new Intl.DateTimeFormat("sr-Latn-RS", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date());

    const meta = {
      title: `Poslovni sistem · ${TITLES[view]}`,
      generatedAt,
      generatedBy: `${user.name} (${user.role})`,
      filters: [
        { label: "Period", value: `${filter.from ?? "početak"} — ${filter.to ?? "danas"}` },
        { label: "Obim", value: describeScope(user.role, user.permissions) },
        { label: "Kupac", value: filter.customerId ?? "svi" },
        { label: "Komercijalista", value: filter.salespersonId ?? "svi" },
        { label: "Zadužen komercijalista", value: await assignedLabel(filter.assignedTo) },
        { label: "Grupa proizvoda", value: filter.productGroup ?? "sve" },
        { label: "Brend", value: filter.brand ?? "svi" },
      ],
      note: [
        "Podaci o plaćanju nisu dostupni iz trenutnog izvora i nisu deo ovog izveštaja.",
        skraceno
          ? `Izvoz sadrži najnovijih ${lines.length} od ${summary.lineCount} stavki (granica za ${format.toUpperCase()}). Za potpun spisak izaberite CSV ili XLSX ili kraći period.`
          : null,
      ]
        .filter(Boolean)
        .join(" "),
    };

    const { columns, rows } = buildReport(view, lines, breakdown, summary, ordering);
    const serializer = EXPORT_FORMATS[format];
    const body = serializer.render(columns, rows, meta);

    await recordAudit({
      actor: { id: user.id, name: user.name, role: user.role },
      action: AUDIT_ACTIONS.exportGenerated,
      entityType: "Izveštaj",
      entityId: view,
      entityLabel: `${TITLES[view]} (${format})`,
      after: { redova: rows.length, filteri: meta.filters },
      reason: `Izvoz u ${format.toUpperCase()}`,
    });

    const fileName = `carsystem-${view}-${new Date().toISOString().slice(0, 10)}.${serializer.extension}`;
    // XLSX je binarni ZIP (Uint8Array), CSV i PDF su tekst.
    return new Response(typeof body === "string" ? body : new Uint8Array(body), {
      headers: {
        "Content-Type": serializer.mime,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const denied = apiAuthResponse(error);
    if (denied) return denied;
    throw error;
  }
}

/** Naziv prve kolone zbirnog izveštaja (nominativ, ne „po kupcu“). */
const GROUP_COLUMN: Record<string, string> = {
  kupci: "Kupac",
  komercijalisti: "Komercijalista",
  brendovi: "Brend",
  artikli: "Artikal",
  grupe: "Grupa proizvoda",
  dani: "Dan",
  meseci: "Mesec",
  godine: "Godina",
};

const TITLES: Record<string, string> = {
  stavke: "Stavke faktura",
  kupci: "Promet po kupcu",
  komercijalisti: "Promet po komercijalisti",
  brendovi: "Promet po brendu",
  artikli: "Promet po artiklu",
  grupe: "Promet po grupi proizvoda",
  dani: "Promet po danu",
  meseci: "Promet po mesecu",
  godine: "Promet po godini",
};

/** Ime zaduženog komercijaliste za zaglavlje izvoza (ID ništa ne govori čitaocu). */
async function assignedLabel(assignedTo: string | undefined) {
  if (!assignedTo) return "svi";
  if (assignedTo === "bez") return "bez komercijaliste";
  return (await listSalesReps()).find((r) => r.id === assignedTo)?.name ?? assignedTo;
}

function describeScope(role: string, permissions: string[]) {
  if (role === "gazda") return "cela firma";
  if (permissions.includes("analitika")) return "cela firma (paket analitika)";
  if (role === "kancelarija") return "cela firma";
  return "samo dodeljeni kupci";
}

/** Odobren rabat: iznos i prosečan procenat na VP vrednost (isto kao na ekranu). */
function rabat(t: Pick<SalesSummary, "listValue" | "gross">): [number, number | string] {
  const amount = Math.round(Math.max(0, t.listValue - t.gross) * 100) / 100;
  return [amount, t.listValue > 0 ? Math.round((amount / t.listValue) * 1000) / 10 : "—"];
}

function buildReport(
  view: string,
  lines: SalesLine[],
  breakdown: SalesBreakdownRow[],
  total: SalesSummary,
  ordering: { facts: Map<string, OrderingFact>; showStock: boolean; showCover: boolean } | null = null,
) {
  if (view === "stavke") {
    return {
      columns: [
        "Faktura",
        "Datum",
        "Vrsta dokumenta",
        "Kupac",
        "Komercijalista",
        "Šifra artikla",
        "Artikal",
        "Grupa",
        "Količina",
        "Iznos",
      ],
      rows: lines.map((line) => [
        line.invoiceNumber,
        line.issuedOn,
        line.sourceDocumentType ?? line.documentKind,
        line.customerName,
        line.salespersonName ?? "—",
        line.articleCode,
        line.articleName ?? "—",
        line.productGroup ?? "—",
        line.quantity,
        line.lineAmount,
      ]),
    };
  }

  // Zbirovi po grupi i UKUPNO dolaze iz baze, nad celim filtriranim skupom.
  // Po artiklu i količina sa JM (zbir količina različitih artikala nema smisla, pa ga nema u UKUPNO).
  const qty = view === "artikli";
  return {
    columns: [
      GROUP_COLUMN[view],
      ...(qty ? ["Količina", "JM"] : []),
      ...(ordering ? ["Kupaca", "Prosek / mes. (6 mes.)"] : []),
      ...(ordering?.showStock ? ["Lager"] : []),
      ...(ordering?.showStock && ordering.showCover ? ["Meseci zalihe"] : []),
      "VP vrednost",
      "Rabat",
      "Rabat %",
      "Bruto",
      "Povrati",
      "Korekcije",
      "Nerazvrstano",
      "Neto",
      "Faktura",
    ],
    rows: [
      ...breakdown.map((row) => [
        row.label,
        ...(qty ? [row.quantity, row.unit ?? ""] : []),
        ...(ordering ? [row.customerCount, ordering.facts.get(row.key)?.monthly ?? ""] : []),
        ...(ordering?.showStock ? [ordering.facts.get(row.key)?.stock ?? ""] : []),
        ...(ordering?.showStock && ordering.showCover ? [ordering.facts.get(row.key)?.cover ?? ""] : []),
        row.listValue,
        ...rabat(row),
        row.gross,
        row.returnValue,
        row.correctionValue,
        row.unknownNegativeValue,
        row.net,
        row.invoiceCount,
      ]),
      [
        "UKUPNO",
        ...(qty ? ["", ""] : []),
        ...(ordering ? [total.customerCount, ""] : []),
        ...(ordering?.showStock ? [""] : []),
        ...(ordering?.showStock && ordering.showCover ? [""] : []),
        total.listValue,
        ...rabat(total),
        total.gross,
        total.returnValue,
        total.correctionValue,
        total.unknownNegativeValue,
        total.net,
        total.invoiceCount,
      ],
    ],
  };
}

export const dynamic = "force-dynamic";
