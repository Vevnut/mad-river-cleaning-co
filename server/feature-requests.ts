import type { Express, Response } from "express";
import { z } from "zod";
import { db } from "./db";

/** The office's list of changes they want made to this app, with where each one stands. Owner-only, registered after the sign-in gate. */
function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
const actor = (res: Response) => res.locals.user?.email || "Workspace user";
const requestSchema = z.object({
  title: z.string().trim().min(1, "Say what you'd like changed.").max(200),
  details: z.string().trim().max(4000).optional().default(""),
  status: z.enum(["new", "in_progress", "done", "declined"]).optional().default("new"),
  answer: z.string().trim().max(4000).optional().default(""),
});
const row = (r: any) => r && ({
  id: Number(r.id), title: r.title, details: r.details, status: r.status, answer: r.answer,
  createdAt: r.created_at, createdBy: r.created_by, updatedAt: r.updated_at, updatedBy: r.updated_by,
});
const get = async (id: number) => (Number.isSafeInteger(id) ? row(await db.get("SELECT * FROM feature_requests WHERE id=?", id)) : undefined);
function parse(body: unknown) {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) fail(400, parsed.error.issues[0]?.message || "Check the request.");
  return parsed.data;
}

export function registerFeatureRequests(app: Express) {
  app.get("/api/feature-requests", async (_req, res) => {
    res.json((await db.all("SELECT * FROM feature_requests ORDER BY id DESC")).map(row));
  });

  app.post("/api/feature-requests", async (req, res) => {
    const d = parse(req.body), now = new Date().toISOString();
    const id = await db.insertId("INSERT INTO feature_requests (title,details,status,answer,created_at,created_by,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?)",
      d.title, d.details, d.status, d.answer, now, actor(res), now, actor(res));
    res.status(201).json(await get(id));
  });

  app.patch("/api/feature-requests/:id", async (req, res) => {
    const id = Number(req.params.id), old = await get(id);
    if (!old) fail(404, "Request not found");
    // Fields left out keep what's saved.
    const d = parse({ ...old, ...req.body });
    await db.run("UPDATE feature_requests SET title=?,details=?,status=?,answer=?,updated_at=?,updated_by=? WHERE id=?",
      d.title, d.details, d.status, d.answer, new Date().toISOString(), actor(res), id);
    res.json(await get(id));
  });

  app.delete("/api/feature-requests/:id", async (req, res) => {
    const id = Number(req.params.id);
    const r = Number.isSafeInteger(id) ? await db.run("DELETE FROM feature_requests WHERE id=?", id) : { changes: 0 };
    if (!r.changes) fail(404, "Request not found");
    res.status(204).send();
  });
}
