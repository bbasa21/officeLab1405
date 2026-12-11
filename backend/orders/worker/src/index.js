/**
 * OfficeLab dedicated admin Worker.
 * Required bindings: DB (D1), ASSETS (static assets from backend/admin).
 * Required secrets: ADMIN_PASSWORD_HASH, ADMIN_ENROLLMENT_SECRET.
 * Optional vars: ADMIN_ORIGIN (exact HTTPS origin).
 */
const SESSION_COOKIE = "__Host-ol_session";
const DEVICE_COOKIE = "__Host-ol_device";
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const DEVICE_TTL_SECONDS = 365 * 24 * 60 * 60;
const PBKDF2_ITERATIONS = 310000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/") return Response.redirect(new URL("/admin/", url), 302);
    if (url.pathname === "/admin" || url.pathname === "/admin/") {
      return serveAsset(request, env, "/index.html");
    }
    if (url.pathname.startsWith("/admin/")) {
      return serveAsset(request, env, url.pathname.slice("/admin".length));
    }
    if (!url.pathname.startsWith("/api/admin/")) return json({ error: "not_found" }, 404);

    try {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
      if (request.method !== "GET" && request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      if (request.method === "POST" && !validOrigin(request, env)) return json({ error: "forbidden" }, 403);

      if (url.pathname === "/api/admin/enroll" && request.method === "POST") return await enroll(request, env);
      if (url.pathname === "/api/admin/login" && request.method === "POST") return await login(request, env);
      if (url.pathname === "/api/admin/session" && request.method === "GET") return await sessionInfo(request, env);
      if (url.pathname === "/api/admin/logout" && request.method === "POST") return await logout(request, env);
      if (url.pathname === "/api/admin/orders" && request.method === "GET") return await listOrders(request, env);
      return json({ error: "not_found" }, 404);
    } catch (error) {
      // Do not leak credentials, SQL details, or internal exception text to clients.
      console.error("OfficeLab admin request failed:", error?.name || "Error");
      return json({ error: "server_error" }, 500);
    }
  }
};

async function serveAsset(request, env, path) {
  if (!env.ASSETS) return new Response("Admin assets binding is not configured.", { status: 503 });
  const assetUrl = new URL(path, request.url);
  const assetRequest = new Request(assetUrl, request);
  const response = await env.ASSETS.fetch(assetRequest);
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  return new Response(response.body, { status: response.status, headers });
}

function json(data, status = 200, extra = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, private",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  });
  for (const [key, value] of Object.entries(extra)) {
    if (key.toLowerCase() === "set-cookie" && Array.isArray(value)) {
      for (const item of value) headers.append("Set-Cookie", item);
    } else headers.set(key, value);
  }
  return new Response(JSON.stringify(data), { status, headers });
}
function corsHeaders() { return { "Cache-Control": "no-store" }; }
function validOrigin(request, env) {
  const origin = request.headers.get("Origin");
  const expected = env.ADMIN_ORIGIN || new URL(request.url).origin;
  return !!origin && origin === expected && new URL(expected).protocol === "https:";
}
function cookies(request) {
  const raw = request.headers.get("Cookie") || "";
  return Object.fromEntries(raw.split(";").map(v => v.trim()).filter(Boolean).map(v => {
    const i = v.indexOf("=");
    return [v.slice(0, i), v.slice(i + 1)];
  }));
}
function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`;
}
function clearCookie(name) { return cookie(name, "", 0); }
function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(data, b => b.toString(16).padStart(2, "0")).join("");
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
  const actual = toHex(bits);
  return constantTimeEqual(actual, expectedHex.toLowerCase());
}
function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function readBody(request) {
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > 4096 || !request.body) throw new Error("body_too_large");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 4096) {
        await reader.cancel();
        throw new Error("body_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let data;
  try { data = JSON.parse(new TextDecoder().decode(bytes)); }
  catch (_) { throw new Error("invalid_json"); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("invalid_body");
  return data;
}
async function rateLimit(request, env, action) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = await sha256(action + ":" + ip);
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT attempts, window_started_at, blocked_until FROM admin_auth_attempts WHERE bucket_key = ?").bind(key).first();
  if (row?.blocked_until && row.blocked_until > now) return false;
  if (!row || now - row.window_started_at >= 900) {
    await env.DB.prepare("INSERT INTO admin_auth_attempts(bucket_key, attempts, window_started_at, blocked_until) VALUES(?, 0, ?, NULL) ON CONFLICT(bucket_key) DO UPDATE SET attempts=0, window_started_at=excluded.window_started_at, blocked_until=NULL").bind(key, now).run();
  }
  return true;
}
async function recordFailure(request, env, action) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = await sha256(action + ":" + ip);
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare("INSERT INTO admin_auth_attempts(bucket_key, attempts, window_started_at) VALUES(?, 1, ?) ON CONFLICT(bucket_key) DO UPDATE SET attempts=attempts+1, blocked_until=CASE WHEN attempts+1 >= 8 THEN ? ELSE blocked_until END")
    .bind(key, now, now + 900).run();
}
async function recordSuccess(request, env, action) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = await sha256(action + ":" + ip);
  await env.DB.prepare("DELETE FROM admin_auth_attempts WHERE bucket_key = ?").bind(key).run();
}
async function checkPassword(password, env) {
  if (typeof password !== "string" || password.length < 12 || password.length > 256) return false;
  return verifyPassword(password, env.ADMIN_PASSWORD_HASH);
}
async function createSession(env, deviceId) {
  const token = randomToken();
  const id = crypto.randomUUID();
  const expires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  await env.DB.prepare("INSERT INTO admin_sessions(id, device_id, session_token_hash, expires_at) VALUES(?, ?, ?, ?)")
    .bind(id, deviceId, await sha256(token), expires).run();
  return token;
}
async function enroll(request, env) {
  if (!env.DB || !env.ADMIN_PASSWORD_HASH || !env.ADMIN_ENROLLMENT_SECRET) return json({ error: "not_configured" }, 503);
  if (!(await rateLimit(request, env, "enroll"))) return json({ error: "try_later" }, 429);
  const body = await readBody(request);
  const passwordOk = await checkPassword(body.password, env);
  const secretOk = typeof body.enrollmentSecret === "string" && body.enrollmentSecret.length >= 32 &&
    constantTimeEqual(await sha256(body.enrollmentSecret), await sha256(env.ADMIN_ENROLLMENT_SECRET));
  if (!passwordOk || !secretOk) {
    await recordFailure(request, env, "enroll");
    return json({ error: "invalid_credentials" }, 401);
  }
  const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM admin_devices WHERE revoked_at IS NULL").first();
  if ((count?.count || 0) >= 2) return json({ error: "enrollment_closed" }, 403);

  const label = typeof body.deviceLabel === "string" ? body.deviceLabel.trim().slice(0, 60) : "";
  if (!label) return json({ error: "invalid_device_label" }, 400);
  const deviceKey = randomToken();
  const deviceId = crypto.randomUUID();
  const inserted = await env.DB.prepare(
    "INSERT INTO admin_devices(id, label, device_key_hash, user_agent_hint) SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM admin_devices WHERE revoked_at IS NULL) < 2"
  ).bind(deviceId, label, await sha256(deviceKey), (request.headers.get("User-Agent") || "").slice(0, 300)).run();
  if (!inserted.meta?.changes) return json({ error: "enrollment_closed" }, 403);
  const sessionToken = await createSession(env, deviceId);
  await recordSuccess(request, env, "enroll");
  return json({ authenticated: true, deviceLabel: label }, 200, {
    "Set-Cookie": [cookie(DEVICE_COOKIE, deviceKey, DEVICE_TTL_SECONDS), cookie(SESSION_COOKIE, sessionToken, SESSION_TTL_SECONDS)]
  });
}
async function login(request, env) {
  if (!env.DB || !env.ADMIN_PASSWORD_HASH) return json({ error: "not_configured" }, 503);
  if (!(await rateLimit(request, env, "login"))) return json({ error: "try_later" }, 429);
  const body = await readBody(request);
  const passwordOk = await checkPassword(body.password, env);
  const deviceKey = cookies(request)[DEVICE_COOKIE];
  let device = null;
  if (deviceKey) device = await env.DB.prepare("SELECT id, label FROM admin_devices WHERE device_key_hash = ? AND revoked_at IS NULL")
    .bind(await sha256(deviceKey)).first();
  if (!passwordOk || !device) {
    await recordFailure(request, env, "login");
    return json({ error: "invalid_credentials" }, 401);
  }
  const sessionToken = await createSession(env, device.id);
  await env.DB.prepare("UPDATE admin_devices SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(device.id).run();
  await recordSuccess(request, env, "login");
  return json({ authenticated: true, deviceLabel: device.label }, 200, {
    "Set-Cookie": cookie(SESSION_COOKIE, sessionToken, SESSION_TTL_SECONDS)
  });
}
async function getSession(request, env) {
  const token = cookies(request)[SESSION_COOKIE];
  if (!token) return null;
  return env.DB.prepare("SELECT s.id AS session_id, d.id AS device_id, d.label AS device_label FROM admin_sessions s JOIN admin_devices d ON d.id=s.device_id WHERE s.session_token_hash=? AND s.revoked_at IS NULL AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') AND d.revoked_at IS NULL")
    .bind(await sha256(token)).first();
}
async function sessionInfo(request, env) {
  if (!env.DB) return json({ error: "not_configured" }, 503);
  const session = await getSession(request, env);
  if (!session) return json({ authenticated: false }, 401, { "Set-Cookie": clearCookie(SESSION_COOKIE) });
  await env.DB.prepare("UPDATE admin_sessions SET last_seen_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(session.session_id).run();
  return json({ authenticated: true, deviceLabel: session.device_label });
}
async function logout(request, env) {
  const token = cookies(request)[SESSION_COOKIE];
  if (token && env.DB) await env.DB.prepare("UPDATE admin_sessions SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE session_token_hash=? AND revoked_at IS NULL")
    .bind(await sha256(token)).run();
  return json({ authenticated: false }, 200, { "Set-Cookie": clearCookie(SESSION_COOKIE) });
}
async function listOrders(request, env) {
  if (!env.DB) return json({ error: "not_configured" }, 503);
  const session = await getSession(request, env);
  if (!session) return json({ error: "unauthorized" }, 401, { "Set-Cookie": clearCookie(SESSION_COOKIE) });
  const [rows, counts] = await Promise.all([
    env.DB.prepare("SELECT order_code AS orderCode, customer_name AS customerName, service_type AS serviceType, status, created_at AS createdAt FROM orders ORDER BY created_at DESC LIMIT 50").all(),
    env.DB.prepare("SELECT status, COUNT(*) AS count FROM orders GROUP BY status").all()
  ]);
  const countMap = { pending: 0, accepted: 0, rejected: 0 };
  for (const row of counts.results || []) if (row.status in countMap) countMap[row.status] = row.count;
  const labels = { powerpoint: "پاورپوینت", word: "ورد", excel: "اکسل", other: "سایر" };
  const statusLabels = { pending: "در انتظار بررسی", accepted: "تأییدشده", rejected: "ردشده", completed: "تکمیل‌شده", cancelled: "لغوشده" };
  return json({
    counts: countMap,
    orders: (rows.results || []).map(row => ({
      orderCode: row.orderCode,
      customerName: row.customerName,
      serviceLabel: labels[row.serviceType] || "سفارش",
      statusLabel: statusLabels[row.status] || row.status,
      createdAtLabel: row.createdAt
    }))
  });
}
