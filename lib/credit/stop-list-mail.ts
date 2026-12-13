import "server-only";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import { isAddress, sendMail, SmtpError } from "@/lib/mail/smtp.mjs";
import { mailConfig, OFFICE_EMAIL, publicBaseUrl } from "@/lib/ordering/order-email";
import { receivablesSourceConfigured, refreshFromGoogle } from "@/lib/sales-tools/receivables-service";
import { loadStopList } from "./credit-service";
import { buildStopListEmail } from "./stopList.mjs";

export type StopListResult = { ok: boolean; skipped?: string; sent: number; stop: number; watch: number; text: string };

/**
 * Jutarnji mejl kancelariji. Uključuje se SAMO sa CREDIT_STOP_EMAILS=1 (podrazumevano isključeno);
 * primaoci CREDIT_STOP_EMAILS_TO (zarezom) ili kancelarija. Pre slanja pročita Google tabelu da
 * lista bude jutarnja. Nikad ne baca; ishod ide u Aktivnosti bez adresa i bez imena kupaca.
 */
export async function sendStopListEmail(now = new Date()): Promise<StopListResult> {
  if (process.env.CREDIT_STOP_EMAILS !== "1") return { ok: true, skipped: "isključeno", sent: 0, stop: 0, watch: 0, text: "Jutarnji mejl nije uključen (CREDIT_STOP_EMAILS)." };
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Belgrade", weekday: "short" }).format(now);
  if (day === "Sat" || day === "Sun") return { ok: true, skipped: "vikend", sent: 0, stop: 0, watch: 0, text: "Vikend — mejl se ne šalje." };
  const cfg = mailConfig();
  if (!cfg.configured) return { ok: false, sent: 0, stop: 0, watch: 0, text: "Slanje mejla nije podešeno na serveru." };
  const to = [...new Set((process.env.CREDIT_STOP_EMAILS_TO || OFFICE_EMAIL).split(",").map((a) => a.trim().toLowerCase()).filter(isAddress))];
  if (!to.length) return { ok: false, sent: 0, stop: 0, watch: 0, text: "Nema ispravne adrese primaoca." };
  if (receivablesSourceConfigured()) {
    await refreshFromGoogle(null).catch((error) => console.error("stop lista — čitanje tabele:", error instanceof Error ? error.message : error));
  }
  const list = await loadStopList(null);
  const mail = buildStopListEmail({ list, today: list.today, baseUrl: publicBaseUrl(), checkedAt: list.checkedAt });
  const actor = { kind: "system" as const, name: "Portal", role: "sistem" };
  try {
    await sendMail(
      { host: cfg.host, port: cfg.port, secure: cfg.port === 465, user: cfg.user, pass: cfg.pass },
      { from: cfg.user, fromName: cfg.fromName, replyTo: isAddress(cfg.replyTo) && cfg.replyTo !== cfg.user ? cfg.replyTo : undefined, to, subject: mail.subject, html: mail.html, text: mail.text },
    );
    await recordAudit({ actor, action: AUDIT_ACTIONS.stopListEmailSent, entityType: "Stop lista", entityLabel: list.today, after: { primalaca: to.length, stop: list.stop.length, paznja: list.watch.length }, reason: null }).catch(() => undefined);
    return { ok: true, sent: to.length, stop: list.stop.length, watch: list.watch.length, text: "Poslato." };
  } catch (error) {
    const code = error instanceof SmtpError ? error.code : "nepoznato";
    await recordAudit({ actor, action: AUDIT_ACTIONS.stopListEmailFailed, entityType: "Stop lista", entityLabel: list.today, after: { kod: code }, reason: null }).catch(() => undefined);
    return { ok: false, sent: 0, stop: list.stop.length, watch: list.watch.length, text: `Mejl nije poslat (${code}).` };
  }
}
