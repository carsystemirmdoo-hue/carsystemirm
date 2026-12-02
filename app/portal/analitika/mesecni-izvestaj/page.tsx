import Link from "next/link";
import { PageHeader } from "@/components/portal/PortalPrimitives";
import { requireCapability } from "@/lib/authz/session";
import { ownerMonthlyReport, ownerReportEnabled, ownerReportRecipients } from "@/lib/sales/owner-report-mail";

export const metadata = { title: "Mesečni izveštaj" };
export const dynamic = "force-dynamic";

/**
 * Pregled mesečnog izveštaja vlasniku (2026-12-02): isti sadržaj koji 1. u mesecu ide mejlom,
 * za prethodni mesec, u opsegu prijavljenog korisnika. Ova strana ništa ne šalje.
 */
export default async function OwnerMonthlyReportPage() {
  const user = await requireCapability("view:analitika", "/portal/analitika/mesecni-izvestaj");
  const report = await ownerMonthlyReport(user);
  const recipients = ownerReportRecipients().length;
  const status = ownerReportEnabled() && recipients > 0
    ? `Mejl se šalje 1. u mesecu u 7 h (${recipients} ${recipients === 1 ? "primalac" : "primaoca"}).`
    : "Slanje mejla još nije uključeno — ovo je pregled sadržaja.";

  return (
    <>
      <PageHeader
        eyebrow="Pregled"
        title="Mesečni izveštaj"
        description={`Sadržaj mesečnog mejla za ${report.period.label} ${status}`}
        actions={<Link href="/portal/analitika/godine" className="portal-button">Prodaja po godinama</Link>}
      />
      <section className="portal-panel">
        <p className="portal-page-note"><strong>Naslov:</strong> {report.subject}</p>
        {/* HTML gradi buildOwnerMonthlyEmail; svaki tekst iz baze je u njemu izbegnut (esc). */}
        <div className="portal-mail-preview" dangerouslySetInnerHTML={{ __html: report.html }} />
      </section>
    </>
  );
}
