"use server";

import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { can } from "@/lib/authz/permissions.mjs";
import { requireCapability, requireSessionMfaOrReauth } from "@/lib/authz/session";
import { formatMegabytes } from "@/lib/import/upload-limits.mjs";
import { MAX_STOCK_FILE_BYTES } from "@/lib/stock/readStockFile.mjs";
import { settleArrivals } from "@/lib/procurement/incoming-service";
import { confirmStockImport, discardStockImport, saveHistoricalMonthEnd, StockImportError, uploadStockReport } from "@/lib/stock/stock-import-service";

/*
 * Lager — serverske akcije (dok. 65). Svaka SAMA proverava `imports:write` (vlasnik i
 * kancelarija); skriveno dugme nije ovlašćenje. Otpremanje samo čita fajl i upisuje ga
 * za pregled. Potvrda i odbacivanje traže drugi faktor iz ove radne sesije (prijava
 * lozinkom i kodom, važi do 30 dana na uređaju); bez njega ili posle isteka sesije korisnik ide
 * na prijavu, odnosno potvrdu identiteta, i vraća se na isti uvoz.
 * Ponovljen klik posle odluke ne menja ništa: prikazuje se već zapisani ishod.
 */
const PATH = "/portal/zalihe/uvoz";

export type StockImportActionState = { error: string | null; ok: string | null };

function sameActor<T extends Parameters<typeof can>[0] & { id: string }>(actor: { id: string }, fresh: T): T {
  if (fresh.id !== actor.id || !can(fresh, "imports:write")) forbidden();
  return fresh;
}

/** Povratak posle ponovne potvrde identiteta: isti uvoz. */
const decisionPath = (importId: string) => (UUID.test(importId) ? `${PATH}/${importId}?identitet=potvrdjen` : PATH);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const message = (error: unknown) => (error instanceof StockImportError ? error.message : null);
/** Odluka je već zapisana (npr. drugi klik): ništa se ne ponavlja, prikazuje se zapisani ishod. */
const decided = (error: unknown) => error instanceof StockImportError && error.code === "odluceno";

export async function uploadStockAction(_prev: StockImportActionState, formData: FormData): Promise<StockImportActionState> {
  const actor = await requireCapability("imports:write", PATH);
  const file = formData.get("lager");
  if (!(file instanceof File) || file.size === 0) return { error: "Izaberite PDF, XLSX ili CSV izvoz lagera.", ok: null };
  if (file.size > MAX_STOCK_FILE_BYTES) return { error: `Fajl je veći od ${formatMegabytes(MAX_STOCK_FILE_BYTES)}.`, ok: null };
  let importId: string;
  let duplicate = false;
  let recheck = false;
  let sameContent = false;
  try {
    const result = await uploadStockReport(actor, { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    importId = result.importId;
    duplicate = result.duplicate;
    recheck = Boolean(result.recheckOf);
    sameContent = Boolean(result.sameContent);
  } catch (error) {
    const m = message(error);
    if (m) return { error: `Lager nije prihvaćen: ${m}`, ok: null };
    console.error("[lager] otpremanje nije uspelo", (error as Error)?.name);
    return { error: "Otpremanje nije uspelo. Ništa nije upisano; pokušajte ponovo.", ok: null };
  }
  revalidatePath(PATH);
  redirect(`${PATH}/${importId}${recheck ? "?ponovo=1" : sameContent ? "?isti=sadrzaj" : duplicate ? "?isti=1" : ""}`);
}

export async function confirmStockAction(_prev: StockImportActionState, formData: FormData): Promise<StockImportActionState> {
  const importId = String(formData.get("importId") ?? "");
  const back = decisionPath(importId);
  // Drugi faktor iz radne sesije istog korisnika sa istim pravom; inače prijava/potvrda sa povratkom na uvoz.
  const actor = sameActor(await requireCapability("imports:write", back), await requireSessionMfaOrReauth(back));
  if (formData.get("potvrda") !== "da") return { error: "Potvrdite da ste pregledali izveštaj.", ok: null };
  try {
    await confirmStockImport(actor, { importId, note: String(formData.get("napomena") ?? "") });
  } catch (error) {
    if (decided(error)) redirect(`${PATH}/${importId}?ishod=vec-odluceno`);
    const m = message(error);
    if (m) return { error: m, ok: null };
    throw error;
  }
  // Roba u dolasku (0064): nov lager odmah zatvara stavke čije je stanje poraslo. Ne sme da obori potvrdu.
  await settleArrivals().catch(() => undefined);
  revalidatePath(PATH);
  revalidatePath("/portal/zalihe");
  revalidatePath("/portal/porudzbine");
  // Posle odluke forma više ne postoji na strani; ishod nosi adresa.
  redirect(`${PATH}/${importId}?ishod=potvrdjeno`);
}

export async function discardStockAction(_prev: StockImportActionState, formData: FormData): Promise<StockImportActionState> {
  const importId = String(formData.get("importId") ?? "");
  const back = decisionPath(importId);
  // Drugi faktor iz radne sesije istog korisnika sa istim pravom; inače prijava/potvrda sa povratkom na uvoz.
  const actor = sameActor(await requireCapability("imports:write", back), await requireSessionMfaOrReauth(back));
  try {
    await discardStockImport(actor, { importId, note: String(formData.get("razlog") ?? "") });
  } catch (error) {
    if (decided(error)) redirect(`${PATH}/${importId}?ishod=vec-odluceno`);
    const m = message(error);
    if (m) return { error: m, ok: null };
    throw error;
  }
  revalidatePath(PATH);
  redirect(`${PATH}/${importId}?ishod=odbaceno`);
}

/** Istorijski izvoz na poslednji dan meseca → samo stanje tog meseca (0070); važeći lager se ne menja. */
export async function saveMonthEndAction(_prev: StockImportActionState, formData: FormData): Promise<StockImportActionState> {
  const importId = String(formData.get("importId") ?? "");
  const back = decisionPath(importId);
  const actor = sameActor(await requireCapability("imports:write", back), await requireSessionMfaOrReauth(back));
  if (formData.get("potvrda") !== "da") return { error: "Potvrdite da je izvoz stanje na poslednji dan meseca.", ok: null };
  try {
    await saveHistoricalMonthEnd(actor, { importId, note: String(formData.get("napomena") ?? "") });
  } catch (error) {
    if (decided(error)) redirect(`${PATH}/${importId}?ishod=vec-odluceno`);
    const m = message(error);
    if (m) return { error: m, ok: null };
    throw error;
  }
  revalidatePath(PATH);
  revalidatePath("/portal/zalihe/kraj-meseca");
  redirect(`${PATH}/${importId}?ishod=kraj-meseca`);
}
