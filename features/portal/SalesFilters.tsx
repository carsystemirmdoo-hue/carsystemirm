import { DateRangeField } from "@/components/portal/DateRangeField";
import { PhaseNotice } from "@/components/portal/PhaseNotice";
import { sortCustomersByName } from "@/lib/customers/customerListFilter.mjs";
import Link from "next/link";
import { periodName } from "@/lib/portal/periodShortcuts.mjs";
import { FilterForm, FilterPop, FilterSelect } from "./FilterBar";
import styles from "./SalesFilters.module.css";

export interface FilterOptions {
  customers: { id: string; name: string }[];
  salespeople: { id: string; name: string }[];
  /** Komercijalisti za filter po dodeli; prazno = filter se ne prikazuje (npr. komercijalista vidi samo svoje). */
  reps?: { id: string; name: string }[];
  productGroups: string[];
  /** Brendovi za filter (Analitika); prazno = filter se ne prikazuje. */
  brands?: string[];
}

export interface AppliedFilter {
  from?: string;
  to?: string;
  kupac?: string;
  komercijalista?: string;
  zaduzen?: string;
  grupa?: string;
  brend?: string;
  prikaz?: string;
  /** Analitika: sa čim se poredi (`godina` | `period`). */
  poredi?: string;
  /** Analitika: izbor grupa/artikala i razvijene grupe — ostaju posle primene filtera. */
  izbor?: string;
  otvori?: string;
}

/**
 * Filteri u jednom redu: period, kupac, brend, „Još filtera“ i izvoz.
 *
 * Stanje živi u adresi (GET), pa je pretraga deljiva i preživljava osvežavanje.
 * Izbor se primenjuje odmah.
 */
export function SalesFilters({
  action,
  options,
  applied,
  view,
  exportView,
  salespersonOnInvoices,
}: {
  action: string;
  options: FilterOptions;
  applied: AppliedFilter;
  /** Izabrani prikaz (kartice iznad filtera), da ga filter ne vrati na podrazumevani. */
  view?: string;
  exportView: string;
  /**
   * Da li učitane fakture uopšte nose komercijalistu. Fakture iz PDF uvoza ga
   * nemaju, pa filter tada ne bi vratio ništa — ekran to kaže unapred.
   */
  salespersonOnInvoices?: boolean;
}) {
  const nemaGrupa = options.productGroups.length === 0;
  const nemaKomercijaliste =
    options.salespeople.length === 0 || salespersonOnInvoices === false;
  const exportParams = new URLSearchParams();
  exportParams.set("view", exportView);
  if (applied.from) exportParams.set("from", applied.from);
  if (applied.to) exportParams.set("to", applied.to);
  if (applied.kupac) exportParams.set("customerId", applied.kupac);
  if (applied.komercijalista)
    exportParams.set("salespersonId", applied.komercijalista);
  if (applied.zaduzen) exportParams.set("assignedTo", applied.zaduzen);
  if (applied.grupa) exportParams.set("productGroup", applied.grupa);
  if (applied.brend) exportParams.set("brand", applied.brend);
  const reps = options.reps ?? [];

  const all = (label: string, list: { value: string; label: string }[]) => [{ value: "", label }, ...list];
  const people = (list: { id: string; name: string }[]) => list.map((p) => ({ value: p.id, label: p.name }));
  const more = [applied.zaduzen, applied.komercijalista, applied.grupa].filter(Boolean).length;
  const reset = new URLSearchParams();
  if (applied.from || applied.to) {
    reset.set("from", applied.from ?? "");
    reset.set("to", applied.to ?? "");
  }
  if (view) reset.set("prikaz", view);

  return (
    <FilterForm action={action} label="Filteri">
      <FilterPop label={periodName(applied.from ?? "", applied.to ?? "")} active={Boolean(applied.from || applied.to)}>
        <div className={styles.period}>
          <DateRangeField
            key={`${applied.from}|${applied.to}`}
            nameOd="from"
            nameDo="to"
            defaultOd={applied.from}
            defaultDo={applied.to}
            zapamti
          />
          <button type="submit" className="portal-button" data-variant="primary">Primenite</button>
        </div>
      </FilterPop>
      <FilterSelect name="kupac" label="Kupac" value={applied.kupac ?? ""} options={all("Svi kupci", people(sortCustomersByName(options.customers)))} />
      {options.brands && options.brands.length > 0 ? (
        <FilterSelect name="brend" label="Brend" value={applied.brend ?? ""} options={all("Svi brendovi", options.brands.map((b) => ({ value: b, label: b })))} />
      ) : null}
      <FilterPop label={more ? `Još filtera (${more})` : "Još filtera"} active={more > 0}>
        <div className={styles.more}>
          {reps.length > 0 ? (
            <FilterSelect
              wide
              name="zaduzen"
              label="Zadužen komercijalista"
              value={applied.zaduzen ?? ""}
              options={[...all("svi", people(reps)), { value: "bez", label: "bez komercijaliste" }]}
              note="Po današnjoj dodeli kupca: ceo promet tih kupaca, i iz perioda pre dodele."
            />
          ) : null}
          {/* Polje koje ne može da vrati ništa se ne prikazuje (uvezene fakture nemaju komercijalistu;
              filter po dodeli je „Zadužen komercijalista“). */}
          {nemaKomercijaliste && !applied.komercijalista ? null : (
            <FilterSelect
              wide
              name="komercijalista"
              label="Komercijalista"
              value={applied.komercijalista ?? ""}
              options={all("svi", people(options.salespeople))}
              disabled={nemaKomercijaliste && !applied.komercijalista}
              note={nemaKomercijaliste ? "Fakture iz PDF uvoza nemaju upisanog komercijalistu, pa ovaj filter za sada ne daje rezultate." : undefined}
            />
          )}
          <FilterSelect
            wide
            name="grupa"
            label="Grupa proizvoda"
            value={applied.grupa ?? ""}
            options={all("sve grupe", options.productGroups.map((g) => ({ value: g, label: g })))}
            disabled={nemaGrupa && !applied.grupa}
            note={nemaGrupa ? "Grupe artikala još nisu uvezene iz BizniSoft šifarnika." : undefined}
          />
        </div>
      </FilterPop>
      {view ? <input type="hidden" name="prikaz" value={view} /> : null}
      {/* Analitika: izbor „Poredi sa“ ostaje posle primene filtera. */}
      {applied.poredi ? <input type="hidden" name="poredi" value={applied.poredi} /> : null}
      {applied.izbor ? <input type="hidden" name="izbor" value={applied.izbor} /> : null}
      {applied.otvori ? <input type="hidden" name="otvori" value={applied.otvori} /> : null}
      {applied.kupac || applied.brend || more ? (
        <Link className={styles.reset} href={`${action}?${reset.toString()}`} scroll={false}>Poništite filtere</Link>
      ) : null}
      <div className={styles.export}>
        <FilterPop label="Izvezite" align="right">
          <div className={styles.exportBody}>
            <div className={styles.formats}>
              {(["xlsx", "csv", "pdf"] as const).map((format) => (
                <a key={format} className="portal-button" href={`/api/portal/izvoz?format=${format}&${exportParams.toString()}`}>
                  {format.toUpperCase()}
                </a>
              ))}
            </div>
            <p>
              Izvoz poštuje primenjene filtere i Vaš opseg pristupa, sa vremenom
              nastanka u zaglavlju. Može sadržati više redova nego tabela na
              ekranu.
            </p>
          </div>
        </FilterPop>
      </div>
    </FilterForm>
  );
}

/** Prikaz kada uvoz još nije obavljen — razdvaja „nema podataka“ od „nije povezano“. */
export function NoInvoicesYet({ screen }: { screen: string }) {
  return (
    <PhaseNotice
      icon="sync"
      title={`${screen} čeka prvi uvoz faktura`}
      summary="Baza je spremna i ekran radi, ali još nije uvezena nijedna faktura. Uvezite fajl na ekranu Importi da bi se brojke popunile."
      requires={[
        "Izvoz iz BizniSoft-a u CSV formatu (tačka-zarez ili zarez kao razdvajač).",
        "Kolone: pib, kupac, broj_dokumenta, datum, vrsta_dokumenta, sifra_artikla, kolicina, cena, iznos_stavke.",
        "Dozvola za uvoz — ekran Importi.",
      ]}
      availability="Uvoz je dostupan odmah, na ekranu Importi"
    />
  );
}
