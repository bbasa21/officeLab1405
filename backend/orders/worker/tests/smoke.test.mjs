import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workerSource = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const adminSource = await readFile(new URL("../../../admin/admin.js", import.meta.url), "utf8");
const siteSource = await readFile(new URL("../../../../script.js", import.meta.url), "utf8");
const schema = await readFile(new URL("../../schema.sql", import.meta.url), "utf8");
const counterMigration = await readFile(new URL("../../migrations/004_order_submission.sql", import.meta.url), "utf8");

test("Worker, admin UI and website scripts parse", () => {
  assert.doesNotThrow(() => new Function(workerSource.replace("export default {", "const worker = {")));
  assert.doesNotThrow(() => new Function(adminSource));
  assert.doesNotThrow(() => new Function(siteSource));
});

test("mobile normalization accepts Iranian digits and +98", () => {
  const start = workerSource.indexOf("function normalizePhone(");
  const end = workerSource.indexOf("function safeFileName(", start);
  assert.ok(start >= 0 && end > start, "normalizePhone function must exist");
  const normalizePhone = new Function(workerSource.slice(start, end) + "\nreturn normalizePhone;")();
  assert.equal(normalizePhone("09123456789"), "09123456789");
  assert.equal(normalizePhone("۰۹۱۲۳۴۵۶۷۸۹"), "09123456789");
  assert.equal(normalizePhone("٠٩١٢٣٤٥٦٧٨٩"), "09123456789");
  assert.equal(normalizePhone("+989123456789"), "09123456789");
  assert.equal(normalizePhone("12345"), "");
});

test("database requires a rejection reason and starts order codes at OL-10025", () => {
  assert.match(schema, /status = 'rejected'[\s\S]*length\(trim\(rejection_reason\)\) > 0/);
  assert.match(counterMigration, /VALUES\s*\('orders',\s*10025\)/);
  assert.match(counterMigration, /public_order_attempts/);
});

test("public and admin order workflows are present", () => {
  for (const route of [
    "/api/public/orders", "/api/admin/orders", "/decision",
    "/status", "/api/admin/devices", "downloadOrderFile"
  ]) assert.ok(workerSource.includes(route), "missing route marker " + route);
  assert.ok(adminSource.includes("/api/admin/sms/"));
  assert.ok(adminSource.includes("rejectionReason"));
});

test("website order form stays disabled until the Worker origin is configured", () => {
  assert.ok(siteSource.includes("REPLACE_WITH_ADMIN_WORKER_DOMAIN"));
  assert.ok(siteSource.includes("submitButton.disabled = !apiReady"));
  assert.ok(siteSource.includes("/api/public/orders"));
});
