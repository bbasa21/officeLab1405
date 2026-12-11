# OfficeLab D1 and Worker setup (manual, not deployed)

This guide prepares the dedicated admin Worker without touching the existing AI Worker or GitHub Pages deployment.

## 0. Prerequisites

- Cloudflare account with Workers and D1 access.
- Node.js and Wrangler installed locally.
- Run commands from the repository root.
- Do not put passwords, API keys, or enrollment secrets in Git files, chat, or shell command arguments.

## 1. Create the D1 database

```powershell
npx wrangler d1 create officelab-orders
```

Copy the returned database UUID. This creates an empty database only; it does not deploy the Worker.

## 2. Prepare a local Wrangler config

Copy the example to a local, untracked config file:

```powershell
Copy-Item .\backend\orders\worker\wrangler.toml.example .\backend\orders\worker\wrangler.toml
```

Edit the local `wrangler.toml`:
- Replace `REPLACE_WITH_D1_DATABASE_NAME` with `officelab-orders`.
- Replace `REPLACE_WITH_D1_DATABASE_ID` with the UUID from step 1.
- Set `ADMIN_ORIGIN` to the final HTTPS origin that will host this Worker, with no trailing slash.

Do not commit the local `wrangler.toml`; it contains environment-specific identifiers. The example file remains safe to commit.

## 3. Apply the D1 schema and migrations

Run from the repository root:

```powershell
npx wrangler d1 execute officelab-orders --remote --file=backend/orders/schema.sql
npx wrangler d1 execute officelab-orders --remote --file=backend/orders/migrations/002_admin_devices.sql
npx wrangler d1 execute officelab-orders --remote --file=backend/orders/migrations/003_admin_auth_attempts.sql
```

Verify tables:

```powershell
npx wrangler d1 execute officelab-orders --remote --command="SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

Expected application tables: `orders`, `order_events`, `order_files`, `sms_outbox`, `admin_devices`, `admin_sessions`, `admin_auth_attempts`.

## 4. Set secrets without committing them

Generate a PBKDF2 hash locally. In PowerShell 7, this prompts for the admin password without echoing it and prints only the encoded hash:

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
    $hex = [Convert]::ToHexString($salt).ToLowerInvariant()
    $keyHex = [Convert]::ToHexString($key).ToLowerInvariant()
    ('{0}:310000:{1}' -f $hex, $keyHex)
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

Generate a separate one-time enrollment secret (64 hex characters):

```powershell
$enrollmentSecret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
$enrollmentSecret
```

Set it as another Worker secret:

```powershell
npx wrangler secret put ADMIN_ENROLLMENT_SECRET --config backend/orders/worker/wrangler.toml
```

Keep the enrollment secret in a password manager until both intended devices are enrolled. Never send it in chat or commit it. The Worker does not currently implement a recovery flow for replacing a lost device.

## 5. Deploy only after reviewing the final origin

The Worker and its static assets are separate from the current AI Worker. Before deploying, ensure the Wrangler config's `ADMIN_ORIGIN` exactly matches the HTTPS origin Cloudflare will assign or the custom domain you attach.

```powershell
npx wrangler deploy --config backend/orders/worker/wrangler.toml
```

Do not deploy until the origin, D1 binding, migrations, and secrets are correct. After deployment, open `/admin/` on the first device and use the enrollment form. Repeat on the second device. A third device must be rejected.

## 6. Current scope

The first API increment supports device enrollment, login, session validation, logout, and read-only order listing. It does not yet create customer orders, approve/reject them, upload/download private files, send SMS, or revoke a device. Do not treat this as a complete production order system yet.
