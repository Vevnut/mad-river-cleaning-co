import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { startTestDatabase } from "./pg";
import { errorHandler } from "../server/errors";

// Disposable database: stays become cleaning jobs; per-property checklists with required items;
// notes for the cleaner.
process.env.AUTH_SETUP_TOKEN_HASH = createHash("sha256").update("stay-jobs-setup").digest("hex");
const testDb = await startTestDatabase();
const { registerRoutes } = await import("../server/routes");
const { db } = await import("../server/db");
const { LATEST_MIGRATION } = await import("../server/migrations");
const { backfillStayJobs } = await import("../server/stay-jobs");
await db.exec("DELETE FROM auth_sessions; DELETE FROM auth_users; DELETE FROM auth_rate_limits");
const app = express();
app.use(express.json());
const server = createServer(app);
await registerRoutes(server, app);
app.use(errorHandler);
await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
let count = 0;
function check(message: string, ok: boolean) { assert(ok, message); count++; console.log(`PASS ${message}`); }
async function call(token: string, method: string, path: string, body?: any) {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
const auth = async (action: string, body: any) => (await fetch(`${base}/api/auth/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
const day = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const jobOf = (stayId: number) => db.get("SELECT * FROM jobs WHERE stay_id=?", stayId);
const items = async (jobId: number) => (await db.all("SELECT label, required, is_completed FROM service_checklists WHERE job_id=? ORDER BY sort_order, id", jobId))
  .map(k => ({ label: k.label, required: !!Number(k.required), done: !!Number(k.is_completed) }));

try {
  check("the database reaches the new migration", Number((await db.get("SELECT max(version) v FROM schema_migrations"))!.v) === LATEST_MIGRATION);
  const owner = (await auth("setup", { email: "owner@example.test", password: "Owner-test-only-123", setupToken: "stay-jobs-setup" })).token;
  const [p, q] = await db.all("SELECT id, customer_id, standard_departure_rate, check_out_time FROM properties ORDER BY id LIMIT 2");
  const turnover = (await db.get("SELECT * FROM job_templates WHERE job_type='turnover' ORDER BY id LIMIT 1"))!;
  const turnoverItems: string[] = JSON.parse(turnover.default_checklist);

  // ---- one-time backfill: upcoming stays only ----
  const ins = (prop: any, inDay: number, outDay: number, status = "confirmed") => db.insertId("INSERT INTO stays (property_id,guest_name,platform,check_in_date,check_out_date,status,created_at) VALUES (?,?,?,?,?,?,?)",
    prop.id, "Backfill Guest", "airbnb", day(inDay), day(outDay), status, new Date().toISOString());
  const past = await ins(p, -10, -7), future = await ins(p, 20, 23), canceled = await ins(p, 30, 33, "canceled"), todayOut = await ins(q, -2, 0);
  const made = await backfillStayJobs();
  check("the backfill makes jobs for upcoming stays only", made >= 2 && !!(await jobOf(future)) && !!(await jobOf(todayOut)) && !(await jobOf(past)) && !(await jobOf(canceled)));
  check("running it again adds nothing", (await backfillStayJobs()) === 0);
  const fj = (await jobOf(future))!;
  check("the job is a turnover on the check-out day", fj.job_type === "turnover" && fj.scheduled_date === day(23) && fj.status === "scheduled");
  check("it's priced at the property's standard rate", Number(fj.price) === Number(p.standard_departure_rate ?? 0));
  check("with no property checklist, it gets the Standard Turnover list", JSON.stringify((await items(fj.id)).map(i => i.label)) === JSON.stringify(turnoverItems));

  // ---- a property's own checklist ----
  const list = [{ label: "Strip and remake all beds", required: true }, { label: "Check hot tub cover is latched", required: true }, { label: "Wipe the porch furniture", required: false }];
  const saved = await call(owner, "PUT", `/api/properties/${p.id}/checklist`, { items: list });
  check("the office saves a property checklist in order", saved.status === 200 && saved.body.map((i: any) => i.label).join("|") === list.map(i => i.label).join("|"));
  check("blank items are refused", (await call(owner, "PUT", `/api/properties/${p.id}/checklist`, { items: [{ label: " " }] })).status === 400);
  check("a missing property is 404", (await call(owner, "GET", "/api/properties/999999/checklist")).status === 404);

  // ---- stays made in the app ----
  const stay = await call(owner, "POST", "/api/stays", { propertyId: p.id, guestName: "App Guest", checkInDate: day(3), checkOutDate: day(6) });
  check("a new stay saves", stay.status === 201);
  let j = (await jobOf(stay.body.id))!;
  check("and gets its cleaning job on check-out day", !!j && j.scheduled_date === day(6));
  check("the job copies the property's checklist, required items included", JSON.stringify(await items(j.id)) === JSON.stringify(list.map(i => ({ ...i, done: false }))));
  const sj = (await call(owner, "GET", "/api/stay-jobs")).body.find((x: any) => x.stayId === stay.body.id);
  check("the stays page can see the job and that no cleaner is assigned", sj?.jobId === Number(j.id) && sj.cleaner === null);

  await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { checkOutDate: day(7) });
  check("moving the check-out moves the job", (await jobOf(stay.body.id))!.scheduled_date === day(7));
  const usualTime = (await jobOf(stay.body.id))!.scheduled_time;
  check("a bad check-out time is refused", (await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { checkOutTime: "noon" })).status === 400);
  await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { checkOutTime: "13:30" });
  check("a late check-out moves the cleaning later", (await jobOf(stay.body.id))!.scheduled_time === "13:30");
  await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { checkOutTime: "08:00" });
  check("an early check-out moves it earlier", (await jobOf(stay.body.id))!.scheduled_time === "08:00");
  await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { checkOutTime: null });
  check("clearing it goes back to the house's usual time", (await jobOf(stay.body.id))!.scheduled_time === usualTime);
  const lateNew = await call(owner, "POST", "/api/stays", { propertyId: p.id, guestName: "Late Guest", checkInDate: day(20), checkOutDate: day(22), checkOutTime: "12:00" });
  check("a new stay with a late check-out gets its cleaning at that time", (await jobOf(lateNew.body.id))!.scheduled_time === "12:00");
  await call(owner, "DELETE", `/api/stays/${lateNew.body.id}`);
  await call(owner, "PATCH", `/api/jobs/${j.id}`, { scheduledDate: day(8) });
  await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { guestName: "Renamed Guest" });
  check("other stay edits leave a hand-picked job date alone", (await jobOf(stay.body.id))!.scheduled_date === day(8));
  await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { status: "canceled" });
  check("canceling the stay cancels the job", (await jobOf(stay.body.id))!.status === "canceled");
  await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { status: "confirmed" });
  check("un-canceling brings it back", (await jobOf(stay.body.id))!.status === "scheduled");
  await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { propertyId: q.id });
  j = (await jobOf(stay.body.id))!;
  check("moving the stay to another house moves the job and swaps its checklist", Number(j.property_id) === Number(q.id) && (await items(j.id)).every(i => !i.required) && (await items(j.id)).length === turnoverItems.length);
  await call(owner, "PATCH", `/api/stays/${stay.body.id}`, { propertyId: p.id });

  const started = await call(owner, "POST", "/api/stays", { propertyId: p.id, guestName: "Started Guest", checkInDate: day(1), checkOutDate: day(2) });
  const sjob = (await jobOf(started.body.id))!;
  await db.run("UPDATE jobs SET status='in_progress' WHERE id=?", sjob.id);
  await call(owner, "PATCH", `/api/stays/${started.body.id}`, { checkOutDate: day(4), status: "canceled" });
  const after = (await db.get("SELECT status, scheduled_date FROM jobs WHERE id=?", sjob.id))!;
  check("a job a cleaner has started isn't changed by the stay", after.scheduled_date === day(2) && after.status === "in_progress");

  const doomed = await call(owner, "POST", "/api/stays", { propertyId: p.id, guestName: "Deleted Guest", checkInDate: day(9), checkOutDate: day(11) });
  const djob = (await jobOf(doomed.body.id))!;
  check("deleting a stay works", (await call(owner, "DELETE", `/api/stays/${doomed.body.id}`)).status === 204);
  check("its job is kept but canceled", (await db.get("SELECT status FROM jobs WHERE id=?", djob.id))!.status === "canceled");

  // ---- updating upcoming jobs after the checklist changes ----
  await db.run("UPDATE service_checklists SET is_completed=1 WHERE id=(SELECT min(id) FROM service_checklists WHERE job_id=?)", fj.id);
  const otherUpcoming = (await jobOf(stay.body.id))!;
  await call(owner, "PUT", `/api/properties/${p.id}/checklist`, { items: [{ label: "New first step", required: true }] });
  const applied = await call(owner, "POST", `/api/properties/${p.id}/checklist/apply`);
  check("updating upcoming jobs swaps in the new list", applied.status === 200 && applied.body.updated >= 1 && (await items(otherUpcoming.id))[0]?.label === "New first step");
  check("but leaves a job with ticked items alone", (await items(fj.id)).length === turnoverItems.length);

  // ---- jobs made by hand get the checklist too ----
  const manual = await call(owner, "POST", "/api/jobs", { propertyId: p.id, jobType: "turnover", scheduledDate: day(12), scheduledTime: "11:00", durationMinutes: 120, status: "scheduled", stayId: stay.body.id });
  check("a job made by hand gets the property's checklist", manual.status === 201 && (await items(manual.body.id))[0]?.label === "New first step");
  check("a job can't be tied to a stay from a form", (await db.get("SELECT stay_id FROM jobs WHERE id=?", manual.body.id))!.stay_id === null);

  // ---- required items and notes, from the cleaner's side ----
  const ann = await db.insertId("INSERT INTO staff (name, role, email, phone, color_tag, active) VALUES (?,?,?,?,?,1)", "Ann Cleaner", "cleaner", "ann@example.test", "555-0101", "#123456");
  await call(owner, "POST", "/api/team/cleaners", { email: "ann@example.test", password: "Cleaner-test-only-123", staffId: ann });
  const a = (await auth("login", { email: "ann@example.test", password: "Cleaner-test-only-123" })).token;
  const job = await call(owner, "POST", "/api/stays", { propertyId: p.id, guestName: "Cleaner Guest", checkInDate: day(-1), checkOutDate: day(0) });
  const cj = (await jobOf(job.body.id))!;
  check("an unassigned stay job isn't on the cleaner's list", !(await call(a, "GET", "/api/cleaner/jobs")).body.jobs.some((x: any) => x.id === Number(cj.id)));
  await call(owner, "PATCH", `/api/jobs/${cj.id}`, { assignedStaffId: ann, cleanerNotes: "Owner arrives at 3pm. Leave the porch light on." });
  const view = (await call(a, "GET", `/api/cleaner/jobs/${cj.id}`)).body;
  check("once assigned, the cleaner sees the stay's job", (await call(a, "GET", "/api/cleaner/jobs")).body.jobs.some((x: any) => x.id === Number(cj.id)));
  check("with the office's notes", view.cleanerNotes === "Owner arrives at 3pm. Leave the porch light on.");
  check("and which checklist items are required", view.checklistItems.length === 1 && view.checklistItems[0].required === true);
  const blocked = await call(a, "POST", `/api/cleaner/jobs/${cj.id}/complete`);
  check("they can't complete it with a required item unticked", blocked.status === 409 && blocked.body.message.includes("New first step"));
  await call(a, "PATCH", `/api/cleaner/jobs/${cj.id}/checklist/${view.checklistItems[0].id}`, { isCompleted: true });
  const stillBlocked = await call(a, "POST", `/api/cleaner/jobs/${cj.id}/complete`);
  check("ticked, but still no final photo: blocked", stillBlocked.status === 409 && stillBlocked.body.message.includes("Final Walkthrough"));
  await db.run("INSERT INTO job_photos (job_id,section,file_name,original_name,size,created_at,created_by) VALUES (?,?,?,?,?,?,?)", cj.id, "final_walkthrough", `final-${cj.id}-${Date.now()}.jpg`, "final.jpg", 1, new Date().toISOString(), "test");
  check("with the required items and a final photo, they can", (await call(a, "POST", `/api/cleaner/jobs/${cj.id}/complete`)).body.status === "completed");
  const extra = await call(owner, "POST", "/api/checklist-items", { jobId: cj.id, label: "One-off: water the plants", isCompleted: false, sortOrder: 5 });
  check("the office can add an item to a single job", extra.status === 201);
  check("and make it required", (await call(owner, "PATCH", `/api/checklist-items/${extra.body.id}`, { required: true })).body.required === true);
  check("cleaner notes stay off invoices: customer notes are separate", (await db.get("SELECT customer_notes FROM jobs WHERE id=?", cj.id))!.customer_notes === null);
  // ---- Late checkout and early check-in: two separate ticks ----
  const mk = async (n: number, extra: any) => (await call(owner, "POST", "/api/stays", { propertyId: p.id, guestName: "Tick Guest", checkInDate: day(40 + n * 5), checkOutDate: day(42 + n * 5), ...extra })).body;
  const both = await mk(0, { checkOutTime: "13:00", nextCheckInTime: "14:30" }), lateOnly = await mk(1, { checkOutTime: "12:30" });
  const earlyOnly = await mk(2, { nextCheckInTime: "15:00" }), neither = await mk(3, {});
  const bj = await jobOf(both.id), lj = await jobOf(lateOnly.id), ej = await jobOf(earlyOnly.id), nj = await jobOf(neither.id);
  check("both: the clean starts at the late checkout and must be done by the early check-in", bj.scheduled_time === "13:00" && bj.early_check_in_time === "14:30");
  check("late checkout only", lj.scheduled_time === "12:30" && lj.early_check_in_time === null);
  check("early check-in only", ej.early_check_in_time === "15:00" && ej.scheduled_time !== "15:00");
  check("neither", nj.early_check_in_time === null);
  check("a bad early check-in time is refused", (await call(owner, "POST", "/api/stays", { propertyId: p.id, guestName: "Bad", checkInDate: day(70), checkOutDate: day(72), nextCheckInTime: "2pm" })).status === 400);
  await call(owner, "PATCH", `/api/stays/${both.id}`, { nextCheckInTime: null });
  check("unticking early check-in on the stay clears it", (await jobOf(both.id)).early_check_in_time === null && (await jobOf(both.id)).scheduled_time === "13:00");
  await call(owner, "PATCH", `/api/stays/${neither.id}`, { guestName: "Renamed" });
  check("editing a stay without the field leaves the job alone", (await jobOf(neither.id)).early_check_in_time === null);
  const jp = await call(owner, "PATCH", `/api/jobs/${nj.id}`, { earlyCheckInTime: "13:15" });
  check("the office sets early check-in on the job itself", jp.status === 200 && (await jobOf(neither.id)).early_check_in_time === "13:15");
  check("the job refuses a bad time", (await call(owner, "PATCH", `/api/jobs/${nj.id}`, { earlyCheckInTime: "25:00" })).status === 400);
  const tickJob = (await call(owner, "GET", "/api/stay-jobs")).body.find((x: any) => x.stayId === neither.id);
  check("the stays page sees the job's early check-in", tickJob.earlyCheckInTime === "13:15");
  console.log(`${count} stay-jobs checks passed.`);
} finally {
  server.close();
  await testDb.stop();
}
