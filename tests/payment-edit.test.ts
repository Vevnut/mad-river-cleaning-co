import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { startTestDatabase } from "./pg";
import { errorHandler } from "../server/errors";

// Disposable database: fixing a recorded payment (cash that was really Zelle), and removing one.
process.env.AUTH_SETUP_TOKEN_HASH = createHash("sha256").update("payment-edit-setup").digest("hex");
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
let token = "", count = 0;
async function call(method: string, path: string, body?: any) {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
function check(message: string, ok: boolean) { assert(ok, message); count++; console.log(`PASS ${message}`); }

try {
  check("editing a payment requires sign-in", (await call("PATCH", "/api/payments/1", { method: "zelle" })).status === 401);
  token = (await call("POST", "/api/auth/setup", { email: "pay@example.test", password: "Pay-test-only-12345", setupToken: "payment-edit-setup" })).body.token;
  const customerId = Number((await db.get("SELECT id FROM customers ORDER BY id LIMIT 1"))!.id);
  const make = async (price = 200) => (await call("POST", "/api/invoices", { customerId, issueDate: "2026-11-01", dueDate: "2026-11-15", items: [{ description: "Clean", quantity: 1, unitPrice: price }] })).body;
  const pay = (invoiceId: number, amount: number, method = "cash") => call("POST", "/api/payments", { invoiceId, amount, method, paidDate: "2026-11-20", reference: "", note: "", requestKey: randomUUID() });

  const inv = await make();
  const p = (await pay(inv.id, 200)).body;
  check("the invoice is paid in cash", p.method === "cash" && (await call("GET", `/api/invoices/${inv.id}`)).body.status === "paid");
  const edited = await call("PATCH", `/api/payments/${p.id}`, { method: "zelle", reference: "ZL-123" });
  check("cash can be changed to Zelle with a reference", edited.status === 200 && edited.body.method === "zelle" && edited.body.reference === "ZL-123");
  const after = (await call("GET", `/api/invoices/${inv.id}`)).body;
  check("the invoice stays paid and the amount is untouched", after.status === "paid" && after.amountPaid === 200 && edited.body.amount === 200);
  const log = (await call("GET", `/api/invoices/${inv.id}/activity`)).body.find((h: any) => h.activityType === "payment_edited");
  check("the change is noted in the history, from and to", !!log && JSON.parse(log.details).from.method === "cash" && JSON.parse(log.details).to.method === "zelle");
  check("the date can be fixed", (await call("PATCH", `/api/payments/${p.id}`, { paidDate: "2026-11-18" })).body.paidDate === "2026-11-18");
  check("a bad date is refused", (await call("PATCH", `/api/payments/${p.id}`, { paidDate: "2026-02-30" })).status === 400);
  check("an unknown method is refused", (await call("PATCH", `/api/payments/${p.id}`, { method: "bitcoin" })).status === 400);
  // The amount can be fixed too; the invoice's paid total and status follow.
  const lowered = await call("PATCH", `/api/payments/${p.id}`, { amount: 150 });
  let invNow = (await call("GET", `/api/invoices/${inv.id}`)).body;
  check("lowering the amount leaves the invoice part-paid", lowered.status === 200 && lowered.body.amount === 150 && invNow.amountPaid === 150 && invNow.status === "partial" && invNow.balanceDue === 50);
  check("the amount change is in the history", (await call("GET", `/api/invoices/${inv.id}/activity`)).body.some((h: any) => h.activityType === "payment_edited" && JSON.parse(h.details).to.amount === 150 && JSON.parse(h.details).from.amount === 200));
  check("an amount past the invoice total is refused", (await call("PATCH", `/api/payments/${p.id}`, { amount: 250 })).status === 400);
  check("a zero amount is refused", (await call("PATCH", `/api/payments/${p.id}`, { amount: 0 })).status === 400);
  check("more than two decimals is refused", (await call("PATCH", `/api/payments/${p.id}`, { amount: 10.005 })).status === 400);
  await call("PATCH", `/api/payments/${p.id}`, { amount: 200 });
  invNow = (await call("GET", `/api/invoices/${inv.id}`)).body;
  check("raising it back marks the invoice paid again", invNow.amountPaid === 200 && invNow.status === "paid" && !!invNow.paidAt);
  check("a missing payment is 404", (await call("PATCH", "/api/payments/999999", { method: "zelle" })).status === 404);

  const online = await db.insertId("INSERT INTO payments (invoice_id,amount,method,paid_date,provider,provider_transaction_id,status,created_at) VALUES (?,?,?,?,?,?,?,?)", (await make()).id, 50, "card", "2026-11-20", "stripe", "pi_test_1", "succeeded", new Date().toISOString());
  check("online card payments can't be edited", (await call("PATCH", `/api/payments/${online}`, { method: "cash" })).status === 409);

  // Removing one of two payments leaves the invoice part-paid, not unpaid.
  const two = await make(300);
  const first = (await pay(two.id, 100)).body;
  await pay(two.id, 50, "venmo");
  check("removing a payment works", (await call("DELETE", `/api/payments/${first.id}`)).status === 204);
  const left = (await call("GET", `/api/invoices/${two.id}`)).body;
  check("with another payment left, the invoice stays part-paid", left.status === "partial" && left.amountPaid === 50);

  const voided = await make();
  const vp = (await pay(voided.id, 100)).body;
  await db.run("UPDATE invoices SET status='canceled' WHERE id=?", voided.id);
  check("a void invoice's payments can't be edited", (await call("PATCH", `/api/payments/${vp.id}`, { method: "zelle" })).status === 409);
  check("or removed", (await call("DELETE", `/api/payments/${vp.id}`)).status === 409);
  console.log(`${count} payment-edit checks passed.`);
} finally {
  server.close();
  await testDb.stop();
}
