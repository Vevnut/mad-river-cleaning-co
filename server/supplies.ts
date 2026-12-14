import type { Express, Response } from "express";
import { z } from "zod";
import { db } from "./db";

/**
 * Supplies: items in the company's own stock (no property) or kept at a property for guests,
 * each Stocked, Low or Very low. Owner-only, registered after the sign-in gate.
 */
function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
const actor = (res: Response) => res.locals.user?.email || "Workspace user";
const supplySchema = z.object({
  name: z.string().trim().min(1, "Name the item.").max(120),
  propertyId: z.number().int().positive().nullable().optional().default(null),
  level: z.enum(["stocked", "low", "very_low"]).optional().default("stocked"),
  notes: z.string().trim().max(500).optional().default(""),
});
// Each item is Stocked, Low or Very low (reorder), set by a cleaner at the house or the office.
// No counts: the old quantity/reorder columns are kept but no longer shown.
export const SUPPLY_LEVELS = ["stocked", "low", "very_low"] as const;
export const levelSchema = z.object({ level: z.enum(SUPPLY_LEVELS) });
export const supplyRow = (r: any) => r && ({
  id: Number(r.id), name: r.name, propertyId: r.property_id == null ? null : Number(r.property_id), propertyName: r.property_name ?? null,
  notes: r.notes, level: (r.level ?? "stocked") as (typeof SUPPLY_LEVELS)[number], low: (r.level ?? "stocked") !== "stocked",
  updatedAt: r.updated_at, updatedBy: r.updated_by,
});

/** Set an item's level; with `propertyId`, only an item kept at that property. False when nothing matched. */
export async function setSupplyLevel(id: number, level: (typeof SUPPLY_LEVELS)[number], actor: string, propertyId?: number) {
  if (!Number.isSafeInteger(id)) return false;
  const r = await db.run("UPDATE supplies SET level=?, updated_at=?, updated_by=? WHERE id=? AND (?::bigint IS NULL OR property_id=?)",
    level, new Date().toISOString(), actor, id, propertyId ?? null, propertyId ?? null);
  return r.changes > 0;
}
const row = supplyRow;
export const SUPPLY_SELECT = "SELECT s.*, p.name property_name FROM supplies s LEFT JOIN properties p ON p.id=s.property_id";
const SELECT = SUPPLY_SELECT;
const get = async (id: number) => (Number.isSafeInteger(id) ? row(await db.get(`${SELECT} WHERE s.id=?`, id)) : undefined);

async function parse(body: unknown) {
  const parsed = supplySchema.safeParse(body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message || "Check the item details.");
  const d = parsed.data;
  if (d.propertyId && !(await db.get("SELECT 1 FROM properties WHERE id=?", d.propertyId))) fail(400, "That property no longer exists.");
  return { name: d.name, property_id: d.propertyId, level: d.level, notes: d.notes };
}

export function registerSupplies(app: Express) {
  // Cleaners' notes about supplies, written on their jobs, newest first (last 60 days).
  app.get("/api/supply-notes", async (_req, res) => {
    const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
    const list = await db.all(`SELECT j.id, j.scheduled_date, j.supply_notes, p.name property_name, s.name staff_name, b.name sub_name
      FROM jobs j JOIN properties p ON p.id=j.property_id LEFT JOIN staff s ON s.id=j.assigned_staff_id
      LEFT JOIN job_subcontractors a ON a.job_id=j.id LEFT JOIN subcontractors b ON b.id=a.subcontractor_id
      WHERE j.supply_notes IS NOT NULL AND j.supply_notes<>'' AND j.scheduled_date>=?
      ORDER BY j.scheduled_date DESC, j.id DESC LIMIT 100`, since);
    res.json(list.map(r => ({ jobId: Number(r.id), date: r.scheduled_date, notes: r.supply_notes, propertyName: r.property_name,
      cleaner: [r.staff_name, r.sub_name].filter(Boolean).join(" + ") || "Unassigned" })));
  });

  app.get("/api/supplies", async (_req, res) => {
    res.json((await db.all(`${SELECT} ORDER BY s.property_id NULLS FIRST, p.name, lower(s.name), s.id`)).map(row));
  });

  app.post("/api/supplies", async (req, res) => {
    const c = await parse(req.body);
    const now = new Date().toISOString();
    const id = await db.insertId("INSERT INTO supplies (name,property_id,level,notes,created_at,updated_at,updated_by) VALUES (?,?,?,?,?,?,?)",
      c.name, c.property_id, c.level, c.notes, now, now, actor(res));
    res.status(201).json(await get(id));
  });

  app.patch("/api/supplies/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!(await get(id))) fail(404, "Item not found");
    const c = await parse(req.body);
    // Old counts stay in their columns untouched.
    await db.run("UPDATE supplies SET name=?,property_id=?,level=?,notes=?,updated_at=?,updated_by=? WHERE id=?",
      c.name, c.property_id, c.level, c.notes, new Date().toISOString(), actor(res), id);
    res.json(await get(id));
  });

  app.post("/api/supplies/:id/level", async (req, res) => {
    const parsed = levelSchema.safeParse(req.body);
    if (!parsed.success) fail(400, "Choose Stocked, Low or Very low.");
    if (!(await setSupplyLevel(Number(req.params.id), parsed.data.level, actor(res)))) fail(404, "Item not found");
    res.json(await get(Number(req.params.id)));
  });

  app.delete("/api/supplies/:id", async (req, res) => {
    const id = Number(req.params.id);
    const r = Number.isSafeInteger(id) ? await db.run("DELETE FROM supplies WHERE id=?", id) : { changes: 0 };
    if (!r.changes) fail(404, "Item not found");
    res.status(204).send();
  });
}
