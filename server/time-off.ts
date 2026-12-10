import type { Express } from "express";
import { z } from "zod";
import { db } from "./db";
import { me, today, addDays, type Me } from "./cleaner";

/**
 * Days a cleaner can't work. Cleaners add and remove their own from the cleaner app
 * (/api/cleaner/time-off); the office sees everyone's (/api/time-off, owner-only) and the
 * job form marks who's off on a job's day. Dates are YYYY-MM-DD business dates, both ends included.
 */
function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
const realDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
const day = z.string().refine(realDay, "Pick a real date.");
const addSchema = z.object({ startDate: day, endDate: day, note: z.string().trim().max(300).optional().default("") })
  .refine(d => d.endDate >= d.startDate, "The last day can't be before the first day.");
/** Longest single stretch, so a typo in the year can't block a cleaner out for a decade. */
export const MAX_DAYS = 120;

const row = (r: any) => ({
  id: Number(r.id), startDate: r.start_date, endDate: r.end_date, note: r.note,
  staffId: r.staff_id == null ? null : Number(r.staff_id), subcontractorId: r.subcontractor_id == null ? null : Number(r.subcontractor_id),
  ...(r.person_name !== undefined && { name: r.person_name }),
});
const mine = (m: Me) => m.staffId ? ["staff_id=?", m.staffId] as const : ["subcontractor_id=?", m.subcontractorId] as const;

/** Their own assigned jobs (not canceled) on those days, so the app can say "call the office about these". */
async function jobsDuring(m: Me, from: string, to: string) {
  return (await db.all(`SELECT j.id, j.scheduled_date, p.name FROM jobs j JOIN properties p ON p.id=j.property_id LEFT JOIN job_subcontractors a ON a.job_id=j.id
    WHERE j.status IN ('scheduled','in_progress') AND j.scheduled_date BETWEEN ? AND ?
      AND ((?::bigint IS NOT NULL AND j.assigned_staff_id=?) OR (?::bigint IS NOT NULL AND a.subcontractor_id=?))
    ORDER BY j.scheduled_date, j.id`, from, to, m.staffId, m.staffId, m.subcontractorId, m.subcontractorId))
    .map(j => ({ id: Number(j.id), scheduledDate: j.scheduled_date, propertyName: j.name }));
}

/** Cleaner side, registered from registerCleaner (cleaner logins may only reach /api/cleaner/*). */
export function registerCleanerTimeOff(app: Express) {
  app.get("/api/cleaner/time-off", async (_req, res) => {
    const m = await me(res), [col, id] = mine(m);
    const list = await db.all(`SELECT * FROM time_off WHERE ${col} AND end_date>=? ORDER BY start_date, id`, id, today());
    res.json(await Promise.all(list.map(async r => ({ ...row(r), jobs: await jobsDuring(m, r.start_date, r.end_date) }))));
  });

  app.post("/api/cleaner/time-off", async (req, res) => {
    const m = await me(res);
    const parsed = addSchema.safeParse(req.body ?? {});
    if (!parsed.success) fail(400, parsed.error.issues[0]?.message || "Check the dates.");
    const d = parsed.data;
    if (d.startDate < today()) fail(400, "Time off has to start today or later.");
    if (d.endDate > addDays(d.startDate, MAX_DAYS - 1)) fail(400, `That's more than ${MAX_DAYS} days. Add it in smaller pieces or talk to the office.`);
    const [col, id] = mine(m);
    if (Number((await db.get(`SELECT count(*) n FROM time_off WHERE ${col} AND end_date>=?`, id, today()))!.n) >= 30)
      fail(400, "You already have a lot of time off listed. Remove some or talk to the office.");
    const newId = await db.insertId("INSERT INTO time_off (staff_id,subcontractor_id,start_date,end_date,note,created_at,created_by) VALUES (?,?,?,?,?,?,?)",
      // A login linked to both a staff and a subcontractor record files under staff, matching mine(); the table allows only one.
      m.staffId, m.staffId ? null : m.subcontractorId, d.startDate, d.endDate, d.note, new Date().toISOString(), m.email);
    res.status(201).json({ ...row(await db.get("SELECT * FROM time_off WHERE id=?", newId)), jobs: await jobsDuring(m, d.startDate, d.endDate) });
  });

  app.delete("/api/cleaner/time-off/:id", async (req, res) => {
    const m = await me(res), [col, id] = mine(m);
    const r = await db.run(`DELETE FROM time_off WHERE id=? AND ${col}`, Number(req.params.id) || 0, id);
    if (!r.changes) fail(404, "Time off not found");
    res.status(204).send();
  });
}

/** Office side: everyone's time off overlapping a date range (default: today on). Owner-only. */
export function registerTimeOff(app: Express) {
  app.get("/api/time-off", async (req, res) => {
    const from = day.safeParse(req.query.from).success ? String(req.query.from) : today();
    const to = day.safeParse(req.query.to).success ? String(req.query.to) : "9999-12-31";
    const list = await db.all(`SELECT t.*, coalesce(s.name, b.name) person_name FROM time_off t
      LEFT JOIN staff s ON s.id=t.staff_id LEFT JOIN subcontractors b ON b.id=t.subcontractor_id
      WHERE t.end_date>=? AND t.start_date<=? ORDER BY t.start_date, person_name, t.id LIMIT 500`, from, to);
    res.json(list.map(row));
  });

  app.delete("/api/time-off/:id", async (req, res) => {
    const r = await db.run("DELETE FROM time_off WHERE id=?", Number(req.params.id) || 0);
    if (!r.changes) fail(404, "Time off not found");
    res.status(204).send();
  });
}
