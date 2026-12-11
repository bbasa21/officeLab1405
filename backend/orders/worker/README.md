# OfficeLab Admin Worker (not deployed)

This is the dedicated same-origin Worker for the admin UI and private admin API. It is intentionally separate from the existing AI Worker.

## Routes

- `GET /admin/` and static assets: served from `backend/admin`.
- `POST /api/admin/enroll`: first-time device enrollment; requires admin password, one-time enrollment secret, and a display label. Maximum two active devices.
- `POST /api/admin/login`: requires admin password and the enrolled device's HttpOnly device cookie.
- `GET /api/admin/session`: validates the server-side session and device.
- `POST /api/admin/logout`: revokes the current session.
- `GET /api/admin/orders`: returns up to 50 order summaries and status counts.

## Security properties

- Password hash is PBKDF2-HMAC-SHA-256 (minimum 310,000 iterations); only the encoded hash is stored as a Worker secret.
- Device and session credentials are 256-bit random opaque tokens. D1 stores SHA-256 hashes only.
- Device cookie is `Secure; HttpOnly; SameSite=Strict; Path=/`; session cookie has the same flags and a 12-hour lifetime.
- POST requests require an exact HTTPS Origin match.
- Login and enrollment use D1-backed IP buckets with a lockout after 8 failures in a 15-minute window.
- Private API responses use no-store cache headers. The admin assets are served by the same Worker origin.
- Device label and User-Agent are display-only and never authenticate a request.

## Required D1 migrations

Apply in order: `schema.sql`, `migrations/002_admin_devices.sql`, `migrations/003_admin_auth_attempts.sql`.

## Required Worker secrets

- `ADMIN_PASSWORD_HASH`: `saltHex:310000:derivedKeyHex` (PBKDF2-SHA-256, 16-byte salt, 32-byte derived key).
- `ADMIN_ENROLLMENT_SECRET`: a random secret with at least 32 characters. Do not commit or paste it into chat.

Generate the password hash locally with Node.js:

```js
const { webcrypto } = require("node:crypto");
const crypto = webcrypto;
const password = process.env.OL_ADMIN_PASSWORD;
if (!password || password.length < 16) throw new Error("Use a password of at least 16 characters.");
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 310000 }, key, 256);
const hex = b => Buffer.from(b).toString("hex");
console.log(`${hex(salt)}:310000:${hex(bits)}`);
```

Set secrets with Wrangler or the Cloudflare dashboard. Never commit them. Configure a real HTTPS `ADMIN_ORIGIN`, create a D1 database, replace the example database identifiers, and deploy only after reviewing the environment.

## Important limitations in this first API increment

- This Worker is source code only; it has not been deployed and does not change the live AI Worker.
- The admin list endpoint is read-only. Order creation, decisions, SMS, R2 file access, and device revocation UI are not implemented yet.
- Enrollment must be performed once on each of the owner's two devices. Keep the enrollment secret private. The second successful enrollment closes enrollment automatically because the active-device count reaches two.
- To replace a device later, an owner-controlled recovery/re-enrollment procedure and device revocation operation must be added before production use.
