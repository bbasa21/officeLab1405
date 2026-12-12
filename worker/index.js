const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const SESSION_HOURS = 12;
const MAX_BODY_BYTES = 18 * 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/msword",
  "application/vnd.ms-powerpoint",
  "application/vnd.ms-excel",
  "image/jpeg", "image/png", "image/webp"
]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = env.ADMIN_ORIGIN || "";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin, allowedOrigin) });
    try {
      if (url.pathname === "/health") return json({ ok: true, service: "officelab-admin-api", version: 1 }, 200, origin, allowedOrigin);
      if (url.pathname === "/api/services" && request.method === "GET") {
        assertOrigin(origin, allowedOrigin);
        const result = await env.DB.prepare("SELECT id, name, description, price FROM services WHERE active=1 ORDER BY name").all();
        return json({ services: result.results || [] }, 200, origin, allowedOrigin);
      }
      if (url.pathname === "/api/orders" && request.method === "POST") {
        assertOrigin(origin, allowedOrigin);
        return await createPublicOrder(request, env, origin, allowedOrigin);
      }
      if (!url.pathname.startsWith("/api/admin/")) return json({ error: "Not found" }, 404, origin, allowedOrigin);
      assertOrigin(origin, allowedOrigin);
      const path = url.pathname.slice("/api/admin".length);
      if (path === "/login" && request.method === "POST") return await login(request, env, origin, allowedOrigin);
      const admin = await authenticate(request, env);
      if (!admin) return json({ error: "نشست معتبر نیست؛ دوباره وارد شوید." }, 401, origin, allowedOrigin);
      if (path === "/session" && request.method === "GET") return json({ authenticated: true, admin: { id: admin.id, email: admin.email } }, 200, origin, allowedOrigin);
      if (path === "/logout" && request.method === "POST") {
        const token = bearer(request);
        await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
        return json({ ok: true }, 200, origin, allowedOrigin);
      }
      if (path === "/dashboard" && request.method === "GET") {
        const rows = await env.DB.prepare("SELECT status, COUNT(*) AS count FROM orders GROUP BY status").all();
        const counts = Object.fromEntries((rows.results || []).map(x => [x.status, x.count]));
        const total = Object.values(counts).reduce((a,b) => a + b, 0);
        return json({ total_orders: total, pending_orders: (counts.new || 0) + (counts.pending || 0), in_progress_orders: (counts.in_progress || 0) + (counts.review || 0), completed_orders: counts.completed || 0 }, 200, origin, allowedOrigin);
      }
      if (path === "/orders" && request.method === "GET") {
        const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 100), 1), 200);
        const status = url.searchParams.get("status");
        const query = status
          ? env.DB.prepare("SELECT id, customer_name, service_name, created_at, status FROM orders WHERE status = ? ORDER BY created_at DESC LIMIT ?").bind(status, limit)
          : env.DB.prepare("SELECT id, customer_name, service_name, created_at, status FROM orders ORDER BY created_at DESC LIMIT ?").bind(limit);
        const result = await query.all();
        return json({ orders: result.results || [] }, 200, origin, allowedOrigin);
      }
      const fileMatch = path.match(/^\/files\/(.+)$/);
      if (fileMatch && request.method === "GET") {
        const key = decodeURIComponent(fileMatch[1]);
        const meta = await env.DB.prepare("SELECT file_name, mime_type FROM order_files WHERE id = ?").bind(key).first();
        if (!meta) return json({ error: "فایل پیدا نشد." }, 404, origin, allowedOrigin);
        const object = await env.FILES.get(key);
        if (!object) return json({ error: "فایل در فضای ذخیره‌سازی پیدا نشد." }, 404, origin, allowedOrigin);
        const safeName = String(meta.file_name).replace(/[\\r\\n"\\\\]/g, "_");
        return new Response(object.body, { headers: {
          ...corsHeaders(origin, allowedOrigin),
          "content-type": meta.mime_type,
          "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(safeName),
          "x-content-type-options": "nosniff",
          "cache-control": "private, no-store"
        }});
      }
      const orderMatch = path.match(/^\/orders\/([A-Za-z0-9_-]+)$/);
      if (orderMatch && request.method === "GET") {
        const order = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(orderMatch[1]).first();
        if (!order) return json({ error: "سفارش پیدا نشد." }, 404, origin, allowedOrigin);
        const files = await env.DB.prepare("SELECT id, file_name, mime_type, size_bytes FROM order_files WHERE order_id = ? ORDER BY created_at").bind(order.id).all();
        const attachments = [];
        for (const f of files.results || []) {
          const object = await env.FILES.get(f.id);
          if (object) attachments.push({ name: f.file_name, url: await signedDownloadUrl(request.url, f.id, env) });
        }
        return json({ order: { ...order, attachments } }, 200, origin, allowedOrigin);
      }
      if (orderMatch && request.method === "PATCH") {
        const body = await readJson(request);
        const allowed = ["new", "pending", "in_progress", "review", "completed", "cancelled"];
        if (!allowed.includes(body.status)) return json({ error: "وضعیت سفارش معتبر نیست." }, 400, origin, allowedOrigin);
        const id = orderMatch[1];
        await env.DB.prepare("UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(body.status, id).run();
        await audit(env, admin.id, "order.status", id, { status: body.status });
        return json({ ok: true }, 200, origin, allowedOrigin);
      }
      if (path === "/services" && request.method === "GET") {
        const result = await env.DB.prepare("SELECT id, name, description, price, active FROM services ORDER BY name").all();
        return json({ services: result.results || [] }, 200, origin, allowedOrigin);
      }
      if (path === "/services" && request.method === "POST") {
        const body = await readJson(request); validateService(body);
        const id = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO services (id,name,description,price,active) VALUES (?,?,?,?,?)").bind(id, body.name, body.description || "", body.price || 0, body.active === false ? 0 : 1).run();
        await audit(env, admin.id, "service.create", id, body);
        return json({ id }, 201, origin, allowedOrigin);
      }
      const serviceMatch = path.match(/^\/services\/([A-Za-z0-9_-]+)$/);
      if (serviceMatch && request.method === "PUT") {
        const body = await readJson(request); validateService(body);
        await env.DB.prepare("UPDATE services SET name=?,description=?,price=?,active=? WHERE id=?").bind(body.name, body.description || "", body.price || 0, body.active === false ? 0 : 1, serviceMatch[1]).run();
        await audit(env, admin.id, "service.update", serviceMatch[1], body);
        return json({ ok: true }, 200, origin, allowedOrigin);
      }
      if (path === "/assistant" && request.method === "GET") {
        const row = await env.DB.prepare("SELECT enabled, system_prompt FROM assistant_config WHERE id=1").first();
        return json({ enabled: !!row?.enabled, system_prompt: row?.system_prompt || "" }, 200, origin, allowedOrigin);
      }
      if (path === "/assistant" && request.method === "PUT") {
        const body = await readJson(request);
        if (typeof body.system_prompt !== "string" || body.system_prompt.length > 12000) return json({ error: "متن دستورالعمل معتبر نیست." }, 400, origin, allowedOrigin);
        await env.DB.prepare("INSERT INTO assistant_config (id,enabled,system_prompt) VALUES (1,1,?) ON CONFLICT(id) DO UPDATE SET system_prompt=excluded.system_prompt").bind(body.system_prompt).run();
        await audit(env, admin.id, "assistant.prompt.update", "1", { length: body.system_prompt.length });
        return json({ ok: true }, 200, origin, allowedOrigin);
      }
      if (path === "/settings" && request.method === "GET") return json({ site_name: "OfficeLab" }, 200, origin, allowedOrigin);
      return json({ error: "Not found" }, 404, origin, allowedOrigin);
    } catch (error) {
      const status = error.status || 500;
      if (status >= 500) console.error("OfficeLab API error", error);
      return json({ error: status >= 500 ? "خطای داخلی سرویس رخ داد." : error.message }, status, origin, allowedOrigin);
    }
  }
};

function corsHeaders(origin, allowed) {
  const valid = origin && allowed && origin === allowed;
  return {
    "access-control-allow-origin": valid ? origin : "null",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,OPTIONS",
    "access-control-allow-headers": "Content-Type,Authorization",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}
function json(data, status, origin, allowed) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...corsHeaders(origin, allowed) } });
}
function assertOrigin(origin, allowed) {
  if (!allowed || origin !== allowed) throw Object.assign(new Error("مبدأ درخواست مجاز نیست."), { status: 403 });
}
function bearer(request) {
  const value = request.headers.get("Authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}
async function authenticate(request, env) {
  const token = bearer(request);
  if (!token || token.length < 32) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare("SELECT s.admin_id, a.email FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(hash).first();
  return row ? { id: row.admin_id, email: row.email } : null;
}
async function login(request, env, origin, allowed) {
  const body = await readJson(request);
  const email = String(body.email || "").trim().toLowerCase();
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE ip_hash=? AND attempted_at > datetime('now','-15 minutes') AND success=0").bind(await sha256(ip)).first();
  if ((recent?.n || 0) >= 8) return json({ error: "تلاش‌های ورود بیش از حد مجاز است. ۱۵ دقیقه دیگر تلاش کن." }, 429, origin, allowed);
  const configuredEmail = String(env.ADMIN_EMAIL || "").trim().toLowerCase();
  const salt = env.ADMIN_PASSWORD_SALT || "";
  const expected = env.ADMIN_PASSWORD_HASH || "";
  const validEmail = email && email === configuredEmail;
  const validPassword = await verifyPassword(String(body.password || ""), salt, expected);
  const ok = !!(validEmail && validPassword);
  await env.DB.prepare("INSERT INTO login_attempts (ip_hash,success) VALUES (?,?)").bind(await sha256(ip), ok ? 1 : 0).run();
  if (!ok) return json({ error: "ایمیل یا گذرواژه صحیح نیست." }, 401, origin, allowed);
  const adminId = "primary";
  await env.DB.prepare("INSERT OR IGNORE INTO admins (id,email) VALUES (?,?)").bind(adminId, configuredEmail).run();
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_HOURS * 3600000).toISOString();
  await env.DB.prepare("INSERT INTO admin_sessions (token_hash,admin_id,expires_at) VALUES (?,?,?)").bind(await sha256(token), adminId, expires).run();
  await audit(env, adminId, "auth.login", "primary", { ip_hash: await sha256(ip) });
  return json({ authenticated: true, token, expires_at: expires, admin: { id: adminId, email: configuredEmail } }, 200, origin, allowed);
}
async function verifyPassword(password, salt, expected) {
  if (!salt || !expected || !password) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: fromBase64(salt), iterations: 310000, hash: "SHA-256" }, key, 256);
  return constantTimeEqual(toHex(new Uint8Array(bits)), expected.toLowerCase());
}
function fromBase64(value) { const raw = atob(value); return Uint8Array.from(raw, c => c.charCodeAt(0)); }
function toHex(bytes) { return [...bytes].map(x => x.toString(16).padStart(2,"0")).join(""); }
function constantTimeEqual(a,b) { if (a.length !== b.length) return false; let v=0; for(let i=0;i<a.length;i++) v |= a.charCodeAt(i)^b.charCodeAt(i); return v===0; }
function randomToken() { const b=crypto.getRandomValues(new Uint8Array(32)); return toHex(b); }
async function sha256(value) { const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)); return toHex(new Uint8Array(b)); }
async function readJson(request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_BODY_BYTES) throw Object.assign(new Error("حجم درخواست بیش از حد مجاز است."), { status: 413 });
  return request.json();
}
function validateService(body) {
  if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 100) throw Object.assign(new Error("عنوان خدمت معتبر نیست."), { status: 400 });
  if (!Number.isSafeInteger(Number(body.price || 0)) || Number(body.price || 0) < 0) throw Object.assign(new Error("قیمت باید عدد صحیح و غیرمنفی باشد."), { status: 400 });
}
async function createPublicOrder(request, env, origin, allowed) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_BODY_BYTES) return json({ error: "حجم درخواست بیش از حد مجاز است." }, 413, origin, allowed);
  const form = await request.formData();
  const raw = form.get("order");
  if (typeof raw !== "string" || raw.length > 20000) return json({ error: "اطلاعات سفارش معتبر نیست." }, 400, origin, allowed);
  let data;
  try { data = JSON.parse(raw); } catch { return json({ error: "ساختار سفارش معتبر نیست." }, 400, origin, allowed); }
  const customer = String(data.customer_name || "").trim();
  const service = String(data.service_name || "").trim();
  if (!customer || customer.length > 120 || !service || service.length > 100) return json({ error: "نام مشتری یا خدمت معتبر نیست." }, 400, origin, allowed);
  const serviceExists = await env.DB.prepare("SELECT id FROM services WHERE name = ? AND active = 1").bind(service).first();
  if (!serviceExists) return json({ error: "خدمت انتخاب‌شده در حال حاضر فعال نیست." }, 400, origin, allowed);
  const uploads = [];
  let total = 0;
  for (const [key, value] of form.entries()) {
    if (key !== "files" || !(value instanceof File) || !value.size) continue;
    total += value.size;
    if (value.size > MAX_FILE_BYTES || total > MAX_BODY_BYTES) return json({ error: "حجم فایل‌های پیوست بیش از حد مجاز است." }, 413, origin, allowed);
    if (!ALLOWED_MIME.has(value.type)) return json({ error: "نوع یکی از فایل‌های پیوست مجاز نیست." }, 415, origin, allowed);
    uploads.push(value);
  }
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipHash = await sha256(ip);
  const attempts = await env.DB.prepare("SELECT COUNT(*) AS n FROM order_submission_attempts WHERE ip_hash=? AND created_at > datetime('now','-1 hour')").bind(ipHash).first();
  if ((attempts?.n || 0) >= 10) return json({ error: "تعداد درخواست‌های ثبت سفارش از این اتصال زیاد است. یک ساعت دیگر دوباره تلاش کن." }, 429, origin, allowed);
  await env.DB.prepare("INSERT INTO order_submission_attempts (ip_hash) VALUES (?)").bind(ipHash).run();

  const id = "OL-" + crypto.randomUUID().slice(0,8).toUpperCase();
  await env.DB.prepare("INSERT INTO orders (id,customer_name,customer_email,customer_phone,service_name,notes,status) VALUES (?,?,?,?,?,?, 'new')").bind(id, customer, String(data.customer_email || "").slice(0,180), String(data.customer_phone || "").slice(0,40), service, String(data.notes || "").slice(0,5000)).run();
  for (const value of uploads) {
    const fileId = crypto.randomUUID();
    const objectKey = id + "/" + fileId;
    await env.FILES.put(objectKey, value.stream(), { httpMetadata: { contentType: value.type } });
    await env.DB.prepare("INSERT INTO order_files (id,order_id,file_name,mime_type,size_bytes) VALUES (?,?,?,?,?)").bind(objectKey, id, value.name.slice(0,180), value.type, value.size).run();
  }
  return json({ ok: true, order_id: id }, 201, origin, allowed);
}
async function signedDownloadUrl(base, key, env) {
  // The download route re-checks an authenticated admin session; no public object URL is exposed.
  return new URL("/api/admin/files/" + encodeURIComponent(key), base).toString();
}
async function audit(env, adminId, action, targetId, detail) {
  await env.DB.prepare("INSERT INTO audit_log (admin_id,action,target_id,detail_json) VALUES (?,?,?,?)").bind(adminId, action, targetId, JSON.stringify(detail || {})).run();
}
