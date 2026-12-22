import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import express from "express";
import { startTestDatabase } from "./pg";
import { errorHandler } from "../server/errors";

// Disposable database and photo folder: the Dec 13 request list. What cleaners see (no customer
// notes, special guest times only, listing link, inspection grade), checklist timing, inspection,
// owner-only invoicing, the job-completed email, shared deep cleaning, and template rooms.
mkdirSync("tests/.data", { recursive: true });
process.env.PHOTO_DIR = "tests/.data/request-list-photos";
rmSync(process.env.PHOTO_DIR, { recursive: true, force: true });
process.env.AUTH_SETUP_TOKEN_HASH = createHash("sha256").update("request-list-setup").digest("hex");
process.env.RESEND_API_KEY = "re_offline_test"; process.env.INVOICE_FROM_EMAIL = "office@example.test"; process.env.PUBLIC_APP_URL = "https://app.example.test";
const testDb = await startTestDatabase();
const { registerRoutes } = await import("../server/routes");
const { db } = await import("../server/db");
const { billingProviders } = await import("../server/billing");
const { templateChecklist } = await import("../shared/checklist");
const emails: any[] = [];
billingProviders.sendEmail = async (payload: string) => { emails.push(JSON.parse(payload)); return new Response("{}", { status: 200 }); };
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
async function call(token: string, method: string, path: string, body?: any, headers: Record<string, string> = {}) {
  const raw = body instanceof Buffer;
  const r = await fetch(base + path, { method, headers: { ...(body === undefined || raw ? {} : { "Content-Type": "application/json" }), ...headers, Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
const auth = async (action: string, body: any) => (await fetch(`${base}/api/auth/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
const day = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const jpeg = readFileSync("tests/fixtures/tiny.jpg");

try {
  const owner = (await auth("setup", { email: "owner@example.test", password: "Owner-test-only-123", setupToken: "request-list-setup" })).token;
  const [p, half, full] = await db.all("SELECT id, customer_id FROM properties ORDER BY id LIMIT 3");
  const ann = await db.insertId("INSERT INTO staff (name, role, email, phone, color_tag, active) VALUES (?,?,?,?,?,1)", "Ann Cleaner", "cleaner", "ann@example.test", "555-0101", "#123456");
  const ivy = await db.insertId("INSERT INTO staff (name, role, email, phone, color_tag, active) VALUES (?,?,?,?,?,1)", "Ivy Inspector", "inspector", "ivy@example.test", "555-0103", "#abcdef");
  await call(owner, "POST", "/api/team/cleaners", { email: "ann@example.test", password: "Cleaner-test-only-123", staffId: ann });
  const a = (await auth("login", { email: "ann@example.test", password: "Cleaner-test-only-123" })).token as string;

  // ---- a stay's turnover, with special guest times ----
  const stay = await call(owner, "POST", "/api/stays", { propertyId: p.id, guestName: "Private Guest", checkInDate: day(-2), checkOutDate: day(0), checkOutTime: "11:30" });
  check("a stay can be saved", stay.status === 201);
  const jobId = Number((await db.get("SELECT id FROM jobs WHERE stay_id=?", stay.body.id))!.id);
  await call(owner, "PATCH", `/api/jobs/${jobId}`, { assignedStaffId: ann, customerNotes: "Customer-only note", internalNotes: "Internal only" });
  let j = (await call(a, "GET", `/api/cleaner/jobs/${jobId}`)).body;
  check("cleaners don't get customer-visible notes", j.notes === undefined && !JSON.stringify(j).includes("Customer-only note") && !JSON.stringify(j).includes("Internal only"));
  check("a late check-out time shows; no guest names", j.timeline.checkOut === "11:30" && j.timeline.earlyCheckIn === null && !JSON.stringify(j).includes("Private Guest"));
  await call(owner, "POST", "/api/stays", { propertyId: p.id, guestName: "Next Guest", checkInDate: day(0), checkOutDate: day(3) });
  j = (await call(a, "GET", `/api/cleaner/jobs/${jobId}`)).body;
  check("a normal check-in time stays hidden", j.timeline.earlyCheckIn === null);
  const next = (await db.get("SELECT id FROM stays WHERE guest_name='Next Guest'"))!.id;
  check("a bad early check-in time is refused", (await call(owner, "PATCH", `/api/stays/${next}`, { checkInTime: "1pm" })).status === 400);
  await call(owner, "PATCH", `/api/stays/${next}`, { checkInTime: "13:00" });
  j = (await call(a, "GET", `/api/cleaner/jobs/${jobId}`)).body;
  check("an early check-in that day shows as a time only", j.timeline.earlyCheckIn === "13:00" && !JSON.stringify(j).includes("Next Guest"));

  // ---- listing link ----
  check("a listing link must be https", (await call(owner, "PATCH", `/api/properties/${p.id}`, { listingUrl: "javascript:alert(1)" })).status === 400);
  await call(owner, "PATCH", `/api/properties/${p.id}`, { listingUrl: "https://www.airbnb.com/rooms/1" });
  j = (await call(a, "GET", `/api/cleaner/jobs/${jobId}`)).body;
  check("cleaners get the listing link", j.property.listingUrl === "https://www.airbnb.com/rooms/1");
  const saveLink = async (listingUrl: string | null) => call(owner, "PATCH", `/api/properties/${p.id}`, { listingUrl });
  check("a link pasted without https:// gets it added", (await saveLink("www.airbnb.com/rooms/22")).body.listingUrl === "https://www.airbnb.com/rooms/22");
  check("http:// is refused", (await saveLink("http://www.airbnb.com/rooms/1")).status === 400);
  check("a made-up address with no dot is refused", (await saveLink("https://airbnb")).status === 400);
  check("spaces are refused", (await saveLink("https://www.airbnb.com/rooms 1")).status === 400);
  check("the link can be cleared", (await saveLink("")).status === 200 && (await saveLink(null)).status === 200);
  await saveLink("https://www.airbnb.com/rooms/1");

  // ---- checklist timing ----
  const [i1, i2] = j.checklistItems;
  check("the job has a checklist", !!i1 && !!i2);
  check("not started before anything is ticked", j.startedAt === null);
  j = (await call(a, "PATCH", `/api/cleaner/jobs/${jobId}/checklist/${i1.id}`, { isCompleted: true })).body;
  check("the first tick starts the clock", !!j.startedAt && j.status === "in_progress");
  let row = (await db.get("SELECT completed_at, completed_by FROM service_checklists WHERE id=?", i1.id))!;
  check("each tick records who and when", row.completed_by === "ann@example.test" && !!row.completed_at);
  await call(a, "PATCH", `/api/cleaner/jobs/${jobId}/checklist/${i1.id}`, { isCompleted: false });
  row = (await db.get("SELECT completed_at, completed_by FROM service_checklists WHERE id=?", i1.id))!;
  check("unticking clears who and when", row.completed_by === null && row.completed_at === null);
  await call(a, "PATCH", `/api/cleaner/jobs/${jobId}/checklist/${i1.id}`, { isCompleted: true });
  const officeTick = await call(owner, "PATCH", `/api/checklist-items/${i2.id}`, { isCompleted: true, completedBy: "someone-else" });
  check("an office tick is stamped with the office user, not the form", officeTick.body.completedBy === "owner@example.test" && !!officeTick.body.completedAt);
  const list = (await call(owner, "GET", `/api/jobs/${jobId}/checklist`)).body;
  check("the office sees who ticked what", list.find((x: any) => x.id === i1.id).completedBy === "ann@example.test");

  // ---- inspection ----
  check("cleaners can't change checklist items from the office route", (await call(a, "PATCH", `/api/checklist-items/${i1.id}`, { inspectionPassed: 1 })).status === 403);
  check("inspection takes pass or fail only", (await call(owner, "PATCH", `/api/checklist-items/${i1.id}`, { inspectionPassed: 5 })).status === 400);
  const passed = await call(owner, "PATCH", `/api/checklist-items/${i1.id}`, { inspectionPassed: 1 });
  check("the office marks an item passed, stamped", passed.body.inspectionPassed === 1 && passed.body.inspectedBy === "owner@example.test");
  await call(owner, "PATCH", `/api/checklist-items/${i2.id}`, { inspectionPassed: 0 });
  j = (await call(a, "GET", `/api/cleaner/jobs/${jobId}`)).body;
  check("the cleaner sees their grade", j.inspection?.percent === 50 && j.inspection.passed === 1 && j.inspection.inspected === 2);
  check("the grade has no inspector details", !JSON.stringify(j.inspection).includes("owner@") && j.checklistItems[0].inspectedBy === undefined);
  await call(owner, "PATCH", `/api/checklist-items/${i2.id}`, { inspectionPassed: null });
  j = (await call(a, "GET", `/api/cleaner/jobs/${jobId}`)).body;
  check("clearing an inspection takes it out of the grade", j.inspection?.percent === 100 && j.inspection.inspected === 1);
  const insp = await call(owner, "PATCH", `/api/jobs/${jobId}`, { inspectorStaffId: ivy });
  check("an inspector can be put on a job", insp.status === 200 && insp.body.inspectorStaffId === ivy);
  check("the inspector role saves", (await call(owner, "PATCH", `/api/staff/${ivy}`, { role: "inspector" })).status === 200);

  // ---- inspection photos are the office's ----
  const ip = await call(owner, "POST", `/api/jobs/${jobId}/photos?section=inspection&name=insp.jpg`, jpeg, { "Content-Type": "image/jpeg" });
  check("the office adds an inspection photo", ip.status === 201 && ip.body.section === "inspection");
  check("non-JPEG inspection photos are refused", (await call(owner, "POST", `/api/jobs/${jobId}/photos?section=inspection&name=x.jpg`, Buffer.from("not a jpeg"), { "Content-Type": "image/jpeg" })).status === 400);
  check("cleaners can't add inspection photos", (await call(a, "POST", `/api/cleaner/jobs/${jobId}/photos?section=inspection&name=i.jpg`, jpeg, { "Content-Type": "image/jpeg" })).status === 403);
  check("cleaners don't see inspection photos", !(await call(a, "GET", `/api/cleaner/jobs/${jobId}/photos`)).body.some((x: any) => x.section === "inspection"));
  check("or open one by id", (await call(a, "GET", `/api/cleaner/job-photos/${ip.body.id}/file`)).status === 404);

  // ---- completing emails the office once ----
  await db.run("UPDATE app_settings SET business_email='owner-inbox@example.test', notify_job_completed=1");
  await call(a, "POST", `/api/cleaner/jobs/${jobId}/photos?section=final_walkthrough&name=f.jpg`, jpeg, { "Content-Type": "image/jpeg" });
  const done = await call(a, "POST", `/api/cleaner/jobs/${jobId}/complete`);
  check("the cleaner completes the job", done.status === 200 && done.body.status === "completed");
  check("the office gets one email", emails.length === 1 && emails[0].to === "owner-inbox@example.test" && emails[0].subject.startsWith("Job done:"));
  check("the email has no prices", !emails[0].html.includes("$"));
  await call(a, "POST", `/api/cleaner/jobs/${jobId}/complete`);
  check("completing again doesn't email again", emails.length === 1);
  check("the switch saves", (await call(owner, "PATCH", "/api/settings", { notifyJobCompleted: false })).body.notifyJobCompleted === false);
  const quiet = await db.insertId(`INSERT INTO jobs (property_id, customer_id, job_type, scheduled_date, scheduled_time, duration_minutes, assigned_staff_id, status, price, rate_type)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, half.id, half.customer_id, "turnover", day(0), "10:00", 120, ann, "scheduled", 200, "custom");
  await db.run("DELETE FROM service_checklists WHERE job_id=?", quiet);
  await call(a, "POST", `/api/cleaner/jobs/${quiet}/photos?section=final_walkthrough&name=f.jpg`, jpeg, { "Content-Type": "image/jpeg" });
  check("with the switch off, completing sends nothing", (await call(a, "POST", `/api/cleaner/jobs/${quiet}/complete`)).status === 200 && emails.length === 1);

  // ---- invoicing stays with the office ----
  check("cleaners can't generate an invoice", (await call(a, "POST", `/api/invoices/generate-from-job/${jobId}`, {})).status === 403);
  await call(owner, "PATCH", `/api/jobs/${jobId}`, { price: 250 });
  const inv = await call(owner, "POST", `/api/invoices/generate-from-job/${jobId}`, {});
  check("the office generates an invoice from the stay's job", inv.status === 201 && !!inv.body.id);
  check("cleaners can't list invoices", (await call(a, "GET", "/api/invoices")).status === 403);
  j = (await call(a, "GET", `/api/cleaner/jobs/${jobId}`)).body;
  const seen = JSON.stringify(j);
  check("the cleaner's job shows no invoice or price", j.price === undefined && !seen.includes(String(inv.body.invoiceNumber)) && !/"(price|amount|invoiceId|invoiceNumber|balanceDue|rateType)"/.test(seen));

  // ---- deep cleaning shared between listings of the same house ----
  await call(owner, "PATCH", `/api/properties/${half.id}`, { linkGroup: "151 Pinnacle" });
  await call(owner, "PATCH", `/api/properties/${full.id}`, { linkGroup: " 151 pinnacle " });
  await call(owner, "POST", `/api/properties/${half.id}/upkeep`, { tasks: ["vents"], doneOn: day(0) });
  const fullUp = (await call(owner, "GET", `/api/properties/${full.id}/upkeep`)).body;
  check("a task done at one listing counts at the other", fullUp.history.some((h: any) => h.task === "vents" && h.note.startsWith("Done at")));
  const original = (await db.get("SELECT id FROM upkeep_log WHERE property_id=? AND task='vents'", half.id))!.id;
  await call(owner, "DELETE", `/api/upkeep-log/${original}`);
  check("removing the original removes the copy", !(await db.get("SELECT 1 FROM upkeep_log WHERE property_id=? AND task='vents'", full.id)));
  await call(owner, "POST", `/api/properties/${p.id}/upkeep`, { tasks: ["vents"], doneOn: day(0) });
  check("unlinked houses don't share", !(await db.get("SELECT 1 FROM upkeep_log WHERE property_id=? AND task='vents'", full.id)));
  const halfJob = await db.insertId(`INSERT INTO jobs (property_id, customer_id, job_type, scheduled_date, scheduled_time, duration_minutes, assigned_staff_id, status, price, rate_type)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, half.id, half.customer_id, "turnover", day(1), "10:00", 120, ann, "scheduled", 200, "custom");
  await call(a, "POST", `/api/cleaner/jobs/${halfJob}/upkeep`, { task: "vents", done: true });
  check("a cleaner's tick is shared too", !!(await db.get("SELECT 1 FROM upkeep_log WHERE property_id=? AND task='vents'", full.id)));
  await call(a, "POST", `/api/cleaner/jobs/${halfJob}/upkeep`, { task: "vents", done: false });
  check("and unticking takes the copy back", !(await db.get("SELECT 1 FROM upkeep_log WHERE property_id=? AND task='vents'", full.id)));

  // ---- job templates with rooms ----
  check("old string templates still read", templateChecklist('["Mop"," "]').length === 1 && templateChecklist('["Mop"]')[0].section === "");
  check("bad template JSON reads as empty", templateChecklist("{oops").length === 0);
  const tpl = await call(owner, "POST", "/api/job-templates", { name: "Standard Departure Clean", jobType: "turnover", defaultDurationMinutes: 180, defaultPrice: 0,
    defaultChecklist: JSON.stringify([{ label: "Clean the sink", section: "Kitchen" }, { label: "Lock up", section: "" }]) });
  check("a template with rooms saves", tpl.status === 201);
  await db.run("DELETE FROM property_checklist_items WHERE property_id=?", full.id);
  const made = await call(owner, "POST", "/api/jobs", { propertyId: full.id, customerId: full.customer_id, jobTemplateId: tpl.body.id, jobType: "turnover",
    scheduledDate: day(4), scheduledTime: "10:00", durationMinutes: 180, price: 0, status: "scheduled", rateType: "custom" });
  const items = (await call(owner, "GET", `/api/jobs/${made.body.id}/checklist`)).body;
  check("a job from the template gets its rooms", items.length === 2 && items[0].section === "Kitchen" && items[1].section === "");
  check("making a template doesn't touch existing invoices", (await call(owner, "GET", `/api/invoices/${inv.body.id}`)).body.total === inv.body.total);


  // ---- the job's own inspection list ----
  const ij = await db.insertId(`INSERT INTO jobs (property_id, customer_id, job_type, scheduled_date, scheduled_time, duration_minutes, assigned_staff_id, status, price, rate_type)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, half.id, half.customer_id, "turnover", day(2), "10:00", 120, ann, "scheduled", 200, "custom");
  await db.run("DELETE FROM service_checklists WHERE job_id=?", ij);
  await db.run("INSERT INTO service_checklists (job_id,label,is_completed,sort_order,required,section) VALUES (?,?,0,0,1,'')", ij, "Mop floors");
  const cover = await call(owner, "POST", "/api/checklist-items", { jobId: ij, label: "Hot tub cover locked", isCompleted: false, sortOrder: 1, inspectionOnly: true, required: true });
  check("the office adds an inspection-only item", cover.status === 201 && cover.body.inspectionOnly === true);
  j = (await call(a, "GET", `/api/cleaner/jobs/${ij}`)).body;
  check("cleaners don't see inspection items", j.checklistItems.length === 1 && j.checklistItems[0].label === "Mop floors" && !JSON.stringify(j).includes("Hot tub cover"));
  check("they don't count in the cleaner's progress", j.checklist.total === 1);
  check("a cleaner can't tick an inspection item", (await call(a, "PATCH", `/api/cleaner/jobs/${ij}/checklist/${cover.body.id}`, { isCompleted: true })).status === 404);
  const mop = j.checklistItems[0].id;
  await call(a, "PATCH", `/api/cleaner/jobs/${ij}/checklist/${mop}`, { isCompleted: true });
  await call(a, "POST", `/api/cleaner/jobs/${ij}/photos?section=final_walkthrough&name=f.jpg`, jpeg, { "Content-Type": "image/jpeg" });
  check("a required inspection item doesn't block the cleaner finishing", (await call(a, "POST", `/api/cleaner/jobs/${ij}/complete`)).status === 200);
  await call(owner, "PATCH", `/api/checklist-items/${cover.body.id}`, { inspectionPassed: 0 });
  await call(owner, "PATCH", `/api/checklist-items/${mop}`, { inspectionPassed: 1 });
  j = (await call(a, "GET", `/api/cleaner/jobs/${ij}`)).body;
  check("inspection items count in the grade", j.inspection.percent === 50 && j.inspection.inspected === 2);
  const nextJob = await db.insertId(`INSERT INTO jobs (property_id, customer_id, job_type, scheduled_date, scheduled_time, duration_minutes, assigned_staff_id, status, price, rate_type)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, half.id, half.customer_id, "turnover", day(9), "10:00", 120, ann, "scheduled", 200, "custom");
  const copied = await call(owner, "POST", `/api/inspections/${nextJob}/copy-last`, {});
  const nextItems = (await call(owner, "GET", `/api/jobs/${nextJob}/checklist`)).body.filter((x: any) => x.inspectionOnly);
  check("the next job copies the house's last inspection list, fresh", copied.body.added === 1 && nextItems.length === 1 && nextItems[0].label === "Hot tub cover locked" && nextItems[0].inspectionPassed === null);
  check("copying again adds nothing", (await call(owner, "POST", `/api/inspections/${nextJob}/copy-last`, {})).body.added === 0);
  check("a house with no inspection list says so", (await call(owner, "POST", `/api/inspections/${made.body.id}/copy-last`, {})).status === 404);
  check("cleaners can't copy inspection lists", (await call(a, "POST", `/api/inspections/${nextJob}/copy-last`, {})).status === 403);

  // ---- feature requests ----
  const fr = await call(owner, "POST", "/api/feature-requests", { title: " Show the gate code ", details: "On the job page" });
  check("the office adds a feature request", fr.status === 201 && fr.body.title === "Show the gate code" && fr.body.status === "new" && fr.body.createdBy === "owner@example.test");
  check("a request needs a title", (await call(owner, "POST", "/api/feature-requests", { title: "  " })).status === 400);
  const frDone = await call(owner, "PATCH", `/api/feature-requests/${fr.body.id}`, { status: "done", answer: "Added" });
  check("marking it done keeps the rest", frDone.body.status === "done" && frDone.body.answer === "Added" && frDone.body.details === "On the job page");
  check("an unknown status is refused", (await call(owner, "PATCH", `/api/feature-requests/${fr.body.id}`, { status: "maybe" })).status === 400);
  check("it's on the list", (await call(owner, "GET", "/api/feature-requests")).body.some((x: any) => x.id === fr.body.id && x.answer === "Added"));
  check("cleaners can't see or add requests", (await call(a, "GET", "/api/feature-requests")).status === 403 && (await call(a, "POST", "/api/feature-requests", { title: "x" })).status === 403);
  check("a request can be removed, once", (await call(owner, "DELETE", `/api/feature-requests/${fr.body.id}`)).status === 204 && (await call(owner, "DELETE", `/api/feature-requests/${fr.body.id}`)).status === 404);

  // ---- early check-in on the schedule ----
  const { earlyCheckIn } = await import("../shared/early-check-in");
  const jb = { propertyId: 1, scheduledDate: "2026-12-20", scheduledTime: "11:00", durationMinutes: 180 };
  const st = (o: any) => ({ propertyId: 1, checkInDate: "2026-12-20", checkInTime: "13:00", status: "confirmed", ...o });
  check("a clean running past an early check-in is flagged", earlyCheckIn(jb, [st({})])?.overlaps === true && earlyCheckIn(jb, [st({})])?.time === "13:00");
  check("a clean that ends in time isn't", earlyCheckIn({ ...jb, durationMinutes: 120 }, [st({})])?.overlaps === false);
  check("no early check-in, nothing shown", earlyCheckIn(jb, [st({ checkInTime: null })]) === null);
  check("other houses, days and canceled stays don't count", earlyCheckIn(jb, [st({ propertyId: 2 }), st({ checkInDate: "2026-12-21" }), st({ status: "canceled" })]) === null);
  check("the earliest arrival wins", earlyCheckIn(jb, [st({ checkInTime: "15:00" }), st({ checkInTime: "12:30" })])?.time === "12:30");
  console.log(`${count} request-list checks passed.`);
} finally {
  server.close();
  await testDb.stop();
  rmSync(process.env.PHOTO_DIR!, { recursive: true, force: true });
}
