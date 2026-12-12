# OfficeLab Order/Admin Worker (source only; not deployed)

A dedicated same-origin Worker for the private admin UI/API and a narrowly scoped public order-submission endpoint. It is separate from the existing AI Worker.

## Static smoke tests

From the repository root, run `node --test backend/orders/worker/tests/smoke.test.mjs`. These dependency-free checks cover JavaScript parsing, mobile-number normalization, schema guardrails and route presence; they do not replace Cloudflare staging integration tests.

## Routes

### Public website
- `POST /api/public/orders`: accepts multipart form data from the exact `PUBLIC_ORIGIN`; validates customer fields, service details, and up to 5 files (10 MiB/file, 25 MiB aggregate); stores attachments in private R2; creates the order, initial event, and optional admin SMS outbox item.
- `OPTIONS /api/public/orders`: CORS preflight for the configured public site origin.

### Admin
- `GET /admin/`: admin interface (login screen is public; data APIs require authentication).
- `POST /api/admin/enroll`: first-time device enrollment; admin password + enrollment secret; maximum two active devices.
- `POST /api/admin/login`, `GET /api/admin/session`, `POST /api/admin/logout`.
- `GET /api/admin/orders`: filtered list and status counts.
- `GET /api/admin/orders/OL-12345`: order details, structured fields, event history and attachment metadata.
- `POST /api/admin/orders/OL-12345/decision`: accept or reject a pending order; rejection requires a reason.
- `POST /api/admin/orders/OL-12345/status`: mark an accepted order completed, or cancel a pending/accepted order.
- `GET /api/admin/files/{fileId}`: authenticated private file download.
- `GET /api/admin/devices`, `POST /api/admin/devices/{deviceId}/revoke`: list devices and revoke the other enrolled device (the current session's device cannot revoke itself).

## Order workflow

Statuses: `pending`, `accepted`, `rejected`, `completed`, `cancelled`. A rejection reason is mandatory. Customer input cannot set or change status. Order numbers are allocated from the D1 counter starting at `OL-10025`. Every create/decision/status change writes an `order_events` history record. The public submission endpoint is throttled per source IP.

## Private files

R2 objects use random internal keys and are not exposed through public URLs. The admin download route checks the current server-side session before streaming a file. Accepted extensions: PDF, DOCX, PPTX, XLSX, TXT, JPG/JPEG, PNG, WEBP. The Worker checks declared MIME, extension, size and basic file signatures. Maximum 5 files, 10 MiB each, 25 MiB aggregate. This is not malware scanning; files should still be handled cautiously.

## SMS queue

When the relevant template ID and recipient are configured, order creation/decision inserts a durable `sms_outbox` row. The scheduled Worker handler runs every five minutes and sends SMS.ir Verify messages using `SMS_IR_API_KEY`; failures are retried with backoff up to five attempts. SMS submission is asynchronous and does not roll back an order. The `sent` state means SMS.ir accepted the Verify request; it is not a handset delivery receipt.

Required Worker secrets:
- `ADMIN_PASSWORD_HASH`
- `ADMIN_ENROLLMENT_SECRET`
- `SMS_IR_API_KEY` (only after the SMS.ir production account/templates are approved)

Worker vars:
- `ADMIN_ORIGIN`: exact HTTPS origin hosting this Worker/admin panel.
- `PUBLIC_ORIGIN`: exact GitHub Pages origin, currently `https://bbasa21.github.io`.

Optional SMS Worker secrets:
- `SMS_ADMIN_PHONE`: admin mobile in 09xxxxxxxxx format.
- `SMS_TEMPLATE_NEW_ORDER`, `SMS_TEMPLATE_ACCEPTED`, `SMS_TEMPLATE_REJECTED`: approved SMS.ir Verify template IDs. The code expects parameter names `ORDERID`, `FULLNAME`, `PHONE`, and `REASON` as applicable. Verify exact parameter names and provider delivery eligibility before enabling production.

## Security properties

- Password hash is PBKDF2-HMAC-SHA-256 (310,000 iterations); only the encoded hash is a Worker secret.
- Device/session credentials are 256-bit random tokens; D1 stores SHA-256 hashes only.
- Cookies are Secure, HttpOnly, SameSite=Strict, Path=/; sessions expire after 12 hours.
- Admin POST requests require exact HTTPS Origin match. Admin API responses are no-store.
- Login/enrollment use D1-backed IP lockout after 8 failures in a 15-minute window.
- Device labels and User-Agent hints are informational only.
- Customer endpoint accepts only the configured website Origin and does not use admin cookies.
- No secrets belong in GitHub Pages JavaScript or repository files.

## Required D1 migrations

Apply in this order:
1. `backend/orders/schema.sql`
2. `backend/orders/migrations/002_admin_devices.sql`
3. `backend/orders/migrations/003_admin_auth_attempts.sql`
4. `backend/orders/migrations/004_order_submission.sql`

## Remaining production gates

- This Worker is source code only and has not been deployed.
- Create the D1 database and private R2 bucket, bind both, configure the exact Worker domain and secrets.
- Configure the public site script's `ORDER_API_BASE` to the final Worker origin.
- Confirm SMS.ir production templates, parameter names, transactional permissions and recipient delivery before setting SMS variables/secrets.
- Perform integration tests against a staging D1/R2 environment, including file downloads, decision races, SMS provider errors, rate limits and device revocation.
- Device recovery/replacement needs a separately documented owner-controlled procedure before production launch.
- No real SMS is sent unless the production API key and all matching template configuration are set.
