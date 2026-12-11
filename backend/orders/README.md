# OfficeLab Order System

This directory contains the D1 schema, migrations and dedicated Worker for the customer order workflow and private admin panel.

## Tables
- `orders`: customer details, service-specific JSON details, current status and rejection reason.
- `order_events`: order history and administrative decisions.
- `order_files`: private R2 object metadata; object keys are not public URLs.
- `sms_outbox`: durable SMS queue with deduplication and retry state.
- `admin_devices` and `admin_sessions`: enrolled devices and revocable expiring sessions.
- `admin_auth_attempts`: login/enrollment rate-limit buckets.
- `order_counters`: unique sequential order-code allocation beginning at OL-10025.
- `public_order_attempts`: per-IP public order submission throttling.

## Workflow
Allowed statuses: `pending`, `accepted`, `rejected`, `completed`, `cancelled`. Rejection requires a non-empty reason. Customers cannot set or change status. Admin decisions/status transitions create history events. SMS is queued separately and must never roll back or delete an order.

## Admin access model
- Intended for the owner's current phone and computer (maximum two active devices).
- Device name, User-Agent, IP and screen size are display/diagnostic data, never proof of identity.
- Server verifies a random device credential and separate expiring session; D1 stores hashes only.
- Initial enrollment requires the admin password plus a high-entropy enrollment secret.
- Revoking a device revokes its active sessions. A lost-device recovery procedure must be finalized before production.
- Admin secrets never belong in GitHub Pages JavaScript or repository files.

## Public order form and files
The GitHub Pages form submits multipart data to `POST /api/public/orders` on the dedicated Worker. The Worker accepts only the configured `PUBLIC_ORIGIN`, validates fields and file types/signatures, and stores attachments in a private R2 bucket. Current limits: 5 files/order, 10 MiB/file, 25 MiB aggregate. The admin download endpoint requires a valid admin session. This is basic type/signature validation, not malware scanning.

## SMS
The Worker uses SMS.ir Verify via a durable outbox and scheduled retry handler. Production SMS must remain disabled until SMS.ir confirms the production key, approved templates, variable names, transactional eligibility and delivery behavior. Template IDs and phone number are configured as Worker secrets; the API key is never sent to the browser.

## Migration order
1. `schema.sql`
2. `migrations/002_admin_devices.sql`
3. `migrations/003_admin_auth_attempts.sql`
4. `migrations/004_order_submission.sql`

## Deployment boundary
The Worker, D1 and R2 resources have not been deployed by this PR. Follow `worker/SETUP.md` for resource creation and staging verification. The website's `ORDER_API_BASE` intentionally remains a placeholder until the final Worker origin is known. No merge or deployment is implied by these source changes.
