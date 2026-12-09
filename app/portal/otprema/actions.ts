"use server";

import { revalidatePath } from "next/cache";
import { requireCapability } from "@/lib/authz/session";
import {
  announceShipments,
  cancelShipment,
  linkInvoicesToShipment,
  OtpremaError,
  refreshShipmentStatuses,
  resolveUnknownShipment,
  saveDeliveryAddress,
  saveShipmentDraft,
  searchShipmentCustomers,
} from "@/lib/shipping/otprema-service";
import { parseKg, parsePackages } from "@/lib/shipping/otpremaRules.mjs";

export type OtpremaState = { ok: string | null; error: string | null };

const PATH = "/portal/otprema";
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

async function run(fn: () => Promise<string>): Promise<OtpremaState> {
  try {
    const ok = await fn();
    revalidatePath(PATH);
    return { ok, error: null };
  } catch (e) {
    if (e instanceof OtpremaError) return { ok: null, error: e.message };
    throw e;
  }
}

export async function saveDraftAction(_prev: OtpremaState, form: FormData): Promise<OtpremaState> {
  const user = await requireCapability("shipments:create", PATH);
  return run(async () => {
    await saveShipmentDraft(user, {
      customerId: str(form, "kupac"),
      date: str(form, "datum"),
      invoiceIds: form.getAll("otpremnica").map(String),
      weightKg: parseKg(form.get("kg")),
      packages: parsePackages(form.get("paketa")),
      notePublic: str(form, "napomena"),
    });
    return "Sačuvano — spremno za slanje.";
  });
}

export async function saveAddressAction(_prev: OtpremaState, form: FormData): Promise<OtpremaState> {
  const user = await requireCapability("shipments:create", PATH);
  return run(async () => {
    await saveDeliveryAddress(user, str(form, "kupac"), {
      recipientName: str(form, "primalac"),
      place: str(form, "mesto"),
      street: str(form, "ulica"),
      houseNumber: str(form, "broj"),
      phone: str(form, "telefon"),
      contactPerson: str(form, "kontakt"),
    });
    return "Adresa sačuvana.";
  });
}

export async function announceAction(_prev: OtpremaState, form: FormData): Promise<OtpremaState> {
  const user = await requireCapability("shipments:create", PATH);
  if (form.get("potvrda") !== "da") return { ok: null, error: "Označite potvrdu pre slanja BEX-u." };
  return run(async () => {
    const r = await announceShipments(user, { date: str(form, "datum") });
    const parts = [`Najavljeno: ${r.announced}.`];
    if (r.failed.length) parts.push(`BEX odbio: ${r.failed.map((f) => `${f.name} (${f.error})`).join("; ")}.`);
    if (r.unknown) parts.push(`Bez odgovora BEX-a: ${r.unknown} — proverite u BEX portalu pre ponovnog slanja.`);
    if (!r.announced && !r.failed.length && !r.unknown) return "Nema pošiljaka spremnih za slanje.";
    return parts.join(" ");
  });
}

export async function cancelAction(_prev: OtpremaState, form: FormData): Promise<OtpremaState> {
  const user = await requireCapability("shipments:create", PATH);
  return run(async () => {
    await cancelShipment(user, str(form, "posiljka"), str(form, "razlog"));
    return "Pošiljka otkazana.";
  });
}

export async function resolveUnknownAction(_prev: OtpremaState, form: FormData): Promise<OtpremaState> {
  const user = await requireCapability("shipments:create", PATH);
  const raw = str(form, "bex").replace(/\D/g, "");
  return run(async () => {
    await resolveUnknownShipment(user, { id: str(form, "posiljka"), bexShipmentId: raw ? Number(raw) : null });
    return raw ? `Upisan BEX broj ${raw}.` : "Vraćeno u spremno za slanje.";
  });
}

export async function refreshStatusesAction(): Promise<OtpremaState> {
  const user = await requireCapability("view:otprema", PATH);
  return run(async () => {
    const r = await refreshShipmentStatuses(user);
    if (!r.checked) return "Nema pošiljaka za proveru.";
    return `Provereno ${r.checked}, osveženo ${r.updated}${r.failed ? `, bez odgovora ${r.failed}` : ""}.`;
  });
}

export type CustomerSearchState = {
  query: string;
  results: { id: string; name: string; city: string | null; pib: string | null; hasAddress: boolean }[];
  error: string | null;
};

export async function searchCustomersAction(_prev: CustomerSearchState, form: FormData): Promise<CustomerSearchState> {
  const user = await requireCapability("shipments:create", PATH);
  const query = str(form, "trazi");
  try {
    const results = await searchShipmentCustomers(user, query);
    return { query, results, error: query.trim().length < 2 ? "Upišite bar dva slova." : results.length ? null : "Nema kupca sa tim nazivom." };
  } catch (e) {
    if (e instanceof OtpremaError) return { query, results: [], error: e.message };
    throw e;
  }
}

export async function linkInvoicesAction(_prev: OtpremaState, form: FormData): Promise<OtpremaState> {
  const user = await requireCapability("shipments:create", PATH);
  return run(async () => {
    const r = await linkInvoicesToShipment(user, { shipmentId: str(form, "posiljka"), invoiceIds: form.getAll("otpremnica").map(String) });
    return r.linked === 1 ? "Otpremnica povezana sa pošiljkom." : `Povezano otpremnica: ${r.linked}.`;
  });
}
