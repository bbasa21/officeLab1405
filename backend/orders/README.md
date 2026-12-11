# OfficeLab Order System — database foundation

This directory contains database migrations for the order workflow and admin-device allowlist.

## Tables

- `orders`: customer details, service-specific JSON details, current status and rejection reason.
- `order_events`: append-only order history.
- `order_files`: private R2 object metadata. The object key is never a public URL.
- `sms_outbox`: durable SMS queue with deduplication and retry state. An SMS failure must not roll back or delete an order.
- `admin_devices`: explicitly enrolled admin devices. The device label and user-agent hint are informational only; authentication relies on a random device credential whose hash is stored server-side.
- `admin_sessions`: revocable, expiring sessions associated with an enrolled device. Only token hashes are stored.

## Status rules

Allowed order statuses: `pending`, `accepted`, `rejected`, `completed`, `cancelled`.

A rejected order must have a non-empty `rejection_reason`. The API must enforce valid transitions and write an `order_events` row in the same D1 batch as each status change.

## Admin access model

- The admin panel is intended for the owner's current phone and computer.
- A device name, browser user-agent, IP address, or screen size is never accepted as proof of identity; these values can be changed or spoofed.
- The server verifies a high-entropy random device credential and a separate expiring session. Only hashes of these credentials belong in D1.
- Initial enrollment must require the admin password plus a one-time enrollment secret. After the two intended devices are enrolled, enrollment is disabled.
- A new device remains denied until the owner deliberately re-enables enrollment and approves it. Revoking a device must also revoke its active sessions.
- The admin password, enrollment secret, and all signing secrets belong in server-side secrets only. Never put them in GitHub Pages JavaScript or commit them to this repository.
- Apply rate limits to password/enrollment attempts and use generic authentication errors.
- Device labels are for the owner's convenience only; they do not grant access.

The browser-to-Worker credential transport must be selected and tested before implementing the login API. The current GitHub Pages origin and the Worker origin are different origins, so cookie/CORS behavior and browser privacy restrictions must be handled deliberately. Do not assume a cross-origin cookie will work on every phone/browser.

## Migration order

1. Apply `schema.sql`.
2. Apply `migrations/002_admin_devices.sql`.

## Deployment prerequisites

1. Create a Cloudflare D1 database and apply the migrations in order.
2. Create a private Cloudflare R2 bucket for order attachments.
3. Bind D1 and R2 to a dedicated order API Worker. Do not expose R2 objects through public URLs.
4. Configure admin authentication and SMS.ir production credentials as Worker secrets. Never put secrets in GitHub Pages JavaScript.
5. Confirm SMS.ir production template IDs and transactional delivery before enabling live notifications.

These migrations do not deploy a production API, activate admin login, or enable the customer-facing order form.
