# OfficeLab Admin UI

This folder contains the admin interface shell only. It is not a working authentication system and must not be published as a public GitHub Pages path.

## Hosting requirement

Serve these assets from the same HTTPS origin as the admin API, using a dedicated Worker route or equivalent trusted server. The public GitHub Pages site must not host this folder as an accessible admin panel. The Worker must serve the UI only after routing requests appropriately; API authorization remains mandatory even if the UI is hidden.

## API contract expected by admin.js

- `POST /api/admin/login` — JSON body `{"password":"..."}`; on success, set a Secure, HttpOnly, SameSite=Strict session cookie and return `{"authenticated":true,"deviceLabel":"..."}`.
- `GET /api/admin/session` — return `{"authenticated":true,"deviceLabel":"..."}` only for a valid session linked to an active enrolled device; otherwise return 401.
- `POST /api/admin/logout` — revoke the current session server-side and clear the cookie.
- `GET /api/admin/orders` — return authorized order summaries and counts, for example `{"counts":{"pending":0,"accepted":0,"rejected":0},"orders":[]}`.

All endpoints must validate the session server-side. The orders endpoint must never rely on client-side checks. Use CSRF protection for state-changing requests, rate-limit login attempts, return generic authentication errors, and set no-store cache headers on private responses.

## Device enrollment

Initial enrollment is a separate, owner-controlled process requiring the admin password and a one-time enrollment secret. It must create random device credentials and store only their cryptographic hashes in D1. Enrollment must stop after the two intended devices are enrolled. A device name or user-agent string is only a human-readable label, never an authenticator.

## Current limitations

- No Worker routes or database bindings are implemented by these UI files.
- No live login, session, order loading, approval/rejection actions, file access, or SMS sending is enabled.
- Do not enter a real password on this UI until the matching trusted Worker API has been deployed and verified.
