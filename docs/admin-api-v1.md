# OfficeLab Admin API — v1

This document is the backend contract for `admin/index.html`. The current GitHub Pages repository is static HTML/CSS/JS; the dashboard is only a client interface until these endpoints are implemented by the trusted backend (Cloudflare Worker or another server-side runtime).

## Base URL and transport

- Base path: `/api/admin` on the same origin (or configure a single trusted API origin in the admin client).
- HTTPS is mandatory.
- JSON request and response bodies.
- The Worker returns an opaque random bearer token after login. The frontend keeps it in page memory only; a page reload requires a fresh login.
- The Worker stores only SHA-256(token) in D1 and expires sessions after 12 hours.
- CORS is restricted to the exact `ADMIN_ORIGIN`; API requests require the bearer token.
- Never store passwords, session IDs, API keys, or authorization tokens in browser localStorage/sessionStorage.
- Enforce authorization on every endpoint, not only in the UI.

## Authentication

### POST /login
Request: `{ "email": "admin@example.com", "password": "..." }`
Response: `{ "authenticated": true, "token": "<opaque-random-token>", "expires_at": "ISO-8601" }`
- Verify password using PBKDF2-HMAC-SHA256 with 310,000 iterations and a random salt. Secrets are configured in Worker environment variables.
- Apply rate limiting, generic error messages, audit logging, and optional MFA.
- Rotate session ID after successful authentication.

### GET /session
Response: `{ "authenticated": true, "admin": { "id": "...", "email": "..." } }` or `{ "authenticated": false }`

### POST /logout
Invalidate the server-side session. Response: `{ "ok": true }`.

## Dashboard

### GET /dashboard
Response:
```json
{
  "total_orders": 0,
  "pending_orders": 0,
  "in_progress_orders": 0,
  "completed_orders": 0
}
```

## Public order intake

### GET /api/services
Returns active services only: `{ "services": [{ "id": "...", "name": "...", "description": "...", "price": 0 }] }`.

### POST /api/orders
Accepts `multipart/form-data` with an `order` JSON field (`customer_name`, `customer_email`, `customer_phone`, `service_name`, `notes`) and repeated `files` fields. Maximum request size is 18 MiB, maximum individual file size is 8 MiB, and only the documented office-document/PDF/image MIME types are accepted. Submissions are rate-limited to 10 per source IP per hour. Returns `{ "ok": true, "order_id": "OL-..." }`.

## Orders

### GET /orders?limit=50&status=pending
Response: `{ "orders": [{ "id": "OL-1001", "customer_name": "...", "service_name": "...", "created_at": "ISO-8601", "status": "pending" }] }`

### GET /orders/:id
Response: `{ "order": { "id": "...", "customer_name": "...", "service_name": "...", "notes": "...", "attachments": [{ "name": "...", "url": "short-lived-signed-url" }] } }`

### PATCH /orders/:id
Request: `{ "status": "in_progress", "admin_note": "..." }`
Allowed states: `new`, `pending`, `in_progress`, `review`, `completed`, `cancelled`.
- Validate state transitions server-side.
- Store an immutable audit event for each change.
- Attachment retrieval is protected by the same admin bearer token; R2 bucket access remains private.

## Services and pricing

### GET /services
Response: `{ "services": [{ "id": "...", "name": "PowerPoint", "description": "...", "price": 0, "active": true }] }`

### POST /services and PUT /services/:id
Request: `{ "name": "...", "description": "...", "price": 0, "active": true }`
Validate price as a non-negative integer in the server's currency unit. Do not silently change existing customer quotes when a service price changes.

## AI assistant

### GET /assistant
Response: `{ "enabled": true, "system_prompt": "..." }`

### PUT /assistant
Request: `{ "system_prompt": "..." }`
- Only admins can read or change the prompt.
- Keep provider API keys in backend secrets, never return them to the browser.
- Log prompt revisions and support rollback.

## Settings

### GET /settings
Return only non-secret settings, e.g. `{ "site_name": "OfficeLab" }`.
Never return environment variables, secrets, password hashes, session tokens, or provider credentials.

## Required security controls

1. Server-side session validation and role checks on every route.
2. High-entropy bearer tokens, server-side session expiry/revocation, strict CORS origin allowlist, and no persistent browser token storage.
3. Strict CORS allowlist if API is hosted on another origin.
4. Rate limits on login and upload/download endpoints.
5. Input validation, output encoding, and parameterized database queries.
6. Private R2 object storage for customer uploads; enforce file size/type limits, malware scanning before production use, and authenticated downloads.
7. Audit log for logins, order changes, pricing changes, prompt edits, and admin/device enrollment.
8. Device binding may be an additional risk signal, never the sole authentication factor. Browser device names are not trustworthy identifiers.
9. Backups and tested restore procedures for order/customer data.

## Current implementation boundary

The first frontend commit deliberately does not pretend that authentication or data persistence exists. The admin page calls this API contract and displays a setup error when the backend is absent. Do not expose real customer data until the backend and security controls are deployed and tested.
