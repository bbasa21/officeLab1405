/**
 * OfficeLab dedicated order/admin Worker.
 * Bindings: DB (D1), ASSETS (admin static assets), FILES (private R2 bucket).
 * Secrets: ADMIN_PASSWORD_HASH, ADMIN_ENROLLMENT_SECRET; optional SMS_IR_API_KEY.
 */
const SESSION_COOKIE = "__Host-ol_session";
const DEVICE_COOKIE = "__Host-ol_device";
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const DEVICE_TTL_SECONDS = 365 * 24 * 60 * 60;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ORDER_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 5;
const STATUS_LABELS = { pending: "در انتظار بررسی", accepted: "تأییدشده", rejected: "ردشده", completed: "تکمیل‌شده", cancelled: "لغوشده" };
const SERVICE_LABELS = { powerpoint: "پاورپوینت", word: "ورد", excel: "اکسل", other: "سایر" };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/") return Response.redirect(new URL("/admin/", request.url), 302);
    if (url.pathname === "/admin" || url.pathname === "/admin/") return serveAsset(request, env, "/index.html");
    if (url.pathname.startsWith("/admin/")) return serveAsset(request, env, url.pathname.slice("/admin".length));

    if (url.pathname === "/api/public/orders") {
      if (request.method === "OPTIONS") return publicPreflight(request, env);
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, publicCors(request, env));
      try { return await createPublicOrder(request, env); }
      catch (error) {
        console.error("OfficeLab public order failed:", error?.name || "Error");
        return json({ error: "order_submission_failed" }, 500, publicCors(request, env));
      }
    }

    if (!url.pathname.startsWith("/api/admin/")) return json({ error: "not_found" }, 404);
    try {
      if (request.method !== "GET" && request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      if (request.method === "POST" && !validOrigin(request, env)) return json({ error: "forbidden" }, 403);
      if (url.pathname === "/api/admin/enroll" && request.method === "POST") return await enroll(request, env);
      if (url.pathname === "/api/admin/login" && request.method === "POST") return await login(request, env);
      if (url.pathname === "/api/admin/session" && request.method === "GET") return await sessionInfo(request, env);
      if (url.pathname === "/api/admin/logout" && request.method === "POST") return await logout(request, env);
      if (url.pathname === "/api/admin/orders" && request.method === "GET") return await listOrders(request, env);
      const detailMatch = url.pathname.match(/^\/api\/admin\/orders\/(OL-[0-9]+)$/);
      if (detailMatch && request.method === "GET") return await getOrderDetail(request, env, detailMatch[1]);
      const decisionMatch = url.pathname.match(/^\/api\/admin\/orders\/(OL-[0-9]+)\/decision$/);
      if (decisionMatch && request.method === "POST") return await decideOrder(request, env, decisionMatch[1]);
      const statusMatch = url.pathname.match(/^\/api\/admin\/orders\/(OL-[0-9]+)\/status$/);
      if (statusMatch && request.method === "POST") return await updateOrderStatus(request, env, statusMatch[1]);
      const smsRetryMatch = url.pathname.match(/^\/api\/admin\/sms\/([a-f0-9-]+)\/retry$/i);
      if (smsRetryMatch && request.method === "POST") return await retrySms(request, env, smsRetryMatch[1]);
      const fileMatch = url.pathname.match(/^\/api\/admin\/files\/([a-f0-9-]+)$/i);
      if (fileMatch && request.method === "GET") return await downloadOrderFile(request, env, fileMatch[1]);
      if (url.pathname === "/api/admin/devices" && request.method === "GET") return await listDevices(request, env);
      const revokeMatch = url.pathname.match(/^\/api\/admin\/devices\/([a-f0-9-]+)\/revoke$/i);
      if (revokeMatch && request.method === "POST") return await revokeDevice(request, env, revokeMatch[1]);
      return json({ error: "not_found" }, 404);
    } catch (error) {
      console.error("OfficeLab admin request failed:", error?.name || "Error");
      return json({ error: "server_error" }, 500);
    }
  },
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(processSmsQueue(env));
  }
};

async function serveAsset(request, env, path) {
  if (!env.ASSETS) return new Response("Admin assets binding is not configured.", { status: 503 });
  const assetUrl = new URL(path, request.url);
  const response = await env.ASSETS.fetch(new Request(assetUrl, request));
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  return new Response(response.body, { status: response.status, headers });
}
function json(data, status = 200, extra = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private",
    "Pragma": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"
  });
  for (const [key, value] of Object.entries(extra)) {
    if (key.toLowerCase() === "set-cookie" && Array.isArray(value)) value.forEach(v => headers.append("Set-Cookie", v));
    else headers.set(key, value);
  }
  return new Response(JSON.stringify(data), { status, headers });
}
function publicCors(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = env.PUBLIC_ORIGIN || "https://bbasa21.github.io";
  return origin === allowed ? { "Access-Control-Allow-Origin": allowed, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" } : {};
}
function publicPreflight(request, env) {
  const headers = publicCors(request, env);
  if (!headers["Access-Control-Allow-Origin"]) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: { ...headers, "Access-Control-Max-Age": "600" } });
}
function validOrigin(request, env) {
  const origin = request.headers.get("Origin");
  const expected = env.ADMIN_ORIGIN || new URL(request.url).origin;
  return !!origin && origin === expected && new URL(expected).protocol === "https:";
}
function cookies(request) {
  const raw = request.headers.get("Cookie") || "";
  return Object.fromEntries(raw.split(";").map(v => v.trim()).filter(Boolean).map(v => {
    const i = v.indexOf("="); return [v.slice(0, i), v.slice(i + 1)];
  }));
}
function cookie(name, value, maxAge) { return name + "=" + value + "; Path=/; Max-Age=" + maxAge + "; Secure; HttpOnly; SameSite=Strict"; }
function clearCookie(name) { return cookie(name, "", 0); }
function randomToken(bytes = 32) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, "0")).join("");
}
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
function fromHex(hex) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw new Error("invalid_hex");
  return Uint8Array.from(hex.match(/../g), b => parseInt(b, 16));
}
function toHex(bytes) { return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join(""); }
async function verifyPassword(password, encoded) {
  const [saltHex, iterationsText, expectedHex] = String(encoded || "").split(":");
  const iterations = Number(iterationsText);
  if (!saltHex || !expectedHex || !Number.isInteger(iterations) || iterations < 200000 || iterations > 1000000) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex), iterations }, key, 256);
  return constantTimeEqual(toHex(bits), expectedHex.toLowerCase());
}
function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function readJson(request, maxBytes = 8192) {
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > maxBytes || !request.body) throw new Error("body_too_large");
  const reader = request.body.getReader(), chunks = []; let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      total += value.byteLength; if (total > maxBytes) { await reader.cancel(); throw new Error("body_too_large"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let data; try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch (_) { throw new Error("invalid_json"); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("invalid_body");
  return data;
}
async function rateLimit(request, env, action) {
  const key = await sha256(action + ":" + (request.headers.get("CF-Connecting-IP") || "unknown"));
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT attempts, window_started_at, blocked_until FROM admin_auth_attempts WHERE bucket_key=?").bind(key).first();
  if (row?.blocked_until > now) return false;
  if (!row || now - row.window_started_at >= 900) {
    await env.DB.prepare("INSERT INTO admin_auth_attempts(bucket_key,attempts,window_started_at,blocked_until) VALUES(?,0,?,NULL) ON CONFLICT(bucket_key) DO UPDATE SET attempts=0,window_started_at=excluded.window_started_at,blocked_until=NULL").bind(key, now).run();
  }
  return true;
}
async function recordFailure(request, env, action) {
  const key = await sha256(action + ":" + (request.headers.get("CF-Connecting-IP") || "unknown"));
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare("INSERT INTO admin_auth_attempts(bucket_key,attempts,window_started_at) VALUES(?,1,?) ON CONFLICT(bucket_key) DO UPDATE SET attempts=attempts+1,blocked_until=CASE WHEN attempts+1>=8 THEN ? ELSE blocked_until END")
    .bind(key, now, now + 900).run();
}
async function recordSuccess(request, env, action) {
  const key = await sha256(action + ":" + (request.headers.get("CF-Connecting-IP") || "unknown"));
  await env.DB.prepare("DELETE FROM admin_auth_attempts WHERE bucket_key=?").bind(key).run();
}
async function checkPassword(password, env) {
  if (typeof password !== "string" || password.length < 12 || password.length > 256) return false;
  return verifyPassword(password, env.ADMIN_PASSWORD_HASH);
}
async function createSession(env, deviceId) {
  const token = randomToken(), id = crypto.randomUUID();
  const expires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  await env.DB.prepare("INSERT INTO admin_sessions(id,device_id,session_token_hash,expires_at) VALUES(?,?,?,?)")
    .bind(id, deviceId, await sha256(token), expires).run();
  return token;
}
async function getSession(request, env) {
  const token = cookies(request)[SESSION_COOKIE]; if (!token || !env.DB) return null;
  return env.DB.prepare("SELECT s.id AS session_id,d.id AS device_id,d.label AS device_label FROM admin_sessions s JOIN admin_devices d ON d.id=s.device_id WHERE s.session_token_hash=? AND s.revoked_at IS NULL AND s.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND d.revoked_at IS NULL")
    .bind(await sha256(token)).first();
}
async function requireAdmin(request, env) {
  const session = await getSession(request, env);
  if (!session) return { response: json({ error: "unauthorized" }, 401, { "Set-Cookie": clearCookie(SESSION_COOKIE) }) };
  await env.DB.prepare("UPDATE admin_devices SET last_seen_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(session.device_id).run();
  return { session };
}
async function enroll(request, env) {
  if (!env.DB || !env.ADMIN_PASSWORD_HASH || !env.ADMIN_ENROLLMENT_SECRET) return json({ error: "not_configured" }, 503);
  if (!(await rateLimit(request, env, "enroll"))) return json({ error: "try_later" }, 429);
  const body = await readJson(request, 4096);
  const passwordOk = await checkPassword(body.password, env);
  const secretOk = typeof body.enrollmentSecret === "string" && body.enrollmentSecret.length >= 32 &&
    constantTimeEqual(await sha256(body.enrollmentSecret), await sha256(env.ADMIN_ENROLLMENT_SECRET));
  if (!passwordOk || !secretOk) { await recordFailure(request, env, "enroll"); return json({ error: "invalid_credentials" }, 401); }
  const label = typeof body.deviceLabel === "string" ? body.deviceLabel.trim().slice(0, 60) : "";
  if (!label) return json({ error: "invalid_device_label" }, 400);
  const deviceKey = randomToken(), deviceId = crypto.randomUUID();
  const inserted = await env.DB.prepare("INSERT INTO admin_devices(id,label,device_key_hash,user_agent_hint) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM admin_devices WHERE revoked_at IS NULL)<2")
    .bind(deviceId, label, await sha256(deviceKey), (request.headers.get("User-Agent") || "").slice(0, 300)).run();
  if (!inserted.meta?.changes) return json({ error: "enrollment_closed" }, 403);
  const sessionToken = await createSession(env, deviceId);
  await recordSuccess(request, env, "enroll");
  return json({ authenticated: true, deviceLabel: label }, 200, { "Set-Cookie": [cookie(DEVICE_COOKIE, deviceKey, DEVICE_TTL_SECONDS), cookie(SESSION_COOKIE, sessionToken, SESSION_TTL_SECONDS)] });
}
async function login(request, env) {
  if (!env.DB || !env.ADMIN_PASSWORD_HASH) return json({ error: "not_configured" }, 503);
  if (!(await rateLimit(request, env, "login"))) return json({ error: "try_later" }, 429);
  const body = await readJson(request, 4096), passwordOk = await checkPassword(body.password, env);
  const deviceKey = cookies(request)[DEVICE_COOKIE];
  const device = deviceKey ? await env.DB.prepare("SELECT id,label FROM admin_devices WHERE device_key_hash=? AND revoked_at IS NULL").bind(await sha256(deviceKey)).first() : null;
  if (!passwordOk || !device) { await recordFailure(request, env, "login"); return json({ error: "invalid_credentials" }, 401); }
  const sessionToken = await createSession(env, device.id);
  await env.DB.prepare("UPDATE admin_devices SET last_seen_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(device.id).run();
  await recordSuccess(request, env, "login");
  return json({ authenticated: true, deviceLabel: device.label }, 200, { "Set-Cookie": cookie(SESSION_COOKIE, sessionToken, SESSION_TTL_SECONDS) });
}
async function sessionInfo(request, env) {
  const session = await getSession(request, env);
  if (!session) return json({ authenticated: false }, 401, { "Set-Cookie": clearCookie(SESSION_COOKIE) });
  await env.DB.prepare("UPDATE admin_sessions SET last_seen_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(session.session_id).run();
  return json({ authenticated: true, deviceLabel: session.device_label });
}
async function logout(request, env) {
  const token = cookies(request)[SESSION_COOKIE];
  if (token) await env.DB.prepare("UPDATE admin_sessions SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE session_token_hash=? AND revoked_at IS NULL").bind(await sha256(token)).run();
  return json({ authenticated: false }, 200, { "Set-Cookie": clearCookie(SESSION_COOKIE) });
}
async function listOrders(request, env) {
  const auth = await requireAdmin(request, env); if (auth.response) return auth.response;
  const url = new URL(request.url), status = url.searchParams.get("status"), q = (url.searchParams.get("q") || "").trim().slice(0, 80);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
  const clauses = [], binds = [];
  if (STATUS_LABELS[status]) { clauses.push("status=?"); binds.push(status); }
  if (q) { clauses.push("(order_code LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)"); binds.push("%"+q+"%", "%"+q+"%", "%"+q+"%"); }
  const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";
  const rows = await env.DB.prepare("SELECT id,order_code AS orderCode,customer_name AS customerName,customer_phone AS customerPhone,service_type AS serviceType,status,created_at AS createdAt FROM orders"+where+" ORDER BY created_at DESC LIMIT ?")
    .bind(...binds, limit).all();
  const counts = await env.DB.prepare("SELECT status,COUNT(*) AS count FROM orders GROUP BY status").all();
  const countMap = { pending: 0, accepted: 0, rejected: 0, completed: 0, cancelled: 0 };
  for (const row of counts.results || []) countMap[row.status] = row.count;
  return json({ counts: countMap, orders: (rows.results || []).map(row => ({
    id: row.id, orderCode: row.orderCode, customerName: row.customerName, customerPhone: row.customerPhone,
    serviceType: row.serviceType, serviceLabel: SERVICE_LABELS[row.serviceType] || "سفارش",
    status: row.status, statusLabel: STATUS_LABELS[row.status] || row.status, createdAt: row.createdAt
  })) });
}
async function getOrderDetail(request, env, orderCode) {
  const auth = await requireAdmin(request, env); if (auth.response) return auth.response;
  const order = await env.DB.prepare("SELECT * FROM orders WHERE order_code=?").bind(orderCode).first();
  if (!order) return json({ error: "not_found" }, 404);
  const [events, files, smsRows] = await Promise.all([
    env.DB.prepare("SELECT event_type AS eventType,from_status AS fromStatus,to_status AS toStatus,actor_type AS actorType,actor_label AS actorLabel,message,created_at AS createdAt FROM order_events WHERE order_id=? ORDER BY created_at ASC").bind(order.id).all(),
    env.DB.prepare("SELECT id,original_name AS originalName,content_type AS contentType,size_bytes AS sizeBytes,created_at AS createdAt FROM order_files WHERE order_id=? ORDER BY created_at ASC").bind(order.id).all(),
    env.DB.prepare("SELECT id,message_kind AS kind,status,attempts,last_error AS lastError,sent_at AS sentAt,recipient_phone AS recipientPhone FROM sms_outbox WHERE order_id=? ORDER BY created_at ASC").bind(order.id).all()
  ]);
  let details = {}; try { details = JSON.parse(order.details_json || "{}"); } catch (_) {}
  return json({ order: {
    id: order.id, orderCode: order.order_code, customerName: order.customer_name, customerPhone: order.customer_phone,
    serviceType: order.service_type, serviceLabel: SERVICE_LABELS[order.service_type] || "سفارش",
    details, customerNote: order.customer_note, requestedDeadline: order.requested_deadline,
    status: order.status, statusLabel: STATUS_LABELS[order.status], rejectionReason: order.rejection_reason,
    createdAt: order.created_at, updatedAt: order.updated_at, reviewedAt: order.reviewed_at
  }, events: events.results || [], files: files.results || [], sms: smsRows.results || [] });
}
function normalizePhone(value) {
  const fa = "۰۱۲۳۴۵۶۷۸۹", ar = "٠١٢٣٤٥٦٧٨٩";
  const digits = String(value || "").replace(/[۰-۹٠-٩]/g, digit => {
    const faIndex = fa.indexOf(digit), arIndex = ar.indexOf(digit);
    return String(faIndex >= 0 ? faIndex : arIndex);
  });
  let phone = digits.replace(/[^\d+]/g, "");
  if (phone.startsWith("+98")) phone = "0" + phone.slice(3);
  else if (phone.startsWith("98") && phone.length === 12) phone = "0" + phone.slice(2);
  return /^09\d{9}$/.test(phone) ? phone : "";
}
function safeFileName(name) {
  return String(name || "file").replace(/[\\\/\u0000-\u001f\u007f]/g, "_").replace(/\s+/g, " ").slice(0, 120) || "file";
}
function validateFile(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const allowed = {
    pdf: ["application/pdf"], docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation"],
    xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    txt: ["text/plain"], jpg: ["image/jpeg"], jpeg: ["image/jpeg"], png: ["image/png"], webp: ["image/webp"]
  };
  if (!allowed[ext] || file.size < 1 || file.size > MAX_FILE_BYTES) return false;
  const declared = file.type || allowed[ext][0];
  return allowed[ext].includes(declared);
}
async function validateFileSignature(file) {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "pdf") return new TextDecoder().decode(head.slice(0, 4)) === "%PDF";
  if (["docx", "pptx", "xlsx"].includes(ext)) return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  if (["jpg", "jpeg"].includes(ext)) return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (ext === "png") return head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  if (ext === "webp") return new TextDecoder().decode(head.slice(0, 4)) === "RIFF" && new TextDecoder().decode(head.slice(8, 12)) === "WEBP";
  return ext === "txt";
}
async function createPublicOrder(request, env) {
  const cors = publicCors(request, env);
  if (!cors["Access-Control-Allow-Origin"] || request.headers.get("Origin") !== (env.PUBLIC_ORIGIN || "https://bbasa21.github.io")) return json({ error: "origin_not_allowed" }, 403);
  if (!env.DB || !env.FILES) return json({ error: "order_service_not_configured" }, 503, cors);
  const ipKey = await sha256("public-order:" + (request.headers.get("CF-Connecting-IP") || "unknown"));
  const now = Math.floor(Date.now() / 1000);
  const attempt = await env.DB.prepare("INSERT INTO public_order_attempts(bucket_key,attempts,window_started_at) VALUES(?,1,?) ON CONFLICT(bucket_key) DO UPDATE SET attempts=CASE WHEN ?-window_started_at>=3600 THEN 1 ELSE attempts+1 END,window_started_at=CASE WHEN ?-window_started_at>=3600 THEN ? ELSE window_started_at END RETURNING attempts")
    .bind(ipKey, now, now, now, now).first();
  if ((attempt?.attempts || 0) > 5) return json({ error: "rate_limited" }, 429, cors);

  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > MAX_ORDER_BYTES) return json({ error: "payload_too_large" }, 413, cors);
  const form = await request.formData();
  const customerName = String(form.get("customerName") || "").trim().slice(0, 120);
  const customerPhone = normalizePhone(form.get("customerPhone"));
  const serviceType = String(form.get("serviceType") || "");
  const customerNote = String(form.get("customerNote") || "").trim().slice(0, 4000);
  const deadlineRaw = String(form.get("requestedDeadline") || "").trim();
  const detailsRaw = String(form.get("details") || "{}");
  if (customerName.length < 2 || !customerPhone || !["powerpoint", "word", "excel"].includes(serviceType)) return json({ error: "invalid_customer_or_service" }, 400, cors);
  let details;
  try { details = JSON.parse(detailsRaw); } catch (_) { return json({ error: "invalid_details" }, 400, cors); }
  if (!details || typeof details !== "object" || Array.isArray(details) || detailsRaw.length > 12000) return json({ error: "invalid_details" }, 400, cors);
  const requiredDetail = { powerpoint: "topic", word: "documentType", excel: "useCase" }[serviceType];
  if (typeof details[requiredDetail] !== "string" || details[requiredDetail].trim().length < 2) return json({ error: "missing_service_details" }, 400, cors);
  const deadline = deadlineRaw && /^\d{4}-\d{2}-\d{2}$/.test(deadlineRaw) ? deadlineRaw : null;
  const files = form.getAll("files").filter(v => v && typeof v === "object" && typeof v.arrayBuffer === "function" && v.size > 0);
  if (files.length > MAX_FILES || files.some(f => !validateFile(f))) return json({ error: "invalid_files" }, 400, cors);
  let total = 0;
  for (const file of files) { total += file.size; if (total > MAX_ORDER_BYTES - 1024 * 1024) return json({ error: "payload_too_large" }, 413, cors); }
  for (const file of files) if (!(await validateFileSignature(file))) return json({ error: "file_signature_mismatch" }, 400, cors);

  const counter = await env.DB.prepare("INSERT INTO order_counters(counter_name,next_value) VALUES('orders',10025) ON CONFLICT(counter_name) DO UPDATE SET next_value=next_value+1 RETURNING next_value-1 AS allocated").first();
  if (!counter?.allocated) throw new Error("order_counter_unavailable");
  const orderId = crypto.randomUUID(), orderCode = "OL-" + counter.allocated;
  const uploaded = [], statements = [];
  try {
    for (const file of files) {
      const fileId = crypto.randomUUID(), key = "orders/" + orderId + "/" + fileId;
      await env.FILES.put(key, file.stream(), {
        httpMetadata: { contentType: file.type || "application/octet-stream", contentDisposition: "attachment" },
        customMetadata: { orderId, originalName: safeFileName(file.name) }
      });
      uploaded.push(key);
      statements.push(env.DB.prepare("INSERT INTO order_files(id,order_id,object_key,original_name,content_type,size_bytes) VALUES(?,?,?,?,?,?)")
        .bind(fileId, orderId, key, safeFileName(file.name), file.type || "application/octet-stream", file.size));
    }
    statements.unshift(
      env.DB.prepare("INSERT INTO orders(id,order_code,customer_name,customer_phone,service_type,details_json,customer_note,requested_deadline) VALUES(?,?,?,?,?,?,?,?)")
        .bind(orderId, orderCode, customerName, customerPhone, serviceType, JSON.stringify(details), customerNote, deadline),
      env.DB.prepare("INSERT INTO order_events(id,order_id,event_type,actor_type,actor_label,message) VALUES(?,?,'created','customer',?,'سفارش از طریق وب‌سایت ثبت شد.')")
        .bind(crypto.randomUUID(), orderId, customerName)
    );
    const adminPhone = normalizePhone(env.SMS_ADMIN_PHONE);
    if (adminPhone && env.SMS_TEMPLATE_NEW_ORDER) {
      statements.push(env.DB.prepare("INSERT INTO sms_outbox(id,order_id,dedupe_key,recipient_phone,message_kind,template_id,parameters_json) VALUES(?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), orderId, "new:" + orderId, adminPhone,
          "new_order_admin", String(env.SMS_TEMPLATE_NEW_ORDER), JSON.stringify([
            { name: "ORDERID", value: orderCode }, { name: "FULLNAME", value: customerName }, { name: "PHONE", value: customerPhone }
          ])));
    }
    await env.DB.batch(statements);
  } catch (error) {
    await Promise.all(uploaded.map(key => env.FILES.delete(key).catch(() => null)));
    throw error;
  }
  return json({ success: true, orderCode, message: "سفارش شما ثبت شد و برای بررسی به آفیس‌لب ارسال شد." }, 201, cors);
}
function smsStatement(env, orderId, orderCode, phone, kind, templateId, reason, expectedUpdatedAt) {
  if (!templateId || !phone) return null;
  const parameters = [{ name: "ORDERID", value: orderCode }];
  if (kind === "order_rejected_customer") parameters.push({ name: "REASON", value: String(reason || "").slice(0, 300) });
  return env.DB.prepare("INSERT INTO sms_outbox(id,order_id,dedupe_key,recipient_phone,message_kind,template_id,parameters_json) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=? AND updated_at=?)")
    .bind(crypto.randomUUID(), orderId, kind + ":" + orderId, phone, kind, String(templateId), JSON.stringify(parameters), orderId, expectedUpdatedAt);
}
async function decideOrder(request, env, orderCode) {
  const auth = await requireAdmin(request, env); if (auth.response) return auth.response;
  const body = await readJson(request, 4096);
  const decision = body.decision;
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
  if (!["accepted", "rejected"].includes(decision) || (decision === "rejected" && reason.length < 3)) return json({ error: "invalid_decision_or_reason" }, 400);
  const order = await env.DB.prepare("SELECT id,order_code,customer_phone,status FROM orders WHERE order_code=?").bind(orderCode).first();
  if (!order) return json({ error: "not_found" }, 404);
  if (order.status !== "pending") return json({ error: "invalid_transition", currentStatus: order.status }, 409);
  const eventType = decision;
  const decisionAt = new Date().toISOString();
  const statements = [
    env.DB.prepare("UPDATE orders SET status=?,rejection_reason=?,updated_at=?,reviewed_at=? WHERE id=? AND status='pending'")
      .bind(decision, decision === "rejected" ? reason : null, decisionAt, decisionAt, order.id),
    env.DB.prepare("INSERT INTO order_events(id,order_id,event_type,from_status,to_status,actor_type,actor_label,message) SELECT ?,?,?,?,?, 'admin',?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=? AND status=? AND updated_at=?)")
      .bind(crypto.randomUUID(), order.id, eventType, "pending", decision, auth.session.device_label, decision === "rejected" ? reason : "سفارش تأیید شد.", order.id, decision, decisionAt)
  ];
  const sms = smsStatement(env, order.id, order.order_code, order.customer_phone,
    decision === "accepted" ? "order_accepted_customer" : "order_rejected_customer",
    decision === "accepted" ? env.SMS_TEMPLATE_ACCEPTED : env.SMS_TEMPLATE_REJECTED, reason, decisionAt);
  if (sms) statements.push(sms);
  const batchResults = await env.DB.batch(statements);
  if (!batchResults[0]?.meta?.changes) return json({ error: "invalid_transition", currentStatus: decision }, 409);
  return json({ success: true, orderCode, status: decision, statusLabel: STATUS_LABELS[decision] });
}
async function updateOrderStatus(request, env, orderCode) {
  const auth = await requireAdmin(request, env); if (auth.response) return auth.response;
  const body = await readJson(request, 2048), next = body.status;
  if (!["completed", "cancelled"].includes(next)) return json({ error: "invalid_status" }, 400);
  const order = await env.DB.prepare("SELECT id,status FROM orders WHERE order_code=?").bind(orderCode).first();
  if (!order) return json({ error: "not_found" }, 404);
  const allowed = (order.status === "accepted" && ["completed", "cancelled"].includes(next)) ||
    (order.status === "pending" && next === "cancelled");
  if (!allowed) return json({ error: "invalid_transition", currentStatus: order.status }, 409);
  const statusAt = new Date().toISOString();
  const batchResults = await env.DB.batch([
    env.DB.prepare("UPDATE orders SET status=?,updated_at=? WHERE id=? AND status=?").bind(next, statusAt, order.id, order.status),
    env.DB.prepare("INSERT INTO order_events(id,order_id,event_type,from_status,to_status,actor_type,actor_label,message) SELECT ?,?,?,?,?, 'admin',?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=? AND status=? AND updated_at=?)")
      .bind(crypto.randomUUID(), order.id, next, order.status, next, auth.session.device_label, next === "completed" ? "سفارش تکمیل شد." : "سفارش لغو شد.", order.id, next, statusAt)
  ]);
  if (!batchResults[0]?.meta?.changes) return json({ error: "invalid_transition" }, 409);
  return json({ success: true, status: next, statusLabel: STATUS_LABELS[next] });
}
async function downloadOrderFile(request, env, fileId) {
  const auth = await requireAdmin(request, env); if (auth.response) return auth.response;
  if (!env.FILES) return json({ error: "file_storage_not_configured" }, 503);
  const file = await env.DB.prepare("SELECT object_key,original_name,content_type,size_bytes FROM order_files WHERE id=?").bind(fileId).first();
  if (!file) return json({ error: "not_found" }, 404);
  const object = await env.FILES.get(file.object_key); if (!object) return json({ error: "file_missing" }, 404);
  const safeName = encodeURIComponent(file.original_name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  return new Response(object.body, { headers: {
    "Content-Type": file.content_type, "Content-Length": String(file.size_bytes),
    "Content-Disposition": "attachment; filename*=UTF-8''" + safeName,
    "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"
  }});
}
async function listDevices(request, env) {
  const auth = await requireAdmin(request, env); if (auth.response) return auth.response;
  const rows = await env.DB.prepare("SELECT id,label,created_at AS createdAt,last_seen_at AS lastSeenAt,revoked_at AS revokedAt FROM admin_devices ORDER BY created_at ASC").all();
  return json({ devices: rows.results || [], currentDeviceId: auth.session.device_id });
}
async function revokeDevice(request, env, deviceId) {
  const auth = await requireAdmin(request, env); if (auth.response) return auth.response;
  if (deviceId === auth.session.device_id) return json({ error: "cannot_revoke_current_device" }, 400);
  const device = await env.DB.prepare("SELECT id FROM admin_devices WHERE id=? AND revoked_at IS NULL").bind(deviceId).first();
  if (!device) return json({ error: "not_found" }, 404);
  await env.DB.batch([
    env.DB.prepare("UPDATE admin_devices SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND revoked_at IS NULL").bind(deviceId),
    env.DB.prepare("UPDATE admin_sessions SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE device_id=? AND revoked_at IS NULL").bind(deviceId)
  ]);
  return json({ success: true });
}
async function retrySms(request, env, smsId) {
  const auth = await requireAdmin(request, env); if (auth.response) return auth.response;
  const result = await env.DB.prepare("UPDATE sms_outbox SET status='pending',attempts=0,last_error=NULL,next_attempt_at=NULL WHERE id=? AND status='failed'").bind(smsId).run();
  if (!result.meta?.changes) return json({ error: "sms_not_retryable" }, 409);
  return json({ success: true });
}
async function processSmsQueue(env) {
  if (!env.DB || !env.SMS_IR_API_KEY) return;
  const due = await env.DB.prepare("SELECT id,recipient_phone,template_id,parameters_json,attempts FROM sms_outbox WHERE ((status IN ('pending','failed') AND (next_attempt_at IS NULL OR next_attempt_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now'))) OR (status='sending' AND next_attempt_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now'))) AND attempts<5 ORDER BY created_at ASC LIMIT 10").all();
  for (const item of due.results || []) {
    const claim = await env.DB.prepare("UPDATE sms_outbox SET status='sending',attempts=attempts+1,next_attempt_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','+10 minutes') WHERE id=? AND attempts<5 AND ((status IN ('pending','failed') AND (next_attempt_at IS NULL OR next_attempt_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now'))) OR (status='sending' AND next_attempt_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')))").bind(item.id).run();
    if (!claim.meta?.changes) continue;
    try {
      if (!item.template_id) throw new Error("template_not_configured");
      const response = await fetch("https://api.sms.ir/v1/send/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-KEY": env.SMS_IR_API_KEY },
        body: JSON.stringify({ mobile: item.recipient_phone, templateId: Number(item.template_id), parameters: JSON.parse(item.parameters_json || "[]") })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || Number(result.status) !== 1) throw new Error("sms_provider_rejected");
      await env.DB.prepare("UPDATE sms_outbox SET status='sent',provider_message_id=?,last_error=NULL,sent_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),next_attempt_at=NULL WHERE id=?")
        .bind(String(result.data?.messageId || result.data?.message_id || ""), item.id).run();
    } catch (error) {
      const attempts = item.attempts + 1, delay = Math.min(3600, 60 * (2 ** Math.min(attempts, 6)));
      await env.DB.prepare("UPDATE sms_outbox SET status='failed',last_error=?,next_attempt_at=? WHERE id=?")
        .bind(error?.message === "template_not_configured" ? "template_not_configured" : "provider_error",
          new Date(Date.now() + delay * 1000).toISOString(), item.id).run();
    }
  }
}  const sms = smsStatement(env, order.id, order.order_code, order.customer_phone,
    decision === "accepted" ? "order_accepted_customer" : "order_rejected_customer",
    decision === "accepted" ? env.SMS_TEMPLATE_ACCEPTED : env.SMS_TEMPLATE_REJECTED, reason, decisionAt);
  if (sms) statements.push(sms);

