import type { Express, Response } from "express";
import { z } from "zod";
import { db } from "./db";
import { taskLabels, tasksFor } from "./upkeep";

/**
 * Messages on a job between its cleaner and the office (the office can reply, and the cleaner
 * sees the reply on the job), plus the job's start time and the deep-cleaning tasks ticked on it. Owner-only (registered after the
 * sign-in gate); cleaners write through /api/cleaner/*.
 */
function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
const actor = (res: Response) => res.locals.user?.email || "Workspace user";
const issue = (i: any) => ({
  id: Number(i.id), jobId: Number(i.job_id), body: i.body, createdAt: i.created_at, createdBy: i.created_by, createdByName: i.created_by_name || i.created_by,
  resolvedAt: i.resolved_at ?? null, resolvedBy: i.resolved_by ?? null,
  fromOffice: !!Number(i.from_office ?? 0), seenAt: i.seen_at ?? null,
  ...(i.property_name !== undefined && { propertyName: i.property_name, scheduledDate: i.scheduled_date }),
});

export function registerJobIssues(app: Express) {
  // Open messages from cleaners, newest first, for the dashboard.
  app.get("/api/job-issues", async (_req, res) => {
    const rows = await db.all(`SELECT i.*, p.name property_name, j.scheduled_date FROM job_issues i JOIN jobs j ON j.id=i.job_id JOIN properties p ON p.id=j.property_id
      WHERE i.resolved_at IS NULL AND i.from_office=0 ORDER BY i.created_at DESC, i.id DESC LIMIT 100`);
    res.json(rows.map(issue));
  });

  app.get("/api/jobs/:id/cleaner-activity", async (req, res) => {
    const id = Number(req.params.id);
    const job = Number.isSafeInteger(id) ? await db.get(`SELECT id, started_at, completed_at,
      (assigned_staff_id IS NOT NULL OR EXISTS (SELECT 1 FROM job_subcontractors a WHERE a.job_id=jobs.id)) has_cleaner FROM jobs WHERE id=?`, id) : undefined;
    if (!job) fail(404, "Job not found");
    const issues = await db.all("SELECT * FROM job_issues WHERE job_id=? ORDER BY created_at, id", id);
    const upkeep = await db.all("SELECT task, done_on, created_by FROM upkeep_log WHERE job_id=? ORDER BY id", id);
    const labels = await taskLabels();
    const priority = (await db.all("SELECT task_key FROM job_upkeep_priority WHERE job_id=? ORDER BY created_at", id)).map(r => r.task_key);
    res.json({ startedAt: job.started_at ?? null, completedAt: job.completed_at ?? null, hasCleaner: !!job.has_cleaner, priority, issues: issues.map(issue), upkeep: upkeep.map(u => ({ task: u.task, label: labels[u.task] ?? u.task, doneOn: u.done_on, createdBy: u.created_by })) });
  });

  // A message from the office to the job's cleaner. Stored already handled, so it never shows as
  // an open message from a cleaner; the cleaner sees it on the job, marked unread until they open it.
  // Office only (cleaners are kept to /api/cleaner/*). Not under /api/jobs: its POST/PATCH guard expects a job form.
  app.put("/api/job-upkeep-priority/:jobId", async (req, res) => {
    const body = z.object({ task: z.string().min(1).max(40), priority: z.boolean() }).safeParse(req.body ?? {});
    if (!body.success) fail(400, "Choose a deep-cleaning task.");
    const job = await db.get("SELECT id, property_id FROM jobs WHERE id=?", Number(req.params.jobId));
    if (!job) fail(404, "Job not found");
    if (!(await tasksFor(Number(job.property_id))).some(t => t.key === body.data.task)) fail(400, "That task isn't on this house's deep-cleaning list.");
    if (body.data.priority)
      await db.run("INSERT INTO job_upkeep_priority (job_id,task_key,created_at,created_by) VALUES (?,?,?,?) ON CONFLICT DO NOTHING", job.id, body.data.task, new Date().toISOString(), res.locals.user?.email ?? "office");
    else await db.run("DELETE FROM job_upkeep_priority WHERE job_id=? AND task_key=?", job.id, body.data.task);
    res.json({ priority: (await db.all("SELECT task_key FROM job_upkeep_priority WHERE job_id=? ORDER BY created_at", job.id)).map(r => r.task_key) });
  });

  app.post("/api/jobs/:id/messages", async (req, res) => {
    const parsed = z.object({ body: z.string().trim().min(1, "Write a message.").max(2000) }).safeParse(req.body ?? {});
    if (!parsed.success) fail(400, parsed.error.issues[0]?.message || "Write a message.");
    const id = Number(req.params.id);
    const job = Number.isSafeInteger(id) ? await db.get("SELECT id, status FROM jobs WHERE id=?", id) : undefined;
    if (!job) fail(404, "Job not found");
    if (job.status === "canceled") fail(409, "This job is canceled, so its cleaner can't see it.");
    const s = await db.get("SELECT business_name FROM app_settings ORDER BY id LIMIT 1");
    const now = new Date().toISOString();
    const newId = await db.insertId("INSERT INTO job_issues (job_id,body,created_at,created_by,created_by_name,from_office,resolved_at,resolved_by) VALUES (?,?,?,?,?,1,?,?)",
      id, parsed.data.body, now, actor(res), s?.business_name || "Office", now, actor(res));
    res.status(201).json(issue(await db.get("SELECT * FROM job_issues WHERE id=?", newId)));
  });

  app.patch("/api/job-issues/:id", async (req, res) => {
    const parsed = z.object({ resolved: z.boolean() }).safeParse(req.body);
    if (!parsed.success) fail(400, "Say whether it's resolved.");
    const id = Number(req.params.id);
    const r = Number.isSafeInteger(id)
      ? await db.run("UPDATE job_issues SET resolved_at=?, resolved_by=? WHERE id=? AND from_office=0", parsed.data.resolved ? new Date().toISOString() : null, parsed.data.resolved ? actor(res) : null, id)
      : { changes: 0 };
    if (!r.changes) fail(404, "Message not found");
    res.json(issue(await db.get("SELECT * FROM job_issues WHERE id=?", id)));
  });
}
