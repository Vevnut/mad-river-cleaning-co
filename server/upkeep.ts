import type { Express, Response } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "./db";
import type { UpkeepTask } from "@shared/upkeep";

/**
 * Deep-cleaning tasks and hot tub drains, logged per property. Each entry records one task done
 * on one day; "last done" is the latest entry, so a wrong entry is fixed by deleting it.
 *
 * The tasks themselves are the office's to edit (upkeep_tasks): a main list for every house,
 * extras for one house, and main tasks switched off at a house (property_upkeep_off). A task
 * taken off the list is hidden, not deleted, so its history keeps its name.
 * Owner-only: registered after the sign-in gate, which keeps cleaner logins out of /api/*.
 */
function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
const actor = (res: Response) => res.locals.user?.email || "Workspace user";
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date").refine(s => !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s, "Enter a valid date");
const logSchema = z.object({
  tasks: z.array(z.string().max(40)).min(1, "Tick at least one task.").max(200),
  doneOn: date,
  note: z.string().trim().max(300).optional().default(""),
});
const taskRow = (r: any): UpkeepTask => ({ key: r.key, label: r.label, area: r.area, dueDays: Number(r.due_days), kind: r.kind, ...(r.property_id != null && { houseOnly: true }) });

/**
 * The tasks that apply at a house, in order: the main list minus what's switched off there,
 * then that house's own extras, then the hot tub drain if it has a hot tub.
 */
export async function tasksFor(propertyId: number): Promise<UpkeepTask[]> {
  const p = await db.get("SELECT has_hot_tub FROM properties WHERE id=?", propertyId);
  if (!p) return [];
  const rows = await db.all(`SELECT t.* FROM upkeep_tasks t WHERE t.active=1
      AND (t.property_id=? OR (t.property_id IS NULL AND t.key NOT IN (SELECT task_key FROM property_upkeep_off WHERE property_id=?)))
      AND (t.kind<>'hot_tub' OR ?::bigint=1)
    ORDER BY t.kind='hot_tub', t.property_id IS NOT NULL, t.sort_order, t.id`, propertyId, propertyId, Number(p.has_hot_tub));
  return rows.map(taskRow);
}

const sameName = (a: string) => a.trim().toLowerCase();

/**
 * Listings that are the same house (same link group, e.g. 151 Pinnacle half and full) share
 * deep cleaning: an entry at one is copied to the others whose list has a task with the same
 * name. Copies point at the original (mirror_of), so removing the original removes them too.
 */
export async function mirrorUpkeep(logId: number) {
  const e = await db.get(`SELECT l.*, p.link_group, p.name property_name, t.label FROM upkeep_log l JOIN properties p ON p.id=l.property_id
    LEFT JOIN upkeep_tasks t ON t.key=l.task WHERE l.id=?`, logId);
  if (!e?.link_group?.trim() || e.mirror_of || !e.label) return;
  const others = await db.all("SELECT id FROM properties WHERE lower(trim(link_group))=? AND id<>?", sameName(e.link_group), e.property_id);
  for (const o of others) {
    const task = (await tasksFor(Number(o.id))).find(t => sameName(t.label) === sameName(e.label));
    if (task) await db.run("INSERT INTO upkeep_log (property_id,task,done_on,note,created_at,created_by,mirror_of) VALUES (?,?,?,?,?,?,?)",
      o.id, task.key, e.done_on, `Done at ${e.property_name}${e.note ? `: ${e.note}` : ""}`.slice(0, 300), e.created_at, e.created_by, e.id);
  }
}

/** Every task's name, hidden ones included, so old log entries still read properly. */
export async function taskLabels(): Promise<Record<string, string>> {
  return Object.fromEntries((await db.all("SELECT key, label FROM upkeep_tasks")).map(r => [r.key, r.label]));
}

async function findProperty(id: number) {
  const p = Number.isSafeInteger(id) ? await db.get("SELECT id, name, has_hot_tub FROM properties WHERE id=?", id) : undefined;
  if (!p) fail(404, "Property not found");
  return p;
}

/** Latest date per task for each property, as { [propertyId]: { [task]: "YYYY-MM-DD" } }. */
async function lastDone(propertyId?: number) {
  const rows = await db.all(`SELECT property_id, task, max(done_on) last FROM upkeep_log ${propertyId ? "WHERE property_id=?" : ""} GROUP BY property_id, task`, ...(propertyId ? [propertyId] : []));
  const out: Record<number, Record<string, string>> = {};
  for (const r of rows) (out[Number(r.property_id)] ??= {})[r.task] = r.last;
  return out;
}

// ---- editing the task lists ----
const label = z.string().trim().min(1, "Every task needs a name.").max(200);
const area = z.string().trim().max(60).optional().default("");
const dueDays = z.number().int().min(1, "Due every 1 day or more.").max(730, "Due at least every 2 years.");
const mainSchema = z.object({
  tasks: z.array(z.object({ key: z.string().max(40).optional(), label, area, dueDays })).max(150),
  hotTubDueDays: dueDays.optional(),
});
const houseSchema = z.object({
  off: z.array(z.string().max(40)).max(200).default([]),
  extras: z.array(z.object({ key: z.string().max(40).optional(), label, area, dueDays })).max(50).default([]),
});
const newKey = () => `t_${randomBytes(5).toString("hex")}`;

export function registerUpkeep(app: Express) {
  // Every active property, for the Deep Cleaning overview, with the tasks that apply there.
  app.get("/api/upkeep", async (_req, res) => {
    const props = await db.all("SELECT id, name, has_hot_tub FROM properties WHERE active=1 ORDER BY name, id");
    const last = await lastDone();
    res.json(await Promise.all(props.map(async p => ({
      propertyId: Number(p.id), name: p.name, hasHotTub: !!Number(p.has_hot_tub), lastDone: last[Number(p.id)] ?? {}, tasks: await tasksFor(Number(p.id)),
    }))));
  });

  app.get("/api/properties/:id/upkeep", async (req, res) => {
    const p = await findProperty(Number(req.params.id));
    const history = await db.all("SELECT * FROM upkeep_log WHERE property_id=? ORDER BY done_on DESC, id DESC LIMIT 100", p.id);
    const labels = await taskLabels();
    res.json({
      propertyId: Number(p.id), hasHotTub: !!Number(p.has_hot_tub), tasks: await tasksFor(Number(p.id)),
      lastDone: (await lastDone(Number(p.id)))[Number(p.id)] ?? {},
      history: history.map(r => ({ id: Number(r.id), propertyId: Number(r.property_id), task: r.task, label: labels[r.task] ?? r.task, doneOn: r.done_on, note: r.note, createdAt: r.created_at, createdBy: r.created_by })),
    });
  });

  app.post("/api/properties/:id/upkeep", async (req, res) => {
    const p = await findProperty(Number(req.params.id));
    const parsed = logSchema.safeParse(req.body);
    if (!parsed.success) fail(400, parsed.error.issues[0]?.message || "Check the tasks and date.");
    const { tasks, doneOn, note } = parsed.data;
    const allowed = new Set((await tasksFor(Number(p.id))).map(t => t.key));
    const bad = tasks.find(t => !allowed.has(t));
    if (bad) fail(400, bad === "hot_tub_drain" ? "This property isn't set up with a hot tub." : "One of those tasks isn't on this property's list.");
    const now = new Date().toISOString();
    await db.tx(async () => {
      for (const task of Array.from(new Set(tasks)))
        await mirrorUpkeep(await db.insertId("INSERT INTO upkeep_log (property_id,task,done_on,note,created_at,created_by) VALUES (?,?,?,?,?,?)", p.id, task, doneOn, note, now, actor(res)));
    });
    res.status(201).json({ ok: true });
  });

  app.put("/api/properties/:id/hot-tub", async (req, res) => {
    const p = await findProperty(Number(req.params.id));
    const parsed = z.object({ hasHotTub: z.boolean() }).safeParse(req.body);
    if (!parsed.success) fail(400, "Say whether the property has a hot tub.");
    await db.run("UPDATE properties SET has_hot_tub=? WHERE id=?", parsed.data.hasHotTub ? 1 : 0, p.id);
    res.json({ hasHotTub: parsed.data.hasHotTub });
  });

  app.delete("/api/upkeep-log/:id", async (req, res) => {
    const id = Number(req.params.id);
    const r = Number.isSafeInteger(id) ? await db.run("DELETE FROM upkeep_log WHERE id=?", id) : { changes: 0 };
    if (!r.changes) fail(404, "That entry was already removed.");
    res.status(204).send();
  });

  // The main list (every house), and the hot tub drain's due interval.
  app.get("/api/upkeep-tasks", async (_req, res) => {
    const rows = await db.all("SELECT * FROM upkeep_tasks WHERE property_id IS NULL AND active=1 ORDER BY kind='hot_tub', sort_order, id");
    const hotTub = rows.find(r => r.kind === "hot_tub");
    res.json({ tasks: rows.filter(r => r.kind === "deep").map(taskRow), hotTubDueDays: hotTub ? Number(hotTub.due_days) : 30 });
  });

  // Saves the whole main list in its new order. Tasks left out are hidden, never deleted.
  app.put("/api/upkeep-tasks", async (req, res) => {
    const parsed = mainSchema.safeParse(req.body);
    if (!parsed.success) fail(400, parsed.error.issues[0]?.message || "Check the task list.");
    const { tasks, hotTubDueDays } = parsed.data;
    await db.tx(async () => {
      const existing = new Map((await db.all("SELECT key FROM upkeep_tasks WHERE property_id IS NULL AND kind='deep'")).map(r => [r.key, true]));
      const kept = new Set<string>();
      for (let i = 0; i < tasks.length; i++) {
        const t = tasks[i];
        if (t.key && existing.has(t.key)) {
          await db.run("UPDATE upkeep_tasks SET label=?, area=?, due_days=?, sort_order=?, active=1 WHERE key=?", t.label, t.area, t.dueDays, i, t.key);
          kept.add(t.key);
        } else {
          const key = newKey();
          await db.run("INSERT INTO upkeep_tasks (key,label,area,due_days,kind,sort_order,created_at) VALUES (?,?,?,?, 'deep', ?, ?)", key, t.label, t.area, t.dueDays, i, new Date().toISOString());
          kept.add(key);
        }
      }
      for (const key of Array.from(existing.keys())) if (!kept.has(key)) await db.run("UPDATE upkeep_tasks SET active=0 WHERE key=?", key);
      if (hotTubDueDays) await db.run("UPDATE upkeep_tasks SET due_days=? WHERE kind='hot_tub' AND property_id IS NULL", hotTubDueDays);
    });
    const rows = await db.all("SELECT * FROM upkeep_tasks WHERE property_id IS NULL AND active=1 ORDER BY kind='hot_tub', sort_order, id");
    res.json({ tasks: rows.filter(r => r.kind === "deep").map(taskRow), hotTubDueDays: Number(rows.find(r => r.kind === "hot_tub")?.due_days ?? 30) });
  });

  // One house's adjustments: main tasks switched off there, and tasks only that house has.
  app.get("/api/properties/:id/upkeep-settings", async (req, res) => {
    const p = await findProperty(Number(req.params.id));
    const off = new Set((await db.all("SELECT task_key FROM property_upkeep_off WHERE property_id=?", p.id)).map(r => r.task_key));
    const main = await db.all("SELECT * FROM upkeep_tasks WHERE property_id IS NULL AND active=1 AND kind='deep' ORDER BY sort_order, id");
    const extras = await db.all("SELECT * FROM upkeep_tasks WHERE property_id=? AND active=1 ORDER BY sort_order, id", p.id);
    res.json({ main: main.map(r => ({ ...taskRow(r), enabled: !off.has(r.key) })), extras: extras.map(taskRow) });
  });

  app.put("/api/properties/:id/upkeep-settings", async (req, res) => {
    const p = await findProperty(Number(req.params.id));
    const parsed = houseSchema.safeParse(req.body);
    if (!parsed.success) fail(400, parsed.error.issues[0]?.message || "Check the tasks.");
    const { off, extras } = parsed.data;
    await db.tx(async () => {
      const mainKeys = new Set((await db.all("SELECT key FROM upkeep_tasks WHERE property_id IS NULL AND kind='deep'")).map(r => r.key));
      await db.run("DELETE FROM property_upkeep_off WHERE property_id=?", p.id);
      for (const key of Array.from(new Set(off))) if (mainKeys.has(key)) await db.run("INSERT INTO property_upkeep_off (property_id, task_key) VALUES (?,?)", p.id, key);
      const mine = new Set((await db.all("SELECT key FROM upkeep_tasks WHERE property_id=?", p.id)).map(r => r.key));
      const kept = new Set<string>();
      for (let i = 0; i < extras.length; i++) {
        const t = extras[i];
        if (t.key && mine.has(t.key)) {
          await db.run("UPDATE upkeep_tasks SET label=?, area=?, due_days=?, sort_order=?, active=1 WHERE key=? AND property_id=?", t.label, t.area, t.dueDays, i, t.key, p.id);
          kept.add(t.key);
        } else {
          const key = newKey();
          await db.run("INSERT INTO upkeep_tasks (key,label,area,due_days,kind,property_id,sort_order,created_at) VALUES (?,?,?,?, 'deep', ?, ?, ?)", key, t.label, t.area, t.dueDays, p.id, i, new Date().toISOString());
          kept.add(key);
        }
      }
      for (const key of Array.from(mine)) if (!kept.has(key)) await db.run("UPDATE upkeep_tasks SET active=0 WHERE key=? AND property_id=?", key, p.id);
    });
    res.json({ tasks: await tasksFor(Number(p.id)) });
  });
}
