import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { sendStopListEmail } from "@/lib/credit/stop-list-mail";

export const dynamic = "force-dynamic";

/**
 * Jutarnja stop lista (Vercel Cron, vercel.json, radnim danima). Poziv mora nositi
 * `Authorization: Bearer <CRON_SECRET>`; bez podešene tajne ruta uvek odbija (fail-closed).
 * Samo slanje je dodatno isključeno dok nije CREDIT_STOP_EMAILS=1.
 */
function authorized(header: string | null) {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16 || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorized(request.headers.get("authorization"))) return NextResponse.json({ ok: false }, { status: 401 });
  const result = await sendStopListEmail();
  return NextResponse.json(result, { status: result.ok ? 200 : 500, headers: { "Cache-Control": "no-store" } });
}
