import { apiAuthResponse, requireApiCapability } from "@/lib/authz/session";
import { BexError } from "@/lib/bex/client.mjs";
import { OtpremaError, shipmentLabel } from "@/lib/shipping/otprema-service";

/**
 * Adresnica najavljene pošiljke kao PDF (A4, 4 polja). BEX token ostaje na serveru; pregledač
 * dobija samo PDF. `?polje=0..3` = od kog polja na listu (za delimično iskorišćen list).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiCapability("labels:print");
    const { id } = await params;
    const position = Number(new URL(request.url).searchParams.get("polje") ?? "0");
    const { pdf, bexShipmentId } = await shipmentLabel(user, id, position);
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...NO_STORE,
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="adresnica-${bexShipmentId}.pdf"`,
      },
    });
  } catch (e) {
    if (e instanceof OtpremaError) return Response.json({ error: e.message }, { status: 400, headers: NO_STORE });
    if (e instanceof BexError) return Response.json({ error: `BEX nije vratio adresnicu: ${e.message}` }, { status: 502, headers: NO_STORE });
    const denied = apiAuthResponse(e);
    if (denied) return denied;
    throw e;
  }
}
