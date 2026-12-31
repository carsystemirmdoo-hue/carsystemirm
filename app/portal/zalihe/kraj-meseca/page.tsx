import Link from "next/link";
import { PageHeader } from "@/components/portal/PortalPrimitives";
import { MONTH_END_PATH, MonthEndReport } from "@/features/portal/MonthEndReport";
import { requireCapability } from "@/lib/authz/session";
import { previousMonth, sameMonthLastYear } from "@/lib/stock/monthEnd.mjs";
import { listMonthEnds, monthEndComparison, type MonthEndView } from "@/lib/stock/month-end-service";

export const metadata = { title: "Lager na kraju meseca" };
export const dynamic = "force-dynamic";

const PATH = MONTH_END_PATH;
export default async function Page({ searchParams }: { searchParams: Promise<{ mesec?: string; poredi?: string; po?: string }> }) {
  await requireCapability("view:zalihe", PATH);
  const params = await searchParams;
  const months = await listMonthEnds();
  const view: MonthEndView = params.po === "grupa" ? "grupa" : "brend";
  const mode = params.poredi === "mesec" ? "mesec" : "godina";

  const header = (
    <PageHeader
      eyebrow="Logistika"
      title="Lager na kraju meseca"
      description="VP vrednost robe na lageru na kraju svakog meseca, po VP ceni iz izveštaja tog dana — da se vidi stvaran rast ili pad zaliha, a ne preračun po današnjim cenama."
      meta={<Link href="/portal/zalihe">← Zalihe</Link>}
    />
  );
  if (!months) {
    return (
      <>
        {header}
        <section className="portal-panel"><p className="portal-empty">Čuvanje stanja na kraju meseca još nije uključeno na ovoj bazi.</p></section>
      </>
    );
  }
  if (!months.length) {
    return (
      <>
        {header}
        <section className="portal-panel">
          <p className="portal-empty">
            Još nema sačuvanog meseca. Svaki potvrđen lager upisuje stanje svog meseca; ranije godine se dodaju otpremanjem izvoza „Stanje zaliha“ na poslednji dan meseca (npr. 31.12.2025) u <Link href="/portal/zalihe/uvoz">Uvozu lagera</Link>.
          </p>
        </section>
      </>
    );
  }

  const selected = months.find((m) => m.month === params.mesec) ?? months[0];
  const target = mode === "mesec" ? previousMonth(selected.month) : sameMonthLastYear(selected.month);
  const compare = months.find((m) => m.month === target) ?? null;
  const { groups, total } = await monthEndComparison(selected.month, compare?.month ?? null, view);

  return (
    <>
      {header}
      <MonthEndReport months={months} selected={selected} compare={compare} target={target} groups={groups} total={total} view={view} mode={mode} />
    </>
  );
}
