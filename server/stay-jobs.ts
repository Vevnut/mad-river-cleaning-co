import type { Express } from "express";
import { z } from "zod";
import { db } from "./db";

/**
 * Stays and their cleaning jobs, and the checklists cleaners work from.
 *
 * Every stay has one turnover job on its check-out day (jobs.stay_id). Moving the stay's
 * check-out moves the job; canceling or deleting the stay cancels it; un-canceling brings it
 * back. Once a cleaner has started the job, the stay no longer changes it.
 *
 * Each property can have its own checklist (property_checklist_items). A new job copies it,
 * or the job template's list when the property has none. Required items must be ticked before
 * a cleaner can mark the job complete (server/cleaner.ts).
 */
function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const turnoverTemplate = () => db.get("SELECT * FROM job_templates WHERE job_type='turnover' ORDER BY id LIMIT 1");
const templateItems = (t: any): string[] => { try { return (JSON.parse(t?.default_checklist || "[]") as any[]).map(x => String(typeof x === "string" ? x : x?.label ?? "").trim()).filter(Boolean); } catch { return []; } };

/**
 * Give a job its checklist: the property's own list, or else the job template's (the turnover
 * template if none is given). Leaves a job that already has items alone, unless `replace` —
 * and never replaces a list a cleaner has started ticking. Returns how many items it added.
 */
export async function applyChecklist(jobId: number, opts: { replace?: boolean } = {}) {
  const job = await db.get("SELECT id, property_id, job_template_id FROM jobs WHERE id=?", jobId);
  if (!job) return 0;
  const existing = await db.get("SELECT count(*) n, count(*) FILTER (WHERE is_completed=1) done FROM service_checklists WHERE job_id=?", jobId);
  if (Number(existing!.n) > 0 && (!opts.replace || Number(existing!.done) > 0)) return 0;
  let items: { label: string; required: boolean; section: string }[] = (await db.all("SELECT label, required, section FROM property_checklist_items WHERE property_id=? ORDER BY sort_order, id", job.property_id))
    .map(r => ({ label: r.label, required: !!Number(r.required), section: r.section ?? "" }));
  if (!items.length) {
    const t = job.job_template_id ? await db.get("SELECT * FROM job_templates WHERE id=?", job.job_template_id) : await turnoverTemplate();
    items = templateItems(t).map(label => ({ label, required: false, section: "" }));
  }
  if (opts.replace) await db.run("DELETE FROM service_checklists WHERE job_id=?", jobId);
  for (let i = 0; i < items.length; i++) { const it = items[i];
    await db.run("INSERT INTO service_checklists (job_id,label,is_completed,sort_order,required,section) VALUES (?,?,0,?,?,?)", jobId, it.label, i, it.required ? 1 : 0, it.section); }
  return items.length;
}

/** The job a stay created, if any. */
export const jobForStay = (stayId: number) => db.get("SELECT * FROM jobs WHERE stay_id=?", stayId);

// Cleaning starts at the stay's early/late checkout if set, else the property's check-out time when it's a plain "10:00"-style time.
const cleaningTime = (stay: any, p: any) => stay.check_out_time
  || (/^\d{1,2}:\d{2}$/.test(String(p?.check_out_time || "").trim()) ? String(p.check_out_time).trim() : "10:00");

async function createJobForStay(stay: any) {
  const p = await db.get("SELECT customer_id, check_out_time, standard_departure_rate FROM properties WHERE id=?", stay.property_id);
  if (!p) return null;
  const t = await turnoverTemplate();
  const time = cleaningTime(stay, p);
  const row = await db.get(`INSERT INTO jobs (property_id,customer_id,job_template_id,job_type,scheduled_date,scheduled_time,duration_minutes,status,price,rate_type,stay_id)
    VALUES (?,?,?,'turnover',?,?,?,'scheduled',?,'standard',?) ON CONFLICT (stay_id) WHERE stay_id IS NOT NULL DO NOTHING RETURNING id`,
    stay.property_id, p.customer_id, t?.id ?? null, stay.check_out_date, time, Number(t?.default_duration_minutes) || 180, Number(p.standard_departure_rate) || 0, stay.id);
  if (row) await applyChecklist(Number(row.id));
  return row ? Number(row.id) : null;
}

/**
 * Bring a stay's job in line with the stay. Call after creating or editing a stay; pass the
 * stay as it was before an edit so a job date changed by hand isn't overwritten needlessly.
 */
export async function syncStayJob(stayId: number, before?: { checkOutDate?: string; checkOutTime?: string | null; propertyId?: number }) {
  const stay = await db.get("SELECT * FROM stays WHERE id=?", stayId);
  if (!stay) return;
  const job = await jobForStay(stayId);
  if (stay.status === "canceled") {
    if (job?.status === "scheduled") await db.run("UPDATE jobs SET status='canceled' WHERE id=?", job.id);
    return;
  }
  if (!job) { await createJobForStay(stay); return; }
  // Started, finished or billed work stays as it is.
  if (job.status !== "scheduled" && job.status !== "canceled") return;
  const moved = !before || before.checkOutDate !== stay.check_out_date;
  const rehoused = before ? before.propertyId !== Number(stay.property_id) : Number(job.property_id) !== Number(stay.property_id);
  const sets: string[] = [], args: any[] = [];
  if (job.status === "canceled") sets.push("status='scheduled'");
  if (moved && job.scheduled_date !== stay.check_out_date) { sets.push("scheduled_date=?"); args.push(stay.check_out_date); }
  // Early/late checkout added, changed or cleared: the cleaning moves to match.
  if (before && (before.checkOutTime ?? null) !== (stay.check_out_time ?? null)) {
    const time = cleaningTime(stay, await db.get("SELECT check_out_time FROM properties WHERE id=?", stay.property_id));
    if (job.scheduled_time !== time) { sets.push("scheduled_time=?"); args.push(time); }
  }
  if (rehoused && Number(job.property_id) !== Number(stay.property_id)) {
    const p = await db.get("SELECT customer_id FROM properties WHERE id=?", stay.property_id);
    sets.push("property_id=?", "customer_id=?"); args.push(stay.property_id, p!.customer_id);
  }
  if (sets.length) await db.run(`UPDATE jobs SET ${sets.join(",")} WHERE id=?`, ...args, job.id);
  if (rehoused) await applyChecklist(Number(job.id), { replace: true });
}

/** After a stay is deleted: its job is canceled if nobody has started it. */
export async function cancelJobOfDeletedStay(job: any) {
  if (job?.status === "scheduled") await db.run("UPDATE jobs SET status='canceled' WHERE id=?", job.id);
}

/** One-time: jobs for stays checking out today or later that don't have one (run by migration 18). */
export async function backfillStayJobs() {
  const stays = await db.all("SELECT id FROM stays WHERE status<>'canceled' AND check_out_date>=? AND id NOT IN (SELECT stay_id FROM jobs WHERE stay_id IS NOT NULL) ORDER BY check_out_date, id", today());
  for (const s of stays) await syncStayJob(Number(s.id));
  return stays.length;
}

// ---------------- the office's per-property checklist editor ----------------
const listSchema = z.object({
  items: z.array(z.object({ label: z.string().trim().min(1, "Every item needs some words.").max(300), required: z.boolean().default(false),
    section: z.string().trim().max(80, "Keep room names under 80 characters.").default("") })).max(200, "Keep a checklist to 200 items or fewer."),
});
const listOf = async (propertyId: number) => (await db.all("SELECT id, label, required, section, sort_order FROM property_checklist_items WHERE property_id=? ORDER BY sort_order, id", propertyId))
  .map(r => ({ id: Number(r.id), label: r.label, required: !!Number(r.required), section: r.section ?? "" }));
async function property(id: number) {
  const p = Number.isSafeInteger(id) ? await db.get("SELECT id FROM properties WHERE id=?", id) : undefined;
  if (!p) fail(404, "Property not found");
  return Number(p.id);
}

export function registerChecklists(app: Express) {
  app.get("/api/properties/:id/checklist", async (req, res) => {
    res.json(await listOf(await property(Number(req.params.id))));
  });

  // Saves the whole list in its new order.
  app.put("/api/properties/:id/checklist", async (req, res) => {
    const id = await property(Number(req.params.id));
    const parsed = listSchema.safeParse(req.body);
    if (!parsed.success) fail(400, parsed.error.issues[0]?.message || "Check the checklist.");
    await db.tx(async () => {
      await db.run("DELETE FROM property_checklist_items WHERE property_id=?", id);
      for (let i = 0; i < parsed.data.items.length; i++) { const it = parsed.data.items[i];
        await db.run("INSERT INTO property_checklist_items (property_id,label,required,section,sort_order) VALUES (?,?,?,?,?)", id, it.label, it.required ? 1 : 0, it.section, i); }
    });
    res.json(await listOf(id));
  });

  // Copy the saved list onto this property's upcoming jobs that no one has started.
  app.post("/api/properties/:id/checklist/apply", async (req, res) => {
    const id = await property(Number(req.params.id));
    const jobs = await db.all(`SELECT j.id FROM jobs j WHERE j.property_id=? AND j.status='scheduled' AND j.scheduled_date>=?
      AND NOT EXISTS (SELECT 1 FROM service_checklists k WHERE k.job_id=j.id AND k.is_completed=1)`, id, today());
    let updated = 0;
    await db.tx(async () => { for (const j of jobs) if (await applyChecklist(Number(j.id), { replace: true })) updated++; });
    res.json({ updated });
  });

  // Which stays have jobs, for the Stays page.
  app.get("/api/stay-jobs", async (_req, res) => {
    const rows = await db.all(`SELECT j.id, j.stay_id, j.status, j.scheduled_date, j.scheduled_time, s.name staff_name, b.name sub_name, s.color_tag staff_color, b.color_tag sub_color
      FROM jobs j LEFT JOIN staff s ON s.id=j.assigned_staff_id LEFT JOIN job_subcontractors a ON a.job_id=j.id LEFT JOIN subcontractors b ON b.id=a.subcontractor_id
      WHERE j.stay_id IS NOT NULL`);
    res.json(rows.map(r => ({ jobId: Number(r.id), stayId: Number(r.stay_id), status: r.status, scheduledDate: r.scheduled_date, scheduledTime: r.scheduled_time,
      cleaner: [r.staff_name, r.sub_name && `${r.sub_name} (sub)`].filter(Boolean).join(" + ") || null,
      color: [r.staff_name && r.staff_color, r.sub_name && r.sub_color].find(c => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c)) ?? null })));
  });
}
