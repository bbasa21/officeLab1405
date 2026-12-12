# OfficeLab D1, R2 and Worker setup (manual; not deployed)

This guide prepares the dedicated order/admin Worker without touching the existing AI Worker or GitHub Pages deployment.

## Prerequisites
- Cloudflare account with Workers, D1 and R2 access.
- Node.js and Wrangler installed locally.
- Run commands from the repository root.
- Never put passwords, API keys, or enrollment secrets in Git files, chat, or shell command arguments.

## 1. Create Cloudflare resources

Create D1:
```powershell
npx wrangler d1 create officelab-orders
```
Save the returned database UUID privately.

Create a private R2 bucket:
```powershell
npx wrangler r2 bucket create officelab-order-files
```
Do not enable public access for this bucket.

## 2. Prepare local Wrangler config

Copy the example:
```powershell
Copy-Item .\backend\orders\worker\wrangler.toml.example .\backend\orders\worker\wrangler.toml
```
Edit only the untracked local file:
- D1 name: `officelab-orders`
- D1 UUID: the value returned by the create command.
- R2 bucket: `officelab-order-files` (or your chosen private bucket name).
- `ADMIN_ORIGIN`: the exact final HTTPS origin hosting this Worker, with no trailing slash. Do not leave the example placeholder.
- Keep `PUBLIC_ORIGIN = "https://bbasa21.github.io"` for the current Pages site.

The repository .gitignore excludes this local config. Never commit it.

## 3. Apply D1 schema and migrations

Run from the repository root in order:
```powershell
npx wrangler d1 execute officelab-orders --remote --file=backend/orders/schema.sql
npx wrangler d1 execute officelab-orders --remote --file=backend/orders/migrations/002_admin_devices.sql
npx wrangler d1 execute officelab-orders --remote --file=backend/orders/migrations/003_admin_auth_attempts.sql
npx wrangler d1 execute officelab-orders --remote --file=backend/orders/migrations/004_order_submission.sql
```

Verify:
```powershell
npx wrangler d1 execute officelab-orders --remote --command="SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```
Expected app tables: `orders`, `order_events`, `order_files`, `sms_outbox`, `admin_devices`, `admin_sessions`, `admin_auth_attempts`, `order_counters`, `public_order_attempts`.

## 4. Deploy the first Worker version

The Worker must exist before Wrangler can reliably attach Worker secrets. Confirm the local config, origins, D1 and R2 bindings, then deploy:
```powershell
npx wrangler deploy --config backend/orders/worker/wrangler.toml
```
If Cloudflare reports a different Worker origin than the one in `ADMIN_ORIGIN`, update the local config to the exact reported HTTPS origin and deploy again. At this stage the static login page can load, but protected APIs return `not_configured` until the admin secrets are set.

## 5. Configure admin secrets

Generate the PBKDF2 hash locally. This PowerShell 7 script prompts without echoing the password and prints only the encoded hash. Use a password of at least 16 characters:
```powershell
$secure = Read-Host "New OfficeLab admin password (16+ characters)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  if ($plain.Length -lt 16) { throw "Password must contain at least 16 characters." }
  $salt = [Security.Cryptography.RandomNumberGenerator]::GetBytes(16)
  $derive = [Security.Cryptography.Rfc2898DeriveBytes]::new(
    $plain, $salt, 310000, [Security.Cryptography.HashAlgorithmName]::SHA256
  )
  try {
    $key = $derive.GetBytes(32)
    $saltHex = [Convert]::ToHexString($salt).ToLowerInvariant()
    $keyHex = [Convert]::ToHexString($key).ToLowerInvariant()
    ('{0}:310000:{1}' -f $saltHex, $keyHex)
  } finally { $derive.Dispose() }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  $plain = $null
  $secure = $null
}
```
Copy the one-line hash output and set it as a Worker secret:
```powershell
npx wrangler secret put ADMIN_PASSWORD_HASH --config backend/orders/worker/wrangler.toml
```

Generate a separate 32-byte random enrollment secret locally and set it:
```powershell
$enrollmentSecret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
$enrollmentSecret
npx wrangler secret put ADMIN_ENROLLMENT_SECRET --config backend/orders/worker/wrangler.toml
```
Paste the secret only into Wrangler's secure prompt. Keep it securely for device replacement. Enrollment is blocked at two active devices; if one enrolled device remains available, revoke the lost device from the panel and enroll its replacement with this secret. If both devices are lost, recovery requires a manual owner-controlled Cloudflare procedure. Never send it in chat or commit it.

## 6. Configure SMS.ir only after provider approval

Do not set the SMS production key or template IDs until SMS.ir confirms production Verify access, transactional use, delivery policy and the exact template parameter names.

Set secrets interactively:
```powershell
npx wrangler secret put SMS_IR_API_KEY --config backend/orders/worker/wrangler.toml
npx wrangler secret put SMS_ADMIN_PHONE --config backend/orders/worker/wrangler.toml
npx wrangler secret put SMS_TEMPLATE_NEW_ORDER --config backend/orders/worker/wrangler.toml
npx wrangler secret put SMS_TEMPLATE_ACCEPTED --config backend/orders/worker/wrangler.toml
npx wrangler secret put SMS_TEMPLATE_REJECTED --config backend/orders/worker/wrangler.toml
```
Use an admin number in 09xxxxxxxxx format. Template IDs must be the approved IDs from the SMS.ir panel. New-order template parameters expected by the code are `ORDERID`, `FULLNAME`, `PHONE`; accepted uses `ORDERID`; rejected uses `ORDERID`, `REASON`. Adjust code/config only after confirming the actual template variable names. Sandbox success does not prove production delivery.

## 7. Connect the public website

After the Worker is deployed and the public API has been tested, update `ORDER_API_BASE` in the website `script.js` to the exact Worker origin, for example `https://your-worker.your-subdomain.workers.dev`. Commit and publish the Pages update only after approving it. Until then, the form remains visibly disabled and does not claim that a customer order was registered.

## 8. Required staging tests before public launch

- Create orders with and without files; verify unique order codes and D1 rows.
- Try invalid phone numbers, unsupported extensions, mismatched file signatures, over-limit file counts/sizes and cross-origin requests.
- Verify R2 objects are private and cannot be fetched without an authenticated admin session.
- Accept/reject pending orders; verify rejection without a reason fails and all decisions appear in the event history.
- Verify terminal/invalid status transitions are rejected.
- Simulate SMS provider failures and confirm retries do not delete or duplicate the order.
- Verify login lockout, two-device limit, session expiry, logout and revocation.
- Test the admin panel on the enrolled phone and computer.

## Current safety boundary

The code is on a GitHub feature branch only. No Cloudflare database, bucket, Worker or production SMS integration has been created or deployed by this change. Do not treat the form as live until the public Worker origin is configured in `script.js` and the staging tests pass.
