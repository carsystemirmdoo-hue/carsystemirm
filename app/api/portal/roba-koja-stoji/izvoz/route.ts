import { z } from "zod";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import { apiAuthResponse, requireApiCapability } from "@/lib/authz/session";
import { buildXlsx, XLSX_MIME } from "@/lib/export/xlsxFile.mjs";
import { BUYERS_SHOWN, loadBuyersFor, loadIdleStock, type IdleRow, type IdleStock } from "@/lib/stock/idle-stock-service";
import type { PortalUser } from "@/lib/authz/user-repository";
import { DEFAULT_IDLE, filterIdle, IDLE_CHOICES, idleGroups } from "@/lib/stock/idleStock.mjs";
import { foldText } from "@/lib/stock/lagerSearch.mjs";

/**
 * Izvoz „Roba koja stoji“ u .xlsx — isti servis i isti raspored po grupama kao ekran.
 * Drugi list „Kupci“: za svaki artikal do 10 kupaca koji su ga uzimali (količina, poslednji put,
 * telefon, komercijalista), istim redosledom — spisak za pozivanje.
 * GET: svi redovi po filterima. POST: samo artikli označeni na ekranu (spisak id-jeva u telu,
 * jer ne staje u adresu); samo čita, a poziv sa tuđeg sajta se odbija.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  bez: z.enum(IDLE_CHOICES).default(DEFAULT_IDLE),
  brend: z.string().max(60).optional(),
  q: z.string().max(120).optional(),
  nova: z.enum(["1"]).optional(),
});

const unitLabel = (u: string | null) => (u ? (u.toUpperCase() === "LIT" ? "L" : u.toLowerCase()) : "");
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}.`;

const NO_STORE = { "Cache-Control": "private, no-store" };
const idsSchema = z.array(z.string().uuid()).min(1).max(5000);

export async function GET(request: Request) {
  try {
    const user = await requireApiCapability("view:roba_stoji");
    const parsed = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
    if (!parsed.success) return Response.json({ error: "Neispravni parametri." }, { status: 400, headers: NO_STORE });
    const { bez, brend, q = "", nova } = parsed.data;
    const data = await loadIdleStock();
    const hits = filterIdle(data.rows, { brand: brend, choice: bez, includeNew: Boolean(nova), words: foldText(q).split(" ").filter(Boolean), today: data.today });
    const filter = [bez === "nikad" ? "nikad prodato" : `bez prodaje duže od ${bez} mes.`, brend ? `brend: ${brend}` : "svi brendovi", q.trim() ? `pretraga: ${q.trim()}` : null].filter(Boolean).join(" · ");
    return await workbook(user, data, hits, filter, { bezProdaje: bez, brend: brend ?? null, pretraga: q.trim() || null, novaRoba: Boolean(nova) });
  } catch (error) {
    const denied = apiAuthResponse(error);
    if (denied) return denied;
    throw error;
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiCapability("view:roba_stoji");
    const origin = request.headers.get("origin");
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (!origin || !host || new URL(origin).host !== host) return Response.json({ error: "Zahtev nije sa portala." }, { status: 403, headers: NO_STORE });
    const form = await request.formData().catch(() => null);
    const parsed = idsSchema.safeParse(form?.getAll("id"));
    if (!parsed.success) return Response.json({ error: "Neispravan spisak artikala." }, { status: 400, headers: NO_STORE });
    const wanted = new Set(parsed.data);
    const data = await loadIdleStock();
    const hits = data.rows.filter((r) => wanted.has(r.id));
    return await workbook(user, data, hits, `označeno na ekranu: ${hits.length}`, { oznaceno: hits.length });
  } catch (error) {
    const denied = apiAuthResponse(error);
    if (denied) return denied;
    throw error;
  }
}

async function workbook(user: PortalUser, data: IdleStock, hits: IdleRow[], filter: string, after: Record<string, unknown>) {
  // Isti raspored kao ekran: brend → grupa → artikli po VP vrednosti.
  const ordered = idleGroups(hits).flatMap((b) => b.groups.flatMap((g) => g.rows.map((r) => ({ r, group: g.rest ? "ostalo" : g.label }))));
  const total = hits.reduce((s, r) => s + (r.value ?? 0), 0);
  const head = ["Šifra", "Naziv", "Brend", "Grupa", "Stanje", "JM", "VP cena (bez PDV-a)", "VP vrednost", "Poslednja prodaja", "Prodato 12 meseci", "Prodato ukupno", "Kupaca", "Napomena"];
  const rows: Array<Array<string | number | null>> = [
    [`Roba koja stoji — ${dmy(data.today)}${data.stockDate ? ` · stanje lagera od ${dmy(data.stockDate)}` : ""}`],
    [filter],
    [],
    head,
    ...ordered.map(({ r, group }) => [
      r.code,
      r.name,
      r.brand,
      group,
      r.stock,
      unitLabel(r.unit),
      r.price,
      r.value,
      r.lastSaleOn ? dmy(r.lastSaleOn) : "nikad",
      r.sold12,
      r.soldTotal,
      r.buyers,
      [r.outOfProgramme ? "van programa" : null, r.isNew ? "nova roba" : null].filter(Boolean).join(", ") || null,
    ]),
    [],
    ["Ukupno", `${hits.length} artikala`, null, null, null, null, null, Math.round(total * 100) / 100],
  ];
  const buyersOf = await loadBuyersFor(ordered.map(({ r }) => r.id));
  const buyerRows: Array<Array<string | number | null>> = [
    [`Ko je uzimao — do ${BUYERS_SHOWN} kupaca po artiklu, po ukupno uzetoj količini`],
    [],
    ["Šifra", "Artikal", "Kupac", "Mesto", "Uzeo ukupno", "JM", "Faktura", "Poslednji put uzeo", "Poslednja cena (neto)", "Poslednja faktura bilo čega", "Kontakt", "Telefon", "Komercijalista"],
  ];
  for (const { r } of ordered) {
    const b = buyersOf.get(r.id);
    if (!b) {
      buyerRows.push([r.code, r.name, "niko po uvezenim fakturama"]);
      continue;
    }
    for (const k of b.buyers) {
      buyerRows.push([r.code, r.name, k.name, k.city, k.quantity, unitLabel(r.unit), k.purchases, dmy(k.lastOn), k.lastPrice, k.lastAnyOn ? dmy(k.lastAnyOn) : null, k.contactName, k.phones.join(", ") || null, k.reps.join(", ") || "bez komercijaliste"]);
    }
    if (b.total > b.buyers.length) buyerRows.push([r.code, r.name, `… još ${b.total - b.buyers.length} kupaca`]);
  }
  const body = buildXlsx({
    sheets: [
      { sheetName: "Roba koja stoji", rows, boldRows: [0, 3, rows.length - 1], widths: [12, 52, 12, 18, 10, 6, 14, 14, 14, 12, 12, 9, 16] },
      { sheetName: "Kupci", rows: buyerRows, boldRows: [0, 2], widths: [12, 44, 36, 16, 12, 6, 8, 14, 14, 16, 20, 26, 22] },
    ],
  });

  await recordAudit({
    actor: { id: user.id, name: user.name, role: user.role },
    action: AUDIT_ACTIONS.exportGenerated,
    entityType: "Izveštaj",
    entityId: "roba-koja-stoji",
    entityLabel: "Roba koja stoji (xlsx)",
    after: { redova: hits.length, ...after },
    reason: "Izvoz u XLSX",
  });

  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="roba-koja-stoji-${data.today}.xlsx"`,
      ...NO_STORE,
    },
  });
}
