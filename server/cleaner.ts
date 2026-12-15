import type { Express, Response } from "express";
import { z } from "zod";
import { db } from "./db";
import { credentials, createAccount, setPassword, endSessions } from "./auth";
import { subcontractorPay } from "./subcontractors";
import { photoUpload, listJobPhotos, addJobPhoto, findJobPhoto, sendJobPhoto, deleteJobPhoto, listPhotoRequests, openPhotoRequests } from "./job-photos";
import { parseHouseCodes } from "@shared/house-codes";
import { mirrorUpkeep, tasksFor } from "./upkeep";
import { supplyRow, SUPPLY_SELECT, setSupplyLevel, levelSchema } from "./supplies";
import { registerCleanerTimeOff } from "./time-off";
import { emailJobCompleted } from "./job-done-email";

/**
 * Cleaner logins. A cleaner account is linked to one staff member or one
 * subcontractor and sees only the jobs they're on: where to go, how to get in,
 * what to do, and (subcontractors) what they're paid. No prices, invoices,
 * customer contact details, internal notes or other cleaners' jobs. The sign-in
 * gate (server/auth.ts) keeps cleaner accounts on /api/cleaner/* only, so every
 * other route stays owner-only. Owners manage the logins under /api/team/cleaners.
 */
function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** How far back and ahead My jobs looks. */
export const PAST_DAYS = 14, AHEAD_DAYS = 60;
/** Jobs a cleaner can still update. Invoiced jobs are locked; canceled jobs aren't shown at all. */
const OPEN = ["scheduled", "in_progress", "completed"];

export type Me = { email: string; staffId: number | null; subcontractorId: number | null; name: string };

/** The signed-in cleaner. Their staff or subcontractor record must still be active. */
export async function me(res: Response): Promise<Me> {
  const u = res.locals.user;
  if (u.role !== "cleaner") fail(403, "My jobs is for cleaner logins.");
  const person = u.staff_id
    ? await db.get("SELECT name, active FROM staff WHERE id=?", u.staff_id)
    : await db.get("SELECT name, active FROM subcontractors WHERE id=?", u.subcontractor_id);
  if (!person?.active) fail(403, "Your cleaner login is turned off. Contact the office.");
  return { email: u.email, staffId: u.staff_id ?? null, subcontractorId: u.subcontractor_id ?? null, name: person.name };
}

// A job is "theirs" when they're its assigned staff member or its subcontractor.
const JOBS = `SELECT j.*, p.name property_name, p.address_line1, p.address_line2, p.city, p.state, p.zip,
    a.subcontractor_id sub_id, a.pay sub_pay,
    (SELECT count(*) FROM service_checklists k WHERE k.job_id=j.id AND k.inspection_only=0) checklist_total,
    (SELECT count(*) FROM service_checklists k WHERE k.job_id=j.id AND k.inspection_only=0 AND k.is_completed=1) checklist_done,
    (SELECT count(*) FROM job_issues i WHERE i.job_id=j.id AND i.from_office=1 AND i.seen_at IS NULL) unread_messages
  FROM jobs j JOIN properties p ON p.id=j.property_id JOIN customers c ON c.id=j.customer_id
  LEFT JOIN job_subcontractors a ON a.job_id=j.id
  WHERE j.status<>'canceled' AND ((@staff::bigint IS NOT NULL AND j.assigned_staff_id=@staff) OR (@sub::bigint IS NOT NULL AND a.subcontractor_id=@sub))`;
const who = (m: Me) => ({ staff: m.staffId, sub: m.subcontractorId });

function summary(r: any, m: Me) {
  return {
    id: r.id, scheduledDate: r.scheduled_date, scheduledTime: r.scheduled_time,
    jobType: r.job_type, status: r.status, startedAt: r.started_at ?? null, completedAt: r.completed_at,
    // Replies from the office the cleaner hasn't opened yet.
    unreadMessages: Number(r.unread_messages ?? 0),
    property: { name: r.property_name, addressLine1: r.address_line1, addressLine2: r.address_line2, city: r.city, state: r.state, zip: r.zip },
    // Pay is the subcontractor's own; staff pay isn't tracked in the app.
    pay: m.subcontractorId && r.sub_id === m.subcontractorId ? r.sub_pay : null,
    checklist: { done: r.checklist_done, total: r.checklist_total },
  };
}

// Detail, photos and changes use the same window as the list (14 days back, 60 ahead).
async function myJob(m: Me, id: number) {
  const day = today();
  const r = await db.get(`${JOBS} AND j.id=@id AND j.scheduled_date>=@from AND j.scheduled_date<=@to`, { ...who(m), id, from: addDays(day, -PAST_DAYS), to: addDays(day, AHEAD_DAYS) });
  if (!r) fail(404, "Job not found");
  return r;
}
async function openJob(m: Me, id: number) {
  const r = await myJob(m, id);
  if (!OPEN.includes(r.status)) fail(409, "This job has been invoiced, so it can't be changed. Contact the office.");
  return r;
}

async function detail(r: any, m: Me) {
  const p = (await db.get("SELECT * FROM properties WHERE id=?", r.property_id))!;
  // No guest details and no normal check-in times (a clean isn't fitted around the next arrival).
  // Only times the office marked as special: this stay's late/early check-out and an early check-in that day.
  const own = r.stay_id ? await db.get("SELECT check_out_time FROM stays WHERE id=? AND status<>'canceled'", r.stay_id) : null;
  const early = await db.get(`SELECT min(check_in_time) t FROM stays WHERE property_id=? AND check_in_date=? AND status<>'canceled' AND check_in_time IS NOT NULL`,
    r.property_id, r.scheduled_date);
  const grade = await db.get("SELECT count(*) FILTER (WHERE inspection_passed IS NOT NULL) inspected, count(*) FILTER (WHERE inspection_passed=1) passed FROM service_checklists WHERE job_id=?", r.id);
  return {
    ...summary(r, m),
    // Customer-facing job notes are left out on purpose: the office writes to cleaners in cleanerNotes.
    cleanerNotes: r.cleaner_notes ?? null, damageNotes: r.damage_notes, supplyNotes: r.supply_notes ?? null,
    timeline: { checkOut: own?.check_out_time ?? null, earlyCheckIn: early?.t ?? null },
    // The office's inspection result: share of inspected items that passed. No inspector notes.
    inspection: Number(grade!.inspected) ? { passed: Number(grade!.passed), inspected: Number(grade!.inspected),
      percent: Math.round((100 * Number(grade!.passed)) / Number(grade!.inspected)) } : null,
    canEdit: OPEN.includes(r.status),
    property: {
      ...summary(r, m).property,
      unitType: p.unit_type, bedrooms: p.bedrooms, fullBathrooms: p.full_bathrooms, halfBathrooms: p.half_bathrooms, bathrooms: p.bathrooms,
      maxOccupancy: p.max_occupancy, houseCodes: parseHouseCodes(p.house_codes), listingUrl: /^https:\/\/\S+$/.test(p.listing_url ?? "") ? p.listing_url : null,
      beds: { king: p.bed_king, queen: p.bed_queen, full: p.bed_full, twin: p.bed_twin, bunk: p.bed_bunk, sofa: p.bed_sofa },
      entryInstructions: p.entry_instructions, accessNotes: p.access_notes, supplyNotes: p.supply_notes,
      wifiNetwork: p.wifi_network ?? null, wifiPassword: p.wifi_password ?? null, parkingNotes: p.parking_notes ?? null, houseNotes: p.house_notes ?? null,
    },
    checklistItems: (await db.all("SELECT id, label, is_completed, required, section FROM service_checklists WHERE job_id=? AND inspection_only=0 ORDER BY sort_order, id", r.id))
      .map(k => ({ id: k.id, label: k.label, isCompleted: !!k.is_completed, required: !!Number(k.required), section: k.section ?? "" })),
    startedAt: r.started_at ?? null,
    // Photos the office asked for on this job; each needs one before the cleaner can finish.
    photoRequests: (await listPhotoRequests(r.id)).map(({ id, note, photos }) => ({ id, note, photos })),
    // At least one is needed before the cleaner can finish.
    finalPhotos: Number((await db.get("SELECT count(*) n FROM job_photos WHERE job_id=? AND section='final_walkthrough'", r.id))!.n),
    upkeep: await upkeepFor(r, m),
    // Only the supplies kept at this house; the office's own stock stays in the office.
    supplies: (await db.all(`${SUPPLY_SELECT} WHERE s.property_id=? ORDER BY lower(s.name), s.id`, r.property_id))
      .map(s => { const { updatedBy, updatedAt, ...rest } = supplyRow(s); return rest; }),
    issues: (await db.all("SELECT * FROM job_issues WHERE job_id=? ORDER BY created_at, id", r.id))
      .map(i => ({ id: Number(i.id), body: i.body, createdAt: i.created_at, mine: i.created_by === m.email, resolved: !Number(i.from_office) && !!i.resolved_at,
        fromOffice: !!Number(i.from_office), author: Number(i.from_office) ? (i.created_by_name || "Office") : i.created_by_name || "" })),
  };
}

/** Deep-cleaning and hot tub status at the job's property, and what was ticked on this job. */
async function upkeepFor(r: any, m: Me) {
  const p = (await db.get("SELECT has_hot_tub FROM properties WHERE id=?", r.property_id))!;
  const last = await db.all("SELECT task, max(done_on) last FROM upkeep_log WHERE property_id=? GROUP BY task", r.property_id);
  const onJob = await db.all("SELECT task, created_by FROM upkeep_log WHERE job_id=?", r.id);
  return {
    hasHotTub: !!Number(p.has_hot_tub),
    // The tasks that apply at this house (the office's list, with this house's adjustments).
    tasks: await tasksFor(Number(r.property_id)),
    lastDone: Object.fromEntries(last.map(x => [x.task, x.last])),
    // Ticked on this job. A cleaner can untick only what they ticked.
    thisJob: Object.fromEntries(onJob.map(x => [x.task, { mine: x.created_by === m.email }])),
  };
}
/** The day work on a job counts as done: the job's date, or today if the job is still ahead. */
const doneDay = (r: any) => (r.scheduled_date < today() ? r.scheduled_date : today());

// Photos as a cleaner sees them: whether they added it, not who in the office did.
// Inspection photos are the office's; cleaners see their grade, not those photos.
const photos = async (jobId: number, m: Me) => (await listJobPhotos(jobId)).filter((p: any) => p.section !== "inspection")
  .map(({ createdBy, ...p }: any) => ({ ...p, mine: createdBy === m.email }));
async function myPhoto(m: Me, id: number) {
  const photo = await findJobPhoto(id);
  if (!photo || photo.section === "inspection") fail(404, "Photo not found");
  await myJob(m, photo.job_id);
  return photo;
}

const upkeepSchema = z.object({ task: z.string().min(1).max(40), done: z.boolean() });
const issueSchema = z.object({ body: z.string().trim().min(1, "Write what's wrong.").max(2000) });
const notesSchema = z.object({ damageNotes: z.string().max(4000).nullable().transform(v => v?.trim() || null) });
const supplyNotesSchema = z.object({ supplyNotes: z.string().max(2000).nullable().transform(v => v?.trim() || null) });
const checkSchema = z.object({ isCompleted: z.boolean() });
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) fail(400, r.error.issues[0]?.message || "Check the details and try again.");
  return r.data;
};

const accountSchema = credentials.extend({
  staffId: z.number().int().positive().nullable().optional(),
  subcontractorId: z.number().int().positive().nullable().optional(),
}).refine(d => !!d.staffId !== !!d.subcontractorId, "Choose one staff member or one subcontractor.");
const accountUpdate = z.object({
  active: z.boolean().optional(),
  password: credentials.shape.password.optional(),
});
const account = (r: any) => ({
  id: r.id, email: r.email, active: !!r.active, staffId: r.staff_id, subcontractorId: r.subcontractor_id,
  name: r.person_name, kind: r.staff_id ? "staff" : "subcontractor", personActive: !!r.person_active,
});
const ACCOUNTS = `SELECT u.*, coalesce(s.name, b.name) person_name, coalesce(s.active, b.active) person_active
  FROM auth_users u LEFT JOIN staff s ON s.id=u.staff_id LEFT JOIN subcontractors b ON b.id=u.subcontractor_id
  WHERE u.role='cleaner'`;

export function registerCleaner(app: Express) {
  // ---- What a cleaner sees ----
  app.get("/api/cleaner/me", async (_req, res) => {
    const m = await me(res);
    const pay = m.subcontractorId ? await subcontractorPay(m.subcontractorId) : null;
    const s = await db.get("SELECT business_name, business_phone, business_email FROM app_settings ORDER BY id LIMIT 1");
    const office = { name: s?.business_name || "the office", phone: s?.business_phone || "", email: s?.business_email || "" };
    res.json({ name: m.name, email: m.email, kind: m.staffId ? "staff" : "subcontractor", pay, office });
  });

  app.get("/api/cleaner/jobs", async (_req, res) => {
    const m = await me(res), day = today();
    const list = await db.all(`${JOBS} AND j.scheduled_date>=@from AND j.scheduled_date<=@to ORDER BY j.scheduled_date, j.scheduled_time, j.id`, { ...who(m), from: addDays(day, -PAST_DAYS), to: addDays(day, AHEAD_DAYS) });
    res.json({ today: day, jobs: list.map(r => summary(r, m)) });
  });

  app.get("/api/cleaner/jobs/:id", async (req, res) => {
    const m = await me(res), r = await myJob(m, Number(req.params.id));
    // Opening the job is reading the office's replies on it.
    await db.run("UPDATE job_issues SET seen_at=? WHERE job_id=? AND from_office=1 AND seen_at IS NULL", new Date().toISOString(), r.id);
    res.json(await detail(r, m));
  });

  app.patch("/api/cleaner/jobs/:id", async (req, res) => {
    const m = await me(res), r = await openJob(m, Number(req.params.id));
    const { damageNotes } = parse(notesSchema, req.body);
    await db.run("UPDATE jobs SET damage_notes=? WHERE id=?", damageNotes, r.id);
    res.json(await detail(await myJob(m, r.id), m));
  });

  app.patch("/api/cleaner/jobs/:id/checklist/:itemId", async (req, res) => {
    const m = await me(res), r = await openJob(m, Number(req.params.id));
    const { isCompleted } = parse(checkSchema, req.body);
    const now = new Date().toISOString();
    const info = await db.run("UPDATE service_checklists SET is_completed=?, completed_at=?, completed_by=? WHERE id=? AND job_id=? AND inspection_only=0",
      isCompleted ? 1 : 0, isCompleted ? now : null, isCompleted ? m.email : null, Number(req.params.itemId), r.id);
    if (!info.changes) fail(404, "Checklist item not found");
    // The first tick starts the clock if they didn't press Start.
    if (isCompleted) await db.run("UPDATE jobs SET started_at=coalesce(started_at, ?), status=CASE WHEN status='scheduled' THEN 'in_progress' ELSE status END WHERE id=?", now, r.id);
    res.json(await detail(await myJob(m, r.id), m));
  });

  // "I'm here": marks the job in progress and stamps the start time once.
  app.post("/api/cleaner/jobs/:id/start", async (req, res) => {
    const m = await me(res), r = await openJob(m, Number(req.params.id));
    if (r.status === "completed") fail(409, "This job is already marked complete.");
    await db.run("UPDATE jobs SET status='in_progress', started_at=coalesce(started_at, ?) WHERE id=?", new Date().toISOString(), r.id);
    res.json(await detail(await myJob(m, r.id), m));
  });

  // Deep-cleaning tasks and the hot tub drain, ticked from the job.
  app.post("/api/cleaner/jobs/:id/upkeep", async (req, res) => {
    const m = await me(res), r = await openJob(m, Number(req.params.id));
    const { task, done } = parse(upkeepSchema, req.body);
    if (done) {
      if (!(await tasksFor(Number(r.property_id))).some(t => t.key === task))
        fail(400, task === "hot_tub_drain" ? "This property isn't set up with a hot tub. Contact the office." : "That task isn't on this property's list. Contact the office.");
      await db.tx(async () => {
        if (!(await db.get("SELECT 1 FROM upkeep_log WHERE job_id=? AND task=?", r.id, task)))
          await mirrorUpkeep(await db.insertId("INSERT INTO upkeep_log (property_id,job_id,task,done_on,note,created_at,created_by) VALUES (?,?,?,?,?,?,?)",
            r.property_id, r.id, task, doneDay(r), "", new Date().toISOString(), m.email));
      });
    } else {
      const own = await db.run("DELETE FROM upkeep_log WHERE job_id=? AND task=? AND created_by=?", r.id, task, m.email);
      if (!own.changes && (await db.get("SELECT 1 FROM upkeep_log WHERE job_id=? AND task=?", r.id, task)))
        fail(403, "The office logged this one, so only the office can undo it.");
    }
    res.json(await detail(await myJob(m, r.id), m));
  });

  // Supplies at the house: mark each item Stocked, Low or Very low.
  app.post("/api/cleaner/jobs/:id/supplies/:supplyId/level", async (req, res) => {
    const m = await me(res), r = await myJob(m, Number(req.params.id));
    const { level } = parse(levelSchema, req.body);
    if (!(await setSupplyLevel(Number(req.params.supplyId), level, m.email, Number(r.property_id)))) fail(404, "That item isn't on this property's supplies list.");
    res.json(await detail(await myJob(m, r.id), m));
  });

  // Notes about supplies at the house for the office ("out of dish soap"). Allowed after invoicing
  // too, like messages: it's about the house, not the bill.
  app.post("/api/cleaner/jobs/:id/supply-notes", async (req, res) => {
    const m = await me(res), r = await myJob(m, Number(req.params.id));
    const { supplyNotes } = parse(supplyNotesSchema, req.body);
    await db.run("UPDATE jobs SET supply_notes=? WHERE id=?", supplyNotes, r.id);
    res.json(await detail(await myJob(m, r.id), m));
  });

  // Problems at the house, for the office. Allowed after invoicing too: a problem can turn up late.
  app.post("/api/cleaner/jobs/:id/issues", async (req, res) => {
    const m = await me(res), r = await myJob(m, Number(req.params.id));
    const { body } = parse(issueSchema, req.body);
    const open = Number((await db.get("SELECT count(*) n FROM job_issues WHERE job_id=? AND resolved_at IS NULL", r.id))!.n);
    if (open >= 20) fail(400, "This job already has a lot of open messages. Call the office instead.");
    await db.run("INSERT INTO job_issues (job_id,body,created_at,created_by,created_by_name) VALUES (?,?,?,?,?)", r.id, body, new Date().toISOString(), m.email, m.name);
    res.status(201).json(await detail(await myJob(m, r.id), m));
  });

  // Finished jobs older than My jobs shows, up to a year back, and (subcontractors) payments received.
  app.get("/api/cleaner/history", async (_req, res) => {
    const m = await me(res), day = today();
    const list = await db.all(`${JOBS} AND j.status IN ('completed','invoiced') AND j.scheduled_date>=@from AND j.scheduled_date<@to ORDER BY j.scheduled_date DESC, j.id DESC LIMIT 300`,
      { ...who(m), from: addDays(day, -365), to: addDays(day, -PAST_DAYS) });
    const payments = m.subcontractorId
      ? (await db.all("SELECT paid_date, amount, method FROM subcontractor_payments WHERE subcontractor_id=? ORDER BY paid_date DESC, id DESC LIMIT 100", m.subcontractorId))
        .map(p => ({ paidDate: p.paid_date, amount: Number(p.amount), method: p.method }))
      : [];
    res.json({ jobs: list.map(r => summary(r, m)), payments });
  });

  app.post("/api/cleaner/jobs/:id/complete", async (req, res) => {
    const m = await me(res), r = await openJob(m, Number(req.params.id));
    // Required checklist items come first. (The office can still complete a job from its side.)
    const missing = (await db.all("SELECT label FROM service_checklists WHERE job_id=? AND inspection_only=0 AND required=1 AND is_completed=0 ORDER BY sort_order, id", r.id)).map(k => k.label);
    if (r.status !== "completed" && missing.length)
      fail(409, `Tick the required items first: ${missing.slice(0, 5).join("; ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}.`);
    // And a photo of the finished clean.
    if (r.status !== "completed" && !Number((await db.get("SELECT count(*) n FROM job_photos WHERE job_id=? AND section='final_walkthrough'", r.id))!.n))
      fail(409, "Add at least one Final Walkthrough photo of the finished clean first.");
    // And every photo the office asked for.
    const asked = r.status !== "completed" ? await openPhotoRequests(r.id) : [];
    if (asked.length)
      fail(409, `Add the photo${asked.length === 1 ? "" : "s"} the office asked for: ${asked.slice(0, 5).map(a => a.note).join("; ")}${asked.length > 5 ? ` and ${asked.length - 5} more` : ""}.`);
    // Completing never invoices: billing stays with the office.
    // Only the request that actually completes it emails the office (no double email on a double tap).
    const now = new Date().toISOString();
    const changed = r.status !== "completed" && (await db.run("UPDATE jobs SET status='completed', completed_at=? WHERE id=? AND status<>'completed'", now, r.id)).changes > 0;
    if (changed) await emailJobCompleted(r.id, m.name);
    res.json(await detail(await myJob(m, r.id), m));
  });

  app.get("/api/cleaner/jobs/:id/photos", async (req, res) => {
    const m = await me(res), r = await myJob(m, Number(req.params.id));
    res.json(await photos(r.id, m));
  });

  app.post("/api/cleaner/jobs/:id/photos", photoUpload, async (req, res) => {
    const m = await me(res), r = await openJob(m, Number(req.params.id));
    if (req.query.section === "inspection") fail(403, "Inspection photos are added by the office.");
    const { createdBy, ...photo } = await addJobPhoto(r.id, String(req.query.section || ""), req.body, req.query.name, m.email, req.query.request);
    res.status(201).json({ ...photo, mine: true });
  });

  app.get("/api/cleaner/jobs/:id/photo-requests", async (req, res) => {
    const m = await me(res), r = await myJob(m, Number(req.params.id));
    res.json((await listPhotoRequests(r.id)).map(({ id, jobId, note, photos }) => ({ id, jobId, note, photos })));
  });

  app.get("/api/cleaner/job-photos/:id/file", async (req, res) => sendJobPhoto(res, await myPhoto(await me(res), Number(req.params.id))));

  app.delete("/api/cleaner/job-photos/:id", async (req, res) => {
    const m = await me(res), photo = await myPhoto(m, Number(req.params.id));
    await openJob(m, photo.job_id);
    if (photo.created_by !== m.email) fail(403, "You can only delete photos you added.");
    await deleteJobPhoto(photo);
    res.status(204).send();
  });

  registerCleanerTimeOff(app);

  // ---- Owners: managing cleaner logins ----
  app.get("/api/team/cleaners", async (_req, res) => {
    res.json((await db.all(`${ACCOUNTS} ORDER BY person_name`)).map(account));
  });

  app.post("/api/team/cleaners", async (req, res) => {
    const d = parse(accountSchema, req.body);
    if (d.staffId && !(await db.get("SELECT 1 FROM staff WHERE id=?", d.staffId))) fail(400, "Choose an existing staff member.");
    if (d.subcontractorId && !(await db.get("SELECT 1 FROM subcontractors WHERE id=?", d.subcontractorId))) fail(400, "Choose an existing subcontractor.");
    const id = await createAccount(d.email, d.password, { staffId: d.staffId, subcontractorId: d.subcontractorId });
    res.status(201).json(account(await db.get(`${ACCOUNTS} AND u.id=?`, id)));
  });

  app.patch("/api/team/cleaners/:id", async (req, res) => {
    const id = String(req.params.id);
    if (!(await db.get("SELECT 1 FROM auth_users WHERE id=? AND role='cleaner'", id))) fail(404, "Cleaner login not found");
    const d = parse(accountUpdate, req.body);
    if (d.password) await setPassword(id, d.password);
    if (d.active !== undefined) {
      await db.run("UPDATE auth_users SET active=? WHERE id=?", d.active ? 1 : 0, id);
      if (!d.active) await endSessions(id);
    }
    res.json(account(await db.get(`${ACCOUNTS} AND u.id=?`, id)));
  });
}
