"use client";

import { useActionState, useState } from "react";
import { Badge, type Tone } from "@/components/portal/PortalPrimitives";
import type { DayCustomer, ShipmentView } from "@/lib/shipping/otprema-service";
import { categoryLabel, SHIPMENT_STATUS } from "@/lib/shipping/otpremaRules.mjs";
import {
  announceAction,
  cancelAction,
  refreshStatusesAction,
  resolveUnknownAction,
  saveAddressAction,
  saveDraftAction,
  type OtpremaState,
} from "./actions";

const INIT: OtpremaState = { ok: null, error: null };
const money = new Intl.NumberFormat("sr-RS", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kg = new Intl.NumberFormat("sr-RS", { maximumFractionDigits: 2 });
const hm = (iso: string | null) => (iso ? new Date(iso).toLocaleString("sr-RS", { timeZone: "Europe/Belgrade", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");

function Msg({ state }: { state: OtpremaState }) {
  if (state.error) return <span role="alert" className="portal-error">{state.error}</span>;
  if (state.ok) return <span role="status">{state.ok}</span>;
  return null;
}

function StatusBadge({ s }: { s: ShipmentView }) {
  const meta = (SHIPMENT_STATUS as Record<string, { label: string; tone: string }>)[s.status] ?? { label: s.status, tone: "neutral" };
  return <Badge tone={meta.tone as Tone} dot>{meta.label}</Badge>;
}

/* ------------------------------------------------------------------ vrh: najava i statusi */

export function AnnouncePanel({ date, drafts, bexReady, bexNote }: { date: string; drafts: number; bexReady: boolean; bexNote: string | null }) {
  const [state, action, pending] = useActionState(announceAction, INIT);
  const [refresh, refreshAction, refreshing] = useActionState(refreshStatusesAction, INIT);
  return (
    <div className="portal-inline-form" style={{ flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
      <form action={action} className="portal-inline-form" style={{ gap: "0.75rem", alignItems: "center" }}>
        <input type="hidden" name="datum" value={date} />
        <label style={{ display: "inline-flex", gap: "0.4rem", alignItems: "center" }}>
          <input type="checkbox" name="potvrda" value="da" disabled={!bexReady || !drafts} />
          Proverio sam težine i broj paketa
        </label>
        <button type="submit" className="portal-button" data-variant="primary" disabled={pending || !bexReady || !drafts}>
          {pending ? "Šaljem BEX-u…" : `Najavi BEX-u (${drafts})`}
        </button>
      </form>
      <form action={refreshAction}>
        <button type="submit" className="portal-button" disabled={refreshing || !bexReady}>
          {refreshing ? "Proveravam…" : "Osveži statuse"}
        </button>
      </form>
      {bexNote ? <span className="portal-muted">{bexNote}</span> : null}
      <Msg state={state} />
      <Msg state={refresh} />
    </div>
  );
}

/* ------------------------------------------------------------------ adresa */

function AddressForm({ c, onDone }: { c: DayCustomer; onDone?: () => void }) {
  const [state, action, pending] = useActionState(async (p: OtpremaState, f: FormData) => {
    const r = await saveAddressAction(p, f);
    if (r.ok) onDone?.();
    return r;
  }, INIT);
  const a = c.address;
  return (
    <form action={action} className="portal-inline-form" style={{ flexWrap: "wrap", gap: "0.5rem" }} aria-label={`Adresa za dostavu — ${c.customerName}`}>
      <input type="hidden" name="kupac" value={c.customerId} />
      <input name="primalac" defaultValue={a?.recipientName ?? c.customerName.slice(0, 50)} placeholder="Naziv primaoca" aria-label="Naziv primaoca" maxLength={50} required />
      <input name="mesto" defaultValue={a?.place ?? c.customerCity ?? ""} placeholder="Mesto" aria-label="Mesto" maxLength={45} required style={{ maxWidth: "11rem" }} />
      <input name="ulica" defaultValue={a?.street ?? ""} placeholder="Ulica" aria-label="Ulica" maxLength={50} required />
      <input name="broj" defaultValue={a?.houseNumber ?? ""} placeholder="Broj" aria-label="Kućni broj" maxLength={20} style={{ maxWidth: "5rem" }} />
      <input name="telefon" defaultValue={a?.phone ?? ""} placeholder="Telefon" aria-label="Telefon" maxLength={50} required style={{ maxWidth: "10rem" }} />
      <input name="kontakt" defaultValue={a?.contactPerson ?? ""} placeholder="Kontakt osoba" aria-label="Kontakt osoba" maxLength={50} style={{ maxWidth: "10rem" }} />
      <button type="submit" className="portal-button" disabled={pending}>{pending ? "Čuvam…" : "Sačuvajte adresu"}</button>
      <Msg state={state} />
    </form>
  );
}

/* ------------------------------------------------------------------ jedan kupac */

function DraftForm({ c, date, current }: { c: DayCustomer; date: string; current: ShipmentView | null }) {
  const [state, action, pending] = useActionState(saveDraftAction, INIT);
  const free = c.invoices.filter((i) => !i.shipmentId || i.shipmentId === current?.id);
  return (
    <form action={action} className="portal-inline-form" style={{ flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
      <input type="hidden" name="kupac" value={c.customerId} />
      <input type="hidden" name="datum" value={date} />
      {free.map((i) => (
        <label key={i.id} style={{ display: "inline-flex", gap: "0.3rem", alignItems: "center" }}>
          <input type="checkbox" name="otpremnica" value={i.id} defaultChecked={!current || current.invoiceIds.includes(i.id)} />
          {i.number} <small>({money.format(i.total)})</small>
        </label>
      ))}
      <input name="kg" defaultValue={current ? String(current.weightKg).replace(".", ",") : ""} placeholder="kg" aria-label="Težina u kg" inputMode="decimal" required style={{ maxWidth: "5.5rem" }} />
      <input name="paketa" defaultValue={current ? String(current.packages) : ""} placeholder="paketa" aria-label="Broj paketa" inputMode="numeric" required style={{ maxWidth: "5.5rem" }} />
      <input name="napomena" defaultValue={current?.notePublic ?? ""} placeholder="Napomena na adresnici" aria-label="Napomena na adresnici" maxLength={255} />
      <button type="submit" className="portal-button" data-variant="primary" disabled={pending}>
        {pending ? "Čuvam…" : current ? "Izmenite" : "Spremno za slanje"}
      </button>
      <Msg state={state} />
    </form>
  );
}

function ShipmentLine({ s, canShip }: { s: ShipmentView; canShip: boolean }) {
  const [cancel, cancelFormAction, cancelling] = useActionState(cancelAction, INIT);
  const [resolve, resolveFormAction, resolving] = useActionState(resolveUnknownAction, INIT);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", alignItems: "center" }}>
      <StatusBadge s={s} />
      <span>
        {s.packages} pak. · {kg.format(s.weightKg)} kg · {categoryLabel(s.category)}
        {s.bexShipmentId ? <> · BEX <strong>{s.bexShipmentId}</strong></> : null}
      </span>
      {s.lastStatusName ? <span className="portal-muted">{s.lastStatusName}{s.lastStatusAt ? ` · ${hm(s.lastStatusAt)}` : ""}</span> : null}
      {s.error ? <span className="portal-error">{s.error}</span> : null}
      {s.status === "najavljeno" ? (
        <>
          <a className="portal-button" href={`/api/portal/otprema/adresnica/${s.id}`} target="_blank" rel="noopener">Adresnica (PDF)</a>
        </>
      ) : null}
      {canShip && (s.status === "nepoznato" || s.status === "slanje") ? (
        <form action={resolveFormAction} className="portal-inline-form" style={{ gap: "0.4rem" }}>
          <input type="hidden" name="posiljka" value={s.id} />
          <input name="bex" placeholder="BEX broj iz portala" aria-label="BEX broj pošiljke" inputMode="numeric" style={{ maxWidth: "10rem" }} />
          <button type="submit" className="portal-button" disabled={resolving}>Upiši ishod</button>
          <small className="portal-muted">prazno = nema je u BEX portalu, vrati u spremno</small>
        </form>
      ) : null}
      {canShip && s.status !== "otkazano" && s.status !== "slanje" && s.status !== "nepoznato" ? (
        <form action={cancelFormAction} className="portal-inline-form" style={{ gap: "0.4rem" }}>
          <input type="hidden" name="posiljka" value={s.id} />
          <input type="hidden" name="razlog" value="" />
          <button type="submit" className="portal-button" data-variant="ghost" disabled={cancelling}>
            {s.status === "najavljeno" ? "Otkažite u BEX-u" : "Uklonite"}
          </button>
        </form>
      ) : null}
      <Msg state={cancel} />
      <Msg state={resolve} />
    </div>
  );
}

export function CustomerRow({ c, date, canShip }: { c: DayCustomer; date: string; canShip: boolean }) {
  const [editAddress, setEditAddress] = useState(false);
  const live = c.shipments.filter((s) => s.status !== "otkazano");
  const editable = live.find((s) => s.status === "nacrt" || s.status === "greska") ?? null;
  const locked = live.filter((s) => s.status !== "nacrt" && s.status !== "greska");
  const freeInvoices = c.invoices.filter((i) => !i.shipmentId || i.shipmentId === editable?.id);
  const needsAddress = c.addressProblems.length > 0;
  return (
    <article className="portal-panel" style={{ padding: "0.9rem 1rem", display: "grid", gap: "0.6rem" }}>
      <header style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem", alignItems: "baseline", justifyContent: "space-between" }}>
        <div>
          <strong>{c.customerName}</strong>
          {c.customerCity ? <span className="portal-muted"> · {c.customerCity}</span> : null}
          {c.invoices.length ? (
            <span className="portal-muted"> · otpremnice: {c.invoices.map((i) => i.number).join(", ")}</span>
          ) : null}
        </div>
        <div className="portal-muted">
          {c.address ? (
            <>
              {c.address.recipientName}, {c.address.street}{c.address.houseNumber ? ` ${c.address.houseNumber}` : ""}, {c.address.place} · {c.address.phone}{" "}
              {canShip ? (
                <button type="button" className="portal-button" data-variant="ghost" onClick={() => setEditAddress((v) => !v)}>
                  {editAddress ? "zatvori" : "izmeni"}
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </header>
      {canShip && (needsAddress || editAddress) ? (
        <div>
          {needsAddress ? <p className="portal-error" style={{ margin: "0 0 0.4rem" }}>{c.addressProblems.join(" ")} Upišite adresu za dostavu:</p> : null}
          <AddressForm c={c} onDone={() => setEditAddress(false)} />
        </div>
      ) : null}
      {locked.map((s) => <ShipmentLine key={s.id} s={s} canShip={canShip} />)}
      {editable ? <ShipmentLine s={editable} canShip={canShip} /> : null}
      {!canShip && needsAddress ? <p className="portal-error" style={{ margin: 0 }}>{c.addressProblems.join(" ")}</p> : null}
      {canShip && !needsAddress && (editable || freeInvoices.length) ? <DraftForm c={c} date={date} current={editable} /> : null}
    </article>
  );
}
