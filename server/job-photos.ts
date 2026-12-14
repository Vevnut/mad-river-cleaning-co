import { isJpeg, IMAGE_HEADERS } from "./jpeg";
import express, { type Express, type Response } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "./db";
import { saveFile, loadFile, deleteFile, SAFE_NAME } from "./files";

/**
 * Damage, Final Walkthrough and requested photos for jobs. Private to the workspace:
 * every route here is registered after the sign-in gate. Photos are resized and
 * re-encoded to JPEG in the browser (which also strips location data), and the
 * server only accepts real JPEG bytes. The helpers are shared with the cleaner
 * routes (server/cleaner.ts), which check that the job is the cleaner's first.
 * Files live in a private Vercel Blob store in production (server/files.ts).
 *
 * Photo requests: the office asks for specific photos on a job ("hot tub cover", "stain on
 * the couch"). The cleaner answers each with photos in the "request" section, linked by
 * request_id, and can't finish the job until every request has at least one.
 */
export const PHOTO_SECTIONS = ["damage", "final_walkthrough", "request", "inspection"] as const;
// Vercel caps a request body at 4.5 MB; photos are shrunk to JPEG in the browser well below this.
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
export const MAX_PHOTOS_PER_SECTION = 30;
export const MAX_REQUESTS_PER_JOB = 20;

function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status }); }
const row = (r: any) => r && ({
  id: r.id, jobId: r.job_id, section: r.section, requestId: r.request_id == null ? null : Number(r.request_id),
  originalName: r.original_name, size: r.size, createdAt: r.created_at, createdBy: r.created_by,
});

export const photoUpload = express.raw({ type: "image/jpeg", limit: MAX_PHOTO_BYTES });
export const findJobPhoto = (id: number) => db.get("SELECT * FROM job_photos WHERE id=?", id);

export async function listJobPhotos(jobId: number) {
  return (await db.all("SELECT * FROM job_photos WHERE job_id=? ORDER BY created_at, id", jobId)).map(row);
}

/** The office's photo requests on a job, oldest first, with how many photos answer each. */
export async function listPhotoRequests(jobId: number) {
  return (await db.all(`SELECT r.*, (SELECT count(*) FROM job_photos p WHERE p.request_id=r.id) photos
    FROM job_photo_requests r WHERE r.job_id=? ORDER BY r.id`, jobId))
    .map(r => ({ id: Number(r.id), jobId: Number(r.job_id), note: r.note, photos: Number(r.photos), createdAt: r.created_at }));
}

/** Requests on a job that don't have a photo yet: the cleaner can't finish until this is empty. */
export async function openPhotoRequests(jobId: number) {
  return (await listPhotoRequests(jobId)).filter(r => !r.photos);
}

export const photoRequestSchema = z.object({ note: z.string().trim().min(1, "Say what to photograph.").max(300) });

export async function addPhotoRequest(jobId: number, note: string, actor: string) {
  const n = Number((await db.get("SELECT count(*) n FROM job_photo_requests WHERE job_id=?", jobId))!.n);
  if (n >= MAX_REQUESTS_PER_JOB) fail(400, `This job already has ${MAX_REQUESTS_PER_JOB} photo requests.`);
  return db.insertId("INSERT INTO job_photo_requests (job_id,note,created_at,created_by) VALUES (?,?,?,?)", jobId, note, new Date().toISOString(), actor);
}

/** Removing a request that already has photos would orphan them, so those photos go first. */
export async function deletePhotoRequest(id: number) {
  const r = await db.get("SELECT id FROM job_photo_requests WHERE id=?", id);
  if (!r) fail(404, "Photo request not found");
  const n = Number((await db.get("SELECT count(*) n FROM job_photos WHERE request_id=?", id))!.n);
  if (n) fail(409, `This request has ${n} photo${n === 1 ? "" : "s"}. Delete ${n === 1 ? "it" : "them"} first if you want to remove the request.`);
  await db.run("DELETE FROM job_photo_requests WHERE id=?", id);
}

export async function addJobPhoto(jobId: number, section: string, body: Buffer, name: unknown, actor: string, requestId?: unknown) {
  if (!(PHOTO_SECTIONS as readonly string[]).includes(section)) fail(400, "Choose Damage, Final Walkthrough, Inspection or a photo request.");
  let request: number | null = null;
  if (section === "request") {
    request = Number(requestId);
    if (!Number.isSafeInteger(request) || !(await db.get("SELECT 1 FROM job_photo_requests WHERE id=? AND job_id=?", request, jobId)))
      fail(404, "That photo request isn't on this job.");
  }
  if (!isJpeg(body)) fail(400, "Upload a photo (JPEG).");
  const n = Number((request
    ? await db.get("SELECT count(*) n FROM job_photos WHERE request_id=?", request)
    : await db.get("SELECT count(*) n FROM job_photos WHERE job_id=? AND section=?", jobId, section))!.n);
  if (n >= MAX_PHOTOS_PER_SECTION) fail(400, `This section already has ${MAX_PHOTOS_PER_SECTION} photos.`);
  const fileName = `${randomBytes(16).toString("hex")}.jpg`;
  const originalName = String(name || "photo.jpg").replace(/[^\w .()-]/g, "").slice(0, 120) || "photo.jpg";
  await saveFile("job-photos", fileName, body);
  try {
    const id = await db.insertId("INSERT INTO job_photos (job_id,section,file_name,original_name,size,created_at,created_by,request_id) VALUES (?,?,?,?,?,?,?,?)",
      jobId, section, fileName, originalName, body.length, new Date().toISOString(), actor, request);
    return row(await findJobPhoto(id));
  } catch (err) {
    await deleteFile("job-photos", fileName);
    throw err;
  }
}

export async function sendJobPhoto(res: Response, photo: any) {
  const bytes = photo && SAFE_NAME.test(photo.file_name) ? await loadFile("job-photos", photo.file_name) : null;
  if (!bytes) fail(404, "Photo not found");
  res.set(IMAGE_HEADERS);
  res.send(bytes);
}

export async function deleteJobPhoto(photo: any) {
  await db.run("DELETE FROM job_photos WHERE id=?", photo.id);
  if (SAFE_NAME.test(photo.file_name)) await deleteFile("job-photos", photo.file_name);
}

export function registerJobPhotos(app: Express) {
  const job = (id: number) => db.get("SELECT id FROM jobs WHERE id=?", id);
  const actor = (res: Response) => res.locals.user?.email || "Workspace user";

  app.get("/api/jobs/:id/photos", async (req, res) => {
    const id = Number(req.params.id);
    if (!(await job(id))) return res.status(404).json({ message: "Job not found" });
    res.json(await listJobPhotos(id));
  });

  app.post("/api/jobs/:id/photos", photoUpload, async (req, res) => {
    const id = Number(req.params.id);
    if (!(await job(id))) return res.status(404).json({ message: "Job not found" });
    res.status(201).json(await addJobPhoto(id, String(req.query.section || ""), req.body, req.query.name, actor(res), req.query.request));
  });

  app.get("/api/job-photos/:id/file", async (req, res) => sendJobPhoto(res, await findJobPhoto(Number(req.params.id))));

  app.delete("/api/job-photos/:id", async (req, res) => {
    const photo = await findJobPhoto(Number(req.params.id));
    if (!photo) return res.status(404).json({ message: "Photo not found" });
    await deleteJobPhoto(photo);
    res.status(204).send();
  });

  // ---- Photo requests: the office asks the cleaner for specific photos on a job ----
  app.get("/api/jobs/:id/photo-requests", async (req, res) => {
    const id = Number(req.params.id);
    if (!(await job(id))) return res.status(404).json({ message: "Job not found" });
    res.json(await listPhotoRequests(id));
  });

  app.post("/api/jobs/:id/photo-requests", async (req, res) => {
    const id = Number(req.params.id);
    if (!(await job(id))) return res.status(404).json({ message: "Job not found" });
    const parsed = photoRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || "Say what to photograph." });
    await addPhotoRequest(id, parsed.data.note, actor(res));
    res.status(201).json(await listPhotoRequests(id));
  });

  app.delete("/api/photo-requests/:id", async (req, res) => {
    await deletePhotoRequest(Number(req.params.id));
    res.status(204).send();
  });
}
