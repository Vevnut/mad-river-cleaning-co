import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { startTestDatabase } from "./pg";
import { errorHandler } from "../server/errors";

// Disposable database: house info, office replies, time on site, and time off in the cleaner app.
process.env.AUTH_SETUP_TOKEN_HASH = createHash("sha256").update("cleaner-portal-setup").digest("hex");
const testDb = await startTestDatabase();
const { registerRoutes } = await import("../server/routes");
const { db } = await import("../server/db");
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
  const r = await fetch(base + path, { method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
const auth = async (action: string, body: any) => (await fetch(`${base}/api/auth/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
const day = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const now = new Date().toISOString();

try {
  const owner = (await auth("setup", { email: "owner@example.test", password: "Owner-test-only-123", setupToken: "cleaner-portal-setup" })).token;
  const p = (await db.get("SELECT id, customer_id FROM properties ORDER BY id LIMIT 1")) as any;
  const ann = await db.insertId("INSERT INTO staff (name, role, email, phone, color_tag, active) VALUES (?,?,?,?,?,1)", "Ann Cleaner", "cleaner", "ann@example.test", "555-0101", "#123456");
  const ben = await db.insertId("INSERT INTO subcontractors (name, pay_type, active, created_at, updated_at) VALUES (?,?,1,?,?)", "Ben Sub", "per_job", now, now);
  const job = async (staffId: number | null, date: string, status = "scheduled") => db.insertId(`INSERT INTO jobs (property_id, customer_id, job_type, scheduled_date, scheduled_time,
    duration_minutes, assigned_staff_id, status, price, rate_type) VALUES (?,?,?,?,?,?,?,?,?,?)`, p.id, p.customer_id, "turnover", date, "10:00", 120, staffId, status, 200, "custom");
  const annJob = await job(ann, day(0)), annLater = await job(ann, day(5)), loneJob = await job(null, day(1));
  const benJob = await job(null, day(6));
  await db.run("INSERT INTO job_subcontractors (job_id, subcontractor_id, pay, assigned_at, assigned_by) VALUES (?,?,?,?,?)", benJob, ben, 90, now, "owner@example.test");
  await call(owner, "POST", "/api/team/cleaners", { email: "ann@example.test", password: "Ann-test-only-12345", staffId: ann });
  await call(owner, "POST", "/api/team/cleaners", { email: "ben@example.test", password: "Ben-test-only-12345", subcontractorId: ben });
  const annT = (await auth("login", { email: "ann@example.test", password: "Ann-test-only-12345" })).token;
  const benT = (await auth("login", { email: "ben@example.test", password: "Ben-test-only-12345" })).token;

  // ---- House info ----
  const saved = await call(owner, "PATCH", `/api/properties/${p.id}`, { wifiNetwork: "LakeHouse", wifiPassword: "pine-cone-42", parkingNotes: "Gravel pad, not the lawn", houseNotes: "Back door sticks" });
  check("the office saves Wi-Fi, parking and good-to-know notes on a property", saved.status === 200 && saved.body.wifiNetwork === "LakeHouse" && saved.body.houseNotes === "Back door sticks");
  let detail = (await call(annT, "GET", `/api/cleaner/jobs/${annJob}`)).body;
  check("the assigned cleaner sees them on the job", detail.property.wifiNetwork === "LakeHouse" && detail.property.wifiPassword === "pine-cone-42" && detail.property.parkingNotes === "Gravel pad, not the lawn" && detail.property.houseNotes === "Back door sticks");
  check("a cleaner can't see another cleaner's job (or its Wi-Fi)", (await call(benT, "GET", `/api/cleaner/jobs/${annJob}`)).status === 404);
  check("cleaners can't read properties directly", (await call(annT, "GET", `/api/properties/${p.id}`)).status === 403);

  // ---- Messages both ways ----
  await call(annT, "POST", `/api/cleaner/jobs/${annJob}/issues`, { body: "Out of dish soap" });
  check("the cleaner's message shows on the dashboard list", (await call(owner, "GET", "/api/job-issues")).body.some((i: any) => i.body === "Out of dish soap" && !i.fromOffice));
  const reply = await call(owner, "POST", `/api/jobs/${annJob}/messages`, { body: "Spare soap under the sink" });
  check("the office can reply on the job", reply.status === 201 && reply.body.fromOffice === true && reply.body.seenAt === null);
  check("an empty reply is refused", (await call(owner, "POST", `/api/jobs/${annJob}/messages`, { body: "  " })).status === 400);
  check("replying to a missing job is 404", (await call(owner, "POST", "/api/jobs/999999/messages", { body: "Hi" })).status === 404);
  check("the office's reply never shows as an open cleaner message", !(await call(owner, "GET", "/api/job-issues")).body.some((i: any) => i.fromOffice));
  check("cleaners can't post office replies", (await call(annT, "POST", `/api/jobs/${annJob}/messages`, { body: "Sneaky" })).status === 403);
  let list = (await call(annT, "GET", "/api/cleaner/jobs")).body.jobs;
  check("the cleaner's job list shows one unread message", list.find((j: any) => j.id === annJob).unreadMessages === 1);
  detail = (await call(annT, "GET", `/api/cleaner/jobs/${annJob}`)).body;
  check("the reply shows in the cleaner's thread, from the office", detail.issues.some((i: any) => i.fromOffice && i.body === "Spare soap under the sink" && i.author));
  list = (await call(annT, "GET", "/api/cleaner/jobs")).body.jobs;
  check("opening the job marks it read", list.find((j: any) => j.id === annJob).unreadMessages === 0);
  const act = (await call(owner, "GET", `/api/jobs/${annJob}/cleaner-activity`)).body;
  check("the office sees when the cleaner read it", act.hasCleaner === true && act.issues.find((i: any) => i.fromOffice).seenAt !== null);
  check("a job with nobody on it says so", (await call(owner, "GET", `/api/jobs/${loneJob}/cleaner-activity`)).body.hasCleaner === false);
  const officeMsg = act.issues.find((i: any) => i.fromOffice).id;
  check("an office reply can't be 'reopened' as a cleaner message", (await call(owner, "PATCH", `/api/job-issues/${officeMsg}`, { resolved: false })).status === 404);

  // ---- Checklist rooms ----
  const rooms = await call(owner, "PUT", `/api/properties/${p.id}/checklist`, { items: [
    { label: "Take out trash", required: false, section: "" },
    { label: "Wipe counters", required: true, section: "Kitchen" },
    { label: "Run dishwasher", required: false, section: "Kitchen" },
    { label: "Scrub tub", required: false, section: " Main bath " },
  ] });
  check("a property checklist saves with rooms", rooms.status === 200 && rooms.body.map((i: any) => i.section).join("|") === "|Kitchen|Kitchen|Main bath");
  check("room names are limited in length", (await call(owner, "PUT", `/api/properties/${p.id}/checklist`, { items: [{ label: "X", section: "R".repeat(81) }] })).status === 400);
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Task ${i + 1}`, required: false, section: "" }));
  check("a checklist can hold 300 items", (await call(owner, "PUT", `/api/properties/${p.id}/checklist`, { items: many(300) })).body.length === 300);
  const tooMany = await call(owner, "PUT", `/api/properties/${p.id}/checklist`, { items: many(301) });
  check("301 items is refused with a clear message", tooMany.status === 400 && JSON.stringify(tooMany.body).includes("300 items or fewer"));
  await call(owner, "PUT", `/api/properties/${p.id}/checklist`, { items: [
    { label: "Take out trash", required: false, section: "" }, { label: "Wipe counters", required: true, section: "Kitchen" },
    { label: "Run dishwasher", required: false, section: "Kitchen" }, { label: "Scrub tub", required: false, section: "Main bath" },
  ] });
  const roomJob = await job(ann, day(2));
  await call(owner, "POST", `/api/properties/${p.id}/checklist/apply`);
  const jobList = (await call(owner, "GET", `/api/jobs/${roomJob}/checklist`)).body;
  check("upcoming jobs copy the rooms, in order", jobList.map((i: any) => `${i.section}:${i.label}`).join("|") === ":Take out trash|Kitchen:Wipe counters|Kitchen:Run dishwasher|Main bath:Scrub tub");
  const added = await call(owner, "POST", "/api/checklist-items", { jobId: roomJob, label: "Restock coffee", isCompleted: false, sortOrder: 3, section: "Kitchen" });
  check("the office can add a task to a room on one job", added.status === 201 && added.body.section === "Kitchen");
  const cleanerItems = (await call(annT, "GET", `/api/cleaner/jobs/${roomJob}`)).body.checklistItems;
  check("the cleaner gets each task's room", cleanerItems.filter((i: any) => i.section === "Kitchen").length === 3 && cleanerItems.some((i: any) => i.section === "Main bath"));

  // ---- Assigning a cleaner shows on the Stays calendar ----
  const stayId = await db.insertId("INSERT INTO stays (property_id, guest_name, guest_count, platform, check_in_date, check_out_date, status, created_at) VALUES (?,?,?,?,?,?,?,?)", p.id, "Guest", 2, "airbnb", day(8), day(10), "confirmed", now);
  const stayJob = await db.insertId(`INSERT INTO jobs (property_id, customer_id, job_type, scheduled_date, scheduled_time, duration_minutes, status, price, rate_type, stay_id) VALUES (?,?,?,?,?,?,?,?,?,?)`, p.id, p.customer_id, "turnover", day(10), "10:00", 120, "scheduled", 200, "standard", stayId);
  check("a stay's job starts with no cleaner", (await call(owner, "GET", "/api/stay-jobs")).body.find((j: any) => j.jobId === stayJob).cleaner === null);
  await call(owner, "PATCH", `/api/jobs/${stayJob}`, { assignedStaffId: ann });
  check("assigning staff shows on the stay's tag", (await call(owner, "GET", "/api/stay-jobs")).body.find((j: any) => j.jobId === stayJob).cleaner === "Ann Cleaner");
  await call(owner, "PUT", `/api/jobs/${stayJob}/subcontractor`, { subcontractorId: ben, pay: 80 });
  check("adding a subcontractor shows too", (await call(owner, "GET", "/api/stay-jobs")).body.find((j: any) => j.jobId === stayJob).cleaner === "Ann Cleaner + Ben Sub (sub)");

  // ---- A job always keeps a real date; canceled jobs can be deleted ----
  check("a job can't be saved with a blank date", (await call(owner, "PATCH", `/api/jobs/${stayJob}`, { scheduledDate: "" })).status === 400);
  check("or a made-up date", (await call(owner, "PATCH", `/api/jobs/${stayJob}`, { scheduledDate: "2026-02-30" })).status === 400);
  check("or a blank time", (await call(owner, "PATCH", `/api/jobs/${stayJob}`, { scheduledTime: "" })).status === 400);
  check("a real date still saves", (await call(owner, "PATCH", `/api/jobs/${stayJob}`, { scheduledDate: day(10), scheduledTime: "10:30" })).status === 200);
  check("a new job needs a date too", (await call(owner, "POST", "/api/jobs", { propertyId: p.id, customerId: p.customer_id, jobType: "turnover", scheduledDate: "", scheduledTime: "10:00", durationMinutes: 60, status: "scheduled", price: 100, rateType: "custom" })).status === 400);
  const doomed = await job(ann, day(12), "canceled");
  await db.run("UPDATE jobs SET scheduled_date='' WHERE id=?", doomed);
  check("the office job list still loads with an old blank-date job", (await call(owner, "GET", "/api/jobs")).status === 200);
  check("a canceled job can be deleted", (await call(owner, "DELETE", `/api/jobs/${doomed}`)).status === 204 && !(await db.get("SELECT 1 FROM jobs WHERE id=?", doomed)));

  // ---- Cleaner colors on the Stays tag ----
  const tagOf = async () => (await call(owner, "GET", "/api/stay-jobs")).body.find((j: any) => j.jobId === stayJob);
  check("the tag uses the staff member's color", (await tagOf()).color === "#123456");
  await call(owner, "PUT", `/api/jobs/${stayJob}/subcontractor`, { subcontractorId: null });
  await call(owner, "PATCH", `/api/jobs/${stayJob}`, { assignedStaffId: null });
  await call(owner, "PUT", `/api/jobs/${stayJob}/subcontractor`, { subcontractorId: ben, pay: 80 });
  check("a subcontractor with no color gives no color", (await tagOf()).color === null);
  const benRow = (await call(owner, "GET", "/api/subcontractors")).body.find((x: any) => x.id === ben);
  check("subcontractors start with no color", benRow.colorTag === null);
  const benBody = { name: "Ben Sub", payType: "per_job" };
  check("a bad color is refused", (await call(owner, "PATCH", `/api/subcontractors/${ben}`, { ...benBody, colorTag: "red; x" })).status === 400);
  check("a subcontractor can get a color", (await call(owner, "PATCH", `/api/subcontractors/${ben}`, { ...benBody, colorTag: "#c026d3" })).body.colorTag === "#c026d3");
  check("the tag uses the subcontractor's color", (await tagOf()).color === "#c026d3");
  check("saving without a color keeps it", (await call(owner, "PATCH", `/api/subcontractors/${ben}`, benBody)).body.colorTag === "#c026d3");
  check("the color can be cleared", (await call(owner, "PATCH", `/api/subcontractors/${ben}`, { ...benBody, colorTag: null })).body.colorTag === null);

  // ---- Time on site ----
  await call(annT, "POST", `/api/cleaner/jobs/${annJob}/start`);
  const sumJob = (await call(annT, "GET", "/api/cleaner/jobs")).body.jobs.find((j: any) => j.id === annJob);
  check("the job list carries the start time", typeof sumJob.startedAt === "string" && sumJob.completedAt === null);
  check("cleaners don't get the time estimate", !("durationMinutes" in sumJob) && !("durationMinutes" in (await call(annT, "GET", `/api/cleaner/jobs/${annJob}`)).body));

  // ---- Time off ----
  check("time off needs dates", (await call(annT, "POST", "/api/cleaner/time-off", { startDate: "", endDate: "" })).status === 400);
  check("time off can't start in the past", (await call(annT, "POST", "/api/cleaner/time-off", { startDate: day(-2), endDate: day(1) })).status === 400);
  check("the last day can't be before the first", (await call(annT, "POST", "/api/cleaner/time-off", { startDate: day(4), endDate: day(3) })).status === 400);
  check("a made-up date is refused", (await call(annT, "POST", "/api/cleaner/time-off", { startDate: "2027-02-30", endDate: "2027-03-01" })).status === 400);
  check("very long stretches are refused", (await call(annT, "POST", "/api/cleaner/time-off", { startDate: day(1), endDate: day(200) })).status === 400);
  const off = await call(annT, "POST", "/api/cleaner/time-off", { startDate: day(4), endDate: day(6), note: "Family visit" });
  check("a cleaner adds time off and is told about their jobs those days", off.status === 201 && off.body.note === "Family visit" && off.body.jobs.length === 1 && off.body.jobs[0].id === annLater);
  await call(benT, "POST", "/api/cleaner/time-off", { startDate: day(6), endDate: day(6) });
  const annList = (await call(annT, "GET", "/api/cleaner/time-off")).body;
  check("each cleaner sees only their own time off", annList.length === 1 && annList[0].id === off.body.id);
  const officeList = (await call(owner, "GET", `/api/time-off?from=${day(0)}&to=${day(30)}`)).body;
  check("the office sees everyone's, with names", officeList.length === 2 && officeList.some((t: any) => t.name === "Ann Cleaner" && t.staffId === ann) && officeList.some((t: any) => t.name === "Ben Sub" && t.subcontractorId === ben));
  check("the office range filter works", (await call(owner, "GET", `/api/time-off?from=${day(10)}&to=${day(30)}`)).body.length === 0);
  const benOff = officeList.find((t: any) => t.subcontractorId === ben).id;
  check("a cleaner can't remove someone else's time off", (await call(annT, "DELETE", `/api/cleaner/time-off/${benOff}`)).status === 404);
  check("cleaners can't read the office time-off list", (await call(annT, "GET", "/api/time-off")).status === 403);
  check("a cleaner removes their own", (await call(annT, "DELETE", `/api/cleaner/time-off/${off.body.id}`)).status === 204 && (await call(annT, "GET", "/api/cleaner/time-off")).body.length === 0);
  check("the office can remove one too", (await call(owner, "DELETE", `/api/time-off/${benOff}`)).status === 204);
  check("time off needs sign-in", (await call("", "GET", "/api/cleaner/time-off")).status === 401);

  console.log(`${count} cleaner-portal checks passed.`);
} finally {
  server.close();
  await testDb.stop();
}
