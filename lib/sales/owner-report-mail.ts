import "server-only";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import type { PortalUser } from "@/lib/authz/user-repository";
import { isAddress, sendMail, SmtpError } from "@/lib/mail/smtp.mjs";
import { mailConfig, publicBaseUrl } from "@/lib/ordering/order-email";
import { belgradeDate } from "@/lib/recommendations/customerRhythm.mjs";
import { collectionsSummary } from "@/lib/sales-tools/collections.mjs";
import { debtAging } from "@/lib/sales-tools/debtAging.mjs";
import { agingLines, collectionsData, receivablesSourceConfigured, refreshFromGoogle } from "@/lib/sales-tools/receivables-service";
import { buildOwnerMonthlyEmail, reportMonth } from "./ownerMonthlyReport.mjs";
import { loadSalesDays } from "./queries";
import { customerTrends, yearOverYear } from "./yearOverYear.mjs";

/**
 * Čitalac za slanje iz Cron-a: uloga vlasnika (vidi sve kupce), bez naloga u bazi.
 * Koristi se SAMO za čitanje brojeva mesečnog izveštaja.
 */
const REPORT_VIEWER: PortalUser = {
  id: "00000000-0000-0000-0000-000000000000",
  email: "",
  name: "Portal",
  initials: "P",
  role: "gazda",
  active: true,
  sessionVersion: 0,
  permissions: [],
};

/** Sadržaj mesečnog izveštaja za prethodni mesec, u opsegu čitaoca (vlasnik = svi kupci). */
export async function ownerMonthlyReport(viewer: PortalUser = REPORT_VIEWER, today = belgradeDate(new Date())) {
  const period = reportMonth(today);
  const [days, coll, aging] = await Promise.all([loadSalesDays(viewer, { to: period.to }), collectionsData(viewer), agingLines(viewer)]);
  const sales = yearOverYear(days, { cutoff: period.to });
  const trends = customerTrends(days, { cutoff: period.to });
  const from = coll.firstDay && coll.firstDay > period.from ? coll.firstDay : period.from;
  const collections = coll.firstDay && coll.firstDay <= period.to ? collectionsSummary(coll.events, coll.invoiced, { from, to: period.to }) : null;
  const debt = aging.snapshot ? debtAging(aging.lines, today, { top: 0 }) : null;
  const invoicesThrough = days.reduce<string | null>((max, d) => (max === null || d.day > max ? d.day : max), null);
  return { period, invoicesThrough, ...buildOwnerMonthlyEmail({ period, sales, trends, collections, debt, baseUrl: publicBaseUrl(), invoicesThrough }) };
}

export type OwnerReportResult = { ok: boolean; skipped?: string; sent: number; text: string };

/** Primaoci: samo izričito podešeni (OWNER_REPORT_EMAILS_TO), bez podrazumevane adrese. */
export function ownerReportRecipients() {
  return [...new Set((process.env.OWNER_REPORT_EMAILS_TO ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(isAddress))];
}

export function ownerReportEnabled() {
  return process.env.OWNER_REPORT_EMAILS === "1";
}

/**
 * Šalje mesečni izveštaj. Uključuje se SAMO sa OWNER_REPORT_EMAILS=1 i podešenim
 * OWNER_REPORT_EMAILS_TO. Pre slanja pročita Google tabelu dugovanja. Nikad ne baca; trag ide
 * u Aktivnosti bez adresa i bez imena kupaca.
 */
export async function sendOwnerMonthlyReport(now = new Date()): Promise<OwnerReportResult> {
  if (!ownerReportEnabled()) return { ok: true, skipped: "isključeno", sent: 0, text: "Mesečni izveštaj nije uključen (OWNER_REPORT_EMAILS)." };
  const cfg = mailConfig();
  if (!cfg.configured) return { ok: false, sent: 0, text: "Slanje mejla nije podešeno na serveru." };
  const to = ownerReportRecipients();
  if (!to.length) return { ok: false, sent: 0, text: "Nema adrese primaoca (OWNER_REPORT_EMAILS_TO)." };
  if (receivablesSourceConfigured()) {
    await refreshFromGoogle(null).catch((error) => console.error("mesečni izveštaj — čitanje tabele:", error instanceof Error ? error.message : error));
  }
  const report = await ownerMonthlyReport(REPORT_VIEWER, belgradeDate(now));
  const actor = { kind: "system" as const, name: "Portal", role: "sistem" };
  try {
    await sendMail(
      { host: cfg.host, port: cfg.port, secure: cfg.port === 465, user: cfg.user, pass: cfg.pass },
      { from: cfg.user, fromName: cfg.fromName, replyTo: isAddress(cfg.replyTo) && cfg.replyTo !== cfg.user ? cfg.replyTo : undefined, to, subject: report.subject, html: report.html, text: report.text },
    );
    await recordAudit({ actor, action: AUDIT_ACTIONS.ownerReportEmailSent, entityType: "Mesečni izveštaj", entityLabel: report.period.label, after: { primalaca: to.length }, reason: null }).catch(() => undefined);
    return { ok: true, sent: to.length, text: "Poslato." };
  } catch (error) {
    const code = error instanceof SmtpError ? error.code : "nepoznato";
    await recordAudit({ actor, action: AUDIT_ACTIONS.ownerReportEmailFailed, entityType: "Mesečni izveštaj", entityLabel: report.period.label, after: { kod: code }, reason: null }).catch(() => undefined);
    return { ok: false, sent: 0, text: `Mejl nije poslat (${code}).` };
  }
}
