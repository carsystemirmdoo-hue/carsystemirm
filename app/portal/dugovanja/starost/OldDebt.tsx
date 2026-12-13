"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { unmarkOldDebtAction } from "../actions";

type Entry = { key: string; label: string; sheet: string | null; invoices: number; total: number; firstIssued: string | null; lastIssued: string | null; markedAt: string; markedBy: string };

const whole = (n: number) => n.toLocaleString("sr-Latn-RS", { maximumFractionDigits: 0 });
const years = (a: string | null, b: string | null) => (!a ? "bez datuma" : a.slice(0, 4) === b?.slice(0, 4) ? a.slice(0, 4) : `${a.slice(0, 4)}–${(b ?? a).slice(0, 4)}`);
const dm = (s: string) => `${Number(s.slice(8, 10))}.${Number(s.slice(5, 7))}.${s.slice(0, 4)}.`;

/** „Stari dug“ (0068): izdvojeni nazivi iz tabela, sa dugmetom „Vratite u dug“ za vlasnika i kancelariju. */
export function OldDebtTable({ entries, canEdit }: { entries: Entry[]; canEdit: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Record<string, string>>({});
  const back = (e: Entry) => {
    if (!window.confirm(`„${e.label}“ vratiti u dug? Ponovo ulazi u ukupan dug, „kasni“, naplatu i stop listu.`)) return;
    start(async () => {
      const r = await unmarkOldDebtAction({ key: e.key });
      setMsg({ ...msg, [e.key]: r?.text ?? "Greška." });
      if (r?.ok) router.refresh();
    });
  };
  return (
    <div className="portal-table-wrap">
      <table className="portal-table">
        <thead>
          <tr>
            <th scope="col">Naziv u tabeli</th>
            <th scope="col">Tabela</th>
            <th scope="col">Iznos</th>
            <th scope="col">Faktura</th>
            <th scope="col">Godina fakture</th>
            <th scope="col">Izdvojio</th>
            {canEdit ? <th scope="col" aria-label="Radnja" /> : null}
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.key}>
              <th scope="row">{e.label}</th>
              <td>{e.sheet ?? "—"}</td>
              <td>{e.total > 0 ? whole(e.total) : <span className="portal-table-sub">nije više u tabeli</span>}</td>
              <td>{e.invoices}</td>
              <td>{e.invoices ? years(e.firstIssued, e.lastIssued) : "—"}</td>
              <td>{e.markedBy}<small className="portal-table-sub"> {dm(e.markedAt)}</small></td>
              {canEdit ? (
                <td>
                  <button type="button" className="portal-button" disabled={pending} onClick={() => back(e)}>Vratite u dug</button>
                  {msg[e.key] ? <small className="portal-table-sub"> {msg[e.key]}</small> : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
