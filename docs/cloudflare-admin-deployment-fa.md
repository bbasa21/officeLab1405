# استقرار بک‌اند مدیریت آفیس‌لب روی Cloudflare

این Worker برای API مدیریت، دیتابیس D1 و فایل‌های خصوصی مشتریان در R2 طراحی شده است. این راهنما را کامل انجام بده؛ صرف اضافه‌شدن فایل‌ها به GitHub به معنی فعال‌شدن بک‌اند نیست.

## پیش‌نیازها

- حساب Cloudflare با دسترسی Workers، D1 و R2
- Node.js نسخه LTS و Wrangler
- دسترسی Deploy به Worker
- دسترسی به تنظیمات مخزن GitHub Pages

## ۱) آماده‌سازی محلی

در ریشه مخزن:

```powershell
npm install --global wrangler
wrangler login
```

## ۲) ساخت دیتابیس و فضای فایل

```powershell
wrangler d1 create officelab-production
wrangler r2 bucket create officelab-customer-files
```

خروجی دستور D1 شامل `database_id` است. آن مقدار را جایگزین `REPLACE_WITH_D1_DATABASE_ID` در `wrangler.toml` کن. نام دیتابیس و باکت را در صورت تغییر، در همان فایل هماهنگ کن.

سپس migration را اجرا کن:

```powershell
wrangler d1 migrations apply officelab-production --remote
```

## ۳) تعریف رمز مدیر

یک گذرواژه قوی حداقل ۱۴ کاراکتری انتخاب کن. هش PBKDF2 با ۳۱۰٬۰۰۰ دور و salt تصادفی تولید می‌شود. در PowerShell:

```powershell
$secure = Read-Host "Admin password" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  $plain | node worker/scripts/hash-admin-password.mjs
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  Remove-Variable plain -ErrorAction SilentlyContinue
}
```

خروجی دو مقدار `ADMIN_PASSWORD_SALT` و `ADMIN_PASSWORD_HASH` می‌دهد. هرکدام را جداگانه به‌عنوان Secret ثبت کن:

```powershell
wrangler secret put ADMIN_EMAIL
wrangler secret put ADMIN_PASSWORD_SALT
wrangler secret put ADMIN_PASSWORD_HASH
```

هنگام اجرای هر دستور، مقدار مربوطه را در ورودی امن Wrangler وارد کن. ایمیل مدیر باید با ایمیلی که در صفحه ورود وارد می‌کنی یکسان باشد.

## ۴) تنظیم مبدأ مجاز و انتشار Worker

در `wrangler.toml` مقدار `ADMIN_ORIGIN` باید دقیقاً مبدأ سایت باشد، بدون مسیر و اسلش انتهایی. برای GitHub Pages فعلی:

`https://bbasa21.github.io`

سپس:

```powershell
wrangler deploy
```

در خروجی، آدرس Worker شبیه `https://officelab-admin.<account-subdomain>.workers.dev` نمایش داده می‌شود.

## ۵) اتصال پنل به Worker

فایل `admin/config.js` را باز کن و مقدار را با آدرس واقعی Worker جایگزین کن:

```js
window.OFFICELAB_ADMIN_API = "https://officelab-admin.YOUR-SUBDOMAIN.workers.dev";
```

این فایل را commit و push کن تا GitHub Pages به‌روزرسانی شود. در Cloudflare، مقدار `ADMIN_ORIGIN` و در `config.js` آدرس Worker باید دقیق باشند.

## ۶) آزمون

- آدرس `https://YOUR-WORKER.workers.dev/health` باید JSON با `ok: true` بدهد.
- صفحه `https://bbasa21.github.io/officeLab1405/admin/` را باز کن.
- با ایمیل و گذرواژه مدیر وارد شو.
- نمای کلی باید آمار صفر و سه خدمت اولیه را نشان دهد.
- سفارش آزمایشی و فایل پیوست را فقط پس از تکمیل فرم عمومی سفارش و بررسی محدودیت فایل تست کن.

## مرزهای امنیتی و کارهای باقی‌مانده

- توکن نشست در حافظه همان صفحه نگهداری می‌شود و با بارگذاری مجدد صفحه از بین می‌رود؛ این رفتار عمدی است تا توکن در localStorage ذخیره نشود.
- API فقط درخواست‌هایی را می‌پذیرد که Origin آن‌ها دقیقاً برابر `ADMIN_ORIGIN` باشد. احراز هویت با Bearer token تصادفی ۲۵۶ بیتی، ذخیره هش توکن در D1 و انقضای ۱۲ ساعته انجام می‌شود.
- Device Name مرورگر را نمی‌توان به‌صورت قابل اعتماد خواند یا جعل‌ناپذیر کرد. ثبت دستگاه مجاز و تأیید دستی دستگاه جدید هنوز باید به‌عنوان مرحله مستقل اضافه شود؛ نام دستگاه به‌تنهایی نباید اجازه ورود بدهد.
- endpoint ثبت سفارش عمومی `POST /api/orders` آماده است؛ فرم سفارش سایت هنوز باید به آن متصل شود.
- دانلود فایل از مسیر محافظت‌شده API انجام می‌شود؛ URL عمومی R2 ساخته نمی‌شود.
- پیش از استفاده واقعی، محدودیت نرخ سفارش عمومی، CAPTCHA/ضدربات، اسکن بدافزار فایل‌ها، سیاست نگهداری داده، بکاپ D1/R2 و آزمون بازیابی را تکمیل کن.
- در صورت نیاز به دستگاه‌های متعدد، MFA، نقش‌های مدیریتی چندگانه یا اتصال مستقیم دستیار هوشمند به تنظیمات جدید، باید جداگانه پیاده‌سازی و آزمون شوند.

**هشدار:** تا زمانی که D1، R2، Secrets و Worker واقعاً در حساب Cloudflare مستقر نشده‌اند، پنل عملیاتی نیست و نباید اطلاعات واقعی مشتریان را وارد کرد.
