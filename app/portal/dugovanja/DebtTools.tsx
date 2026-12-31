"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { refreshDebtsAction, uploadDebtsAction, type DebtActionResult } from "./actions";

/** „Osveži sada“ i otpremanje tabele (2026-11-10). */
export function DebtTools({ canRefresh, canUpload }: { canRefresh: boolean; canUpload: boolean }) {
  const [msg, setMsg] = useState<DebtActionResult>(null);
  const [pending, start] = useTransition();
  const [upload, uploadAction, uploading] = useActionState(uploadDebtsAction, null);
  const shown = upload ?? msg;
  const form = useRef<HTMLFormElement>(null);
  return (
    <div className="dg-tools">
      {canRefresh ? (
        <button type="button" className="portal-button" disabled={pending} onClick={() => start(async () => setMsg(await refreshDebtsAction()))}>
          {pending ? "Čitam tabelu…" : "Osveži sada"}
        </button>
      ) : null}
      {canUpload ? (
        <form action={uploadAction} ref={form}>
          {/* Izbor fajla odmah šalje tabelu; polje ostaje dostupno tastaturi i čitaču ekrana. */}
          <label className="portal-button dg-file" data-busy={uploading || undefined}>
            <input
              type="file"
              name="fajl"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              disabled={uploading}
              onChange={(e) => { if (e.currentTarget.files?.length) form.current?.requestSubmit(); }}
            />
            <span>{uploading ? "Učitavam…" : "Učitajte tabelu"}</span>
          </label>
        </form>
      ) : null}
      {shown ? <p className={`dg-msg ${shown.ok ? "" : "dg-msg--err"}`} role="status">{shown.text}</p> : null}
    </div>
  );
}
