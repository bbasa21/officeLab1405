# OfficeLab Order System — database foundation

This directory contains the first database migration for the order workflow.

## Tables

- `orders`: customer details, service-specific JSON details, current status and rejection reason.
- `order_events`: append-only order history.
- `order_files`: private R2 object metadata. The object key is never a public URL.
- `sms_outbox`: durable SMS queue with deduplication and retry state. An SMS failure must not roll back or delete an order.

## Status rules

Allowed statuses: `pending`, `accepted`, `rejected`, `completed`, `cancelled`.

A rejected order must have a non-empty `rejection_reason`. The API must enforce valid transitions and write an `order_events` row in the same D1 batch as each status change.

## Deployment prerequisites

1. Create a Cloudflare D1 database and apply `schema.sql`.
2. Create a private Cloudflare R2 bucket for order attachments.
3. Bind D1 and R2 to a dedicated order API Worker. Do not expose R2 objects through public URLs.
4. Configure admin authentication and SMS.ir production credentials as Worker secrets. Never put secrets in GitHub Pages JavaScript.
5. Confirm SMS.ir production template IDs and transactional delivery before enabling live notifications.

No production API or customer-facing order form is enabled by this migration alone.
