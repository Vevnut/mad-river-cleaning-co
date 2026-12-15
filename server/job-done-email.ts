import { db } from "./db";
import { billingProviders, integrationStatus } from "./billing";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const time = (iso: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(new Date(iso));

/**
 * Emails the office when a cleaner marks a job complete, if "Job completed" is on in Settings,
 * email is set up, and there's a business email to send to. Never throws: a failed email
 * mustn't stop the cleaner finishing. Returns whether it sent.
 */
export async function emailJobCompleted(jobId: number, cleanerName: string): Promise<boolean> {
  try {
    const s = await db.get("SELECT business_email, notify_job_completed FROM app_settings ORDER BY id LIMIT 1");
    if (!s?.business_email || !Number(s.notify_job_completed) || !integrationStatus().email) return false;
    const j = await db.get(`SELECT j.id, j.scheduled_date, j.started_at, j.completed_at, p.name property_name,
        (SELECT count(*) FROM service_checklists k WHERE k.job_id=j.id AND k.inspection_only=0) total,
        (SELECT count(*) FROM service_checklists k WHERE k.job_id=j.id AND k.inspection_only=0 AND k.is_completed=1) done
      FROM jobs j JOIN properties p ON p.id=j.property_id WHERE j.id=?`, jobId);
    if (!j?.completed_at) return false;
    const mins = j.started_at ? Math.max(0, Math.round((Date.parse(j.completed_at) - Date.parse(j.started_at)) / 60000)) : null;
    const took = mins == null ? "" : ` (${mins >= 60 ? `${Math.floor(mins / 60)} hr ` : ""}${mins % 60} min)`;
    const link = `${process.env.PUBLIC_APP_URL!.replace(/\/$/, "")}/#/jobs/${j.id}`;
    const body = JSON.stringify({
      from: process.env.INVOICE_FROM_EMAIL, to: s.business_email,
      subject: `Job done: ${j.property_name}`,
      html: `<p>${esc(cleanerName)} finished ${esc(j.property_name)} at ${esc(time(j.completed_at))}${esc(took)}.</p>`
        + `<p>Checklist: ${Number(j.done)} of ${Number(j.total)} ticked.</p><p><a href="${esc(link)}">Open the job</a></p>`,
    });
    const r = await billingProviders.sendEmail(body, `job-completed-${j.id}-${j.completed_at}`);
    if (!r.ok) console.error(`Job completed email for job ${j.id} failed: HTTP ${r.status}`);
    return r.ok;
  } catch (e) {
    console.error(`Job completed email for job ${jobId} failed:`, (e as Error).message);
    return false;
  }
}
