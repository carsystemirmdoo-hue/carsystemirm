import { PageHeader } from "@/components/portal/PortalPrimitives";
import { requireCapability } from "@/lib/authz/session";
import { loadIdleStock } from "@/lib/stock/idle-stock-service";
import { IdleTable } from "./IdleTable";

export const metadata = { title: "Roba koja stoji" };

export const dynamic = "force-dynamic";

/** Roba koja stoji (2026-12-17): šta leži na lageru bez prodaje, koliko vredi i ko je to ranije kupovao. */
export default async function Page() {
  await requireCapability("view:roba_stoji", "/portal/roba-koja-stoji");
  const data = await loadIdleStock();
  return (
    <>
      <PageHeader
        eyebrow="Logistika"
        title="Roba koja stoji"
        description="Artikli kojih ima na stanju, a dugo se ne prodaju. Izaberite koliko dugo i koji brend, pa kliknite na artikal da vidite ko ga je ranije kupovao."
      />
      <IdleTable data={data} />
    </>
  );
}
