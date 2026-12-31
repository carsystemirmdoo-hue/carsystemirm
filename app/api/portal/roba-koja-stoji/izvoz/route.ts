import { z } from "zod";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import { apiAuthResponse, requireApiCapability } from "@/lib/authz/session";
import { buildXlsx, XLSX_MIME } from "@/lib/export/xlsxFile.mjs";
import { BUYERS_SHOWN, loadBuyersFor, loadIdleStock, type IdleRow, type IdleStock } from "@/lib/stock/idle-stock-service";
import type { PortalUser } from "@/lib/authz/user-repository";
import { brandStockValue, DEFAULT_IDLE, filterIdle, groupStockValue, IDLE_CHOICES, idleGroups } from "@/lib/stock/idleStock.mjs";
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
  const brands = idleGroups(hits);
  const ordered = brands.flatMap((br) => br.groups.flatMap((g) => g.rows.map((r) => ({ r, group: g.rest ? "ostalo" : g.label }))));
  const total = Math.round(hits.reduce((s, r) => s + (r.value ?? 0), 0) * 100) / 100;
  const head = ["Šifra", "Naziv", "Brend", "Grupa", "Stanje", "JM", "VP cena (bez PDV-a)", "VP vrednost", "Poslednja prodaja", "Prodato 12 meseci", "Prodato ukupno", "Kupaca", "Napomena"];
  const count = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "artikal" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "artikla" : "artikala"}`;
  const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1).replace(".", ",")} %` : null);
  const noPrice = (n: number) => (n ? `${n} bez VP cene nije u zbiru` : null);
  const rows: Array<Array<string | number | null>> = [
    [`Roba koja stoji — ${dmy(data.today)}${data.stockDate ? ` · stanje lagera od ${dmy(data.stockDate)}` : ""}`],
    [filter],
    [],
    head,
  ];
  const bold = [0, 3];
  // Brend po brend: artikli grupe pa „Zbir grupe“, a na kraju brenda „Ukupno <brend>“.
  for (const br of brands) {
    for (const g of br.groups) {
      for (const r of g.rows) {
        rows.push([
          r.code,
          r.name,
          r.brand,
          g.rest ? "ostalo" : g.label,
          r.stock,
          unitLabel(r.unit),
          r.price,
          r.value,
          r.lastSaleOn ? dmy(r.lastSaleOn) : "nikad",
          r.sold12,
          r.soldTotal,
          r.buyers,
          [r.outOfProgramme ? "van programa" : null, r.isNew ? "nova roba" : null].filter(Boolean).join(", ") || null,
        ]);
      }
      const gName = g.rest ? `${br.brand} · ostalo` : g.label;
      rows.push([null, `Zbir grupe ${gName}`, br.brand, g.rest ? "ostalo" : g.label, null, null, null, g.value, null, null, null, null, noPrice(g.withoutPrice) ?? count(g.count)]);
    }
    bold.push(rows.length);
    rows.push([`Ukupno ${br.brand}`, count(br.count), null, null, null, null, null, br.value, null, null, null, null, noPrice(br.withoutPrice)]);
    rows.push([]);
  }
  bold.push(rows.length);
  rows.push(["UKUPNO", count(hits.length), null, null, null, null, null, total]);
  // Pregled po brendovima, za brz pogled bez listanja.
  rows.push([], []);
  bold.push(rows.length);
  rows.push(["Zbir po brendovima"]);
  bold.push(rows.length);
  rows.push(["Brend", "Artikala", "VP vrednost", "Udeo", "Bez VP cene", "VP vrednost lagera brenda", "Od lagera brenda", "Udeo u celom lageru"]);
  for (const br of brands) {
    const stock = brandStockValue(br.brand, data.stockValueByGroup);
    rows.push([br.brand, br.count, br.value, pct(br.value, total), br.withoutPrice || null, stock, pct(br.value, stock), pct(br.value, data.inStockValue)]);
  }
  bold.push(rows.length);
  rows.push(["Ukupno", hits.length, total, total > 0 ? "100 %" : null, null, data.inStockValue, pct(total, data.inStockValue), pct(total, data.inStockValue)]);
  // Pregled po grupama, istim redosledom kao ekran.
  rows.push([], []);
  bold.push(rows.length);
  rows.push(["Zbir po grupama"]);
  bold.push(rows.length);
  rows.push(["Brend", "Grupa", "Artikala", "VP vrednost", "Udeo u brendu", "Udeo u ukupnom", "Bez VP cene", "VP vrednost lagera grupe", "Od lagera grupe", "Udeo u celom lageru"]);
  for (const br of brands) {
    for (const g of br.groups) {
      const stock = groupStockValue(br.brand, g.rows, data.stockValueByGroup);
      rows.push([br.brand, g.rest ? "ostalo" : g.label, g.count, g.value, pct(g.value, br.value), pct(g.value, total), g.withoutPrice || null, stock, pct(g.value, stock), pct(g.value, data.inStockValue)]);
    }
  }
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
      { sheetName: "Roba koja stoji", rows, boldRows: bold, widths: [12, 52, 12, 18, 10, 6, 14, 14, 14, 12, 12, 9, 16] },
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
