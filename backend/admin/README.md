# OfficeLab Admin Panel

Responsive Persian/RTL admin interface served from the dedicated same-origin Cloudflare Worker at `/admin/`.

## Features
- Device-bound login and first-time enrollment.
- Order dashboard with status counts, search and status filter.
- Order details, service-specific request data, customer note, deadline and event timeline.
- Private attachment downloads through authenticated Worker endpoints.
- Accept/reject pending orders (rejection reason required).
- Complete/cancel eligible orders.
- Per-order SMS outbox state and manual retry for failed messages.
- View enrolled devices and revoke the other device.

## Security
The browser stores no admin password, session token or device credential in localStorage/sessionStorage. The Worker owns authentication, session validation, authorization, file access and state transitions. UI output uses text nodes/textContent for customer-supplied values. The login form is intentionally visible publicly; protected data/API routes require an active server-side session and device.

## Local development
See `backend/orders/worker/SETUP.md` for D1/R2 bindings, Worker configuration, secrets and deployment prerequisites. The panel has not been deployed.
