import { z } from "zod";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import { apiAuthResponse, requireApiCapability } from "@/lib/authz/session";
import { buildXlsx, XLSX_MIME } from "@/lib/export/xlsxFile.mjs";
import { loadIdleStock } from "@/lib/stock/idle-stock-service";
import { DEFAULT_IDLE, filterIdle, IDLE_CHOICES } from "@/lib/stock/idleStock.mjs";
import { foldText } from "@/lib/stock/lagerSearch.mjs";

/** Izvoz „Roba koja stoji“ u .xlsx — isti filteri i isti servis kao ekran, po VP vrednosti. */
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

export async function GET(request: Request) {
  try {
    const user = await requireApiCapability("view:roba_stoji");
    const parsed = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()));
    if (!parsed.success) return Response.json({ error: "Neispravni parametri." }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
    const { bez, brend, q = "", nova } = parsed.data;
    const data = await loadIdleStock();
    const hits = filterIdle(data.rows, { brand: brend, choice: bez, includeNew: Boolean(nova), words: foldText(q).split(" ").filter(Boolean), today: data.today });

    const head = ["Šifra", "Naziv", "Brend", "Stanje", "JM", "VP cena (bez PDV-a)", "VP vrednost", "Poslednja prodaja", "Prodato 12 meseci", "Prodato ukupno", "Kupaca", "Napomena"];
    const rows: Array<Array<string | number | null>> = [
      [`Roba koja stoji — ${dmy(data.today)}${data.stockDate ? ` · stanje lagera od ${dmy(data.stockDate)}` : ""}`],
      [[bez === "nikad" ? "nikad prodato" : `bez prodaje duže od ${bez} mes.`, brend ? `brend: ${brend}` : "svi brendovi", q.trim() ? `pretraga: ${q.trim()}` : null].filter(Boolean).join(" · ")],
      [],
      head,
      ...hits.map((r) => [
        r.code,
        r.name,
        r.brand,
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
    ];
    const body = buildXlsx({ sheetName: "Roba koja stoji", rows, boldRows: [0, 3], widths: [12, 52, 12, 10, 6, 14, 14, 14, 12, 12, 9, 16] });

    await recordAudit({
      actor: { id: user.id, name: user.name, role: user.role },
      action: AUDIT_ACTIONS.exportGenerated,
      entityType: "Izveštaj",
      entityId: "roba-koja-stoji",
      entityLabel: "Roba koja stoji (xlsx)",
      after: { redova: hits.length, bezProdaje: bez, brend: brend ?? null, pretraga: q.trim() || null, novaRoba: Boolean(nova) },
      reason: "Izvoz u XLSX",
    });

    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": XLSX_MIME,
        "Content-Disposition": `attachment; filename="roba-koja-stoji-${data.today}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    const denied = apiAuthResponse(error);
    if (denied) return denied;
    throw error;
  }
}
