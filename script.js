const menuToggle = document.getElementById("menuToggle");
const nav = document.getElementById("nav");

menuToggle?.addEventListener("click", () => {
  if (!nav) return;
  const isOpen = nav.classList.toggle("open");
  menuToggle.setAttribute("aria-expanded", String(isOpen));
});

nav?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    nav.classList.remove("open");
    menuToggle?.setAttribute("aria-expanded", "false");
  });
});

const yearElement = document.getElementById("year");
if (yearElement) {
  yearElement.textContent = String(new Date().getFullYear());
}

// OfficeLab AI Assistant
(() => {
  const endpoint = "https://officelab-ai.alipourgholi236.workers.dev/";
  const launcher = document.getElementById("aiChatLauncher");
  const panel = document.getElementById("aiChatPanel");
  const closeButton = document.getElementById("aiChatClose");
  const form = document.getElementById("aiChatForm");
  const input = document.getElementById("aiChatInput");
  const sendButton = document.getElementById("aiChatSend");
  const messagesElement = document.getElementById("aiChatMessages");

  if (!launcher || !panel || !form || !input || !sendButton || !messagesElement) {
    return;
  }

  const conversation = [];
  const maxHistoryMessages = 12;
  let sending = false;

  function setOpen(open) {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) input.focus();
    else launcher.focus();
  }

  function addMessage(role, text, extraClass = "") {
    const row = document.createElement("div");
    row.className = "ai-chat-message " + role + (extraClass ? " " + extraClass : "");

    const bubble = document.createElement("div");
    bubble.className = "ai-chat-bubble";
    bubble.textContent = text;

    row.appendChild(bubble);
    messagesElement.appendChild(row);
    messagesElement.scrollTop = messagesElement.scrollHeight;
    return row;
  }

  function setSending(value) {
    sending = value;
    sendButton.disabled = value;
    input.disabled = value;
    form.classList.toggle("is-sending", value);
    sendButton.setAttribute("aria-busy", String(value));
  }

  function trimConversation() {
    while (conversation.length > maxHistoryMessages) {
      conversation.shift();
    }
  }

  launcher.addEventListener("click", () => setOpen(panel.hidden));
  closeButton?.addEventListener("click", () => setOpen(false));

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      setOpen(false);
    }
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const text = input.value.trim();
    if (!text || sending) return;

    conversation.push({ role: "user", content: text });
    trimConversation();

    addMessage("user", text);
    input.value = "";
    setSending(true);

    const typing = addMessage("assistant", "در حال نوشتن پاسخ...", "typing");
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 30000);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: conversation }),
        signal: controller.signal
      });

      let data;
      try {
        data = await response.json();
      } catch {
        throw new Error("پاسخ معتبری از سرویس دریافت نشد.");
      }

      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? "تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کن."
            : "ارتباط با دستیار برقرار نشد. لطفاً بعداً دوباره تلاش کن."
        );
      }

      const answer =
        typeof data.reply === "string" && data.reply.trim()
          ? data.reply.trim()
          : "پاسخی دریافت نشد. لطفاً دوباره تلاش کن.";

      conversation.push({ role: "assistant", content: answer });
      trimConversation();

      typing.remove();
      addMessage("assistant", answer);
    } catch (error) {
      typing.remove();

      const message =
        error.name === "AbortError"
          ? "پاسخ‌گویی بیش از حد طول کشید. لطفاً دوباره تلاش کن."
          : error instanceof TypeError
            ? "ارتباط اینترنت یا دسترسی به سرویس برقرار نشد."
            : error.message || "خطای پیش‌بینی‌نشده‌ای رخ داد.";

      // پیام ناموفق را از تاریخچه ارسالی حذف می‌کنیم تا در درخواست بعدی تکرار نشود.
      const lastMessage = conversation[conversation.length - 1];
      if (lastMessage?.role === "user" && lastMessage.content === text) {
        conversation.pop();
      }

      addMessage("assistant", message, "error");
    } finally {
      window.clearTimeout(timeoutId);
      setSending(false);
      if (!panel.hidden) input.focus();
    }
  });
})();


// Customer order submission (activate after the dedicated Worker is deployed).
(() => {
  const form = document.getElementById("customerOrderForm");
  if (!form) return;
  const serviceSelect = document.getElementById("orderServiceType");
  const submitButton = document.getElementById("submitOrderButton");
  const status = document.getElementById("orderFormStatus");
  const filesInput = document.getElementById("orderFiles");
  const ORDER_API_BASE = "https://REPLACE_WITH_ADMIN_WORKER_DOMAIN";
  const apiReady = ORDER_API_BASE.startsWith("https://") && !ORDER_API_BASE.includes("REPLACE_WITH");
  submitButton.disabled = !apiReady;
  if (apiReady) status.textContent = "فرم آماده ارسال است. پس از بررسی اطلاعات، سفارش برای آفیس‌لب ارسال می‌شود.";

  function updateServiceFields() {
    for (const type of ["powerpoint", "word", "excel"]) {
      const panel = document.getElementById(type + "Fields");
      const active = serviceSelect.value === type;
      panel?.classList.toggle("hidden", !active);
      panel?.querySelectorAll("[data-required]").forEach(field => { field.required = active; });
    }
  }
  serviceSelect.addEventListener("change", updateServiceFields);
  updateServiceFields();

  filesInput.addEventListener("change", () => {
    const files = Array.from(filesInput.files || []);
    if (files.length > 5 || files.some(file => file.size > 10 * 1024 * 1024)) {
      status.textContent = "حداکثر ۵ فایل و حداکثر ۱۰ مگابایت برای هر فایل مجاز است.";
      filesInput.value = "";
    } else {
      status.textContent = apiReady ? "فایل‌ها بررسی اولیه شدند؛ می‌توانی سفارش را ارسال کنی." : "سامانه ثبت آنلاین هنوز فعال نشده است.";
    }
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!apiReady) {
      status.textContent = "ثبت آنلاین هنوز فعال نشده است. لطفاً از پشتیبانی آفیس‌لب استفاده کن.";
      return;
    }
    const files = Array.from(filesInput.files || []);
    if (files.length > 5 || files.some(file => file.size > 10 * 1024 * 1024)) {
      status.textContent = "تعداد یا حجم فایل‌های پیوست بیشتر از حد مجاز است.";
      return;
    }
    const details = {};
    document.querySelectorAll("#" + serviceSelect.value + "Fields [data-detail]").forEach(field => {
      if (field.value.trim()) details[field.dataset.detail] = field.value.trim();
    });
    const data = new FormData(form);
    data.set("details", JSON.stringify(details));
    submitButton.disabled = true;
    submitButton.textContent = "در حال ارسال…";
    status.textContent = "در حال ارسال امن سفارش و فایل‌ها…";
    try {
      const response = await fetch(ORDER_API_BASE + "/api/public/orders", {
        method: "POST",
        body: data,
        mode: "cors",
        credentials: "omit",
        cache: "no-store"
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const messages = {
          invalid_customer_or_service: "نام، شماره موبایل یا نوع خدمت معتبر نیست.",
          invalid_details: "جزئیات پروژه معتبر نیست.",\n          missing_service_details: "لطفاً موضوع یا کاربرد اصلی خدمت انتخاب‌شده را کامل کن.",
          invalid_files: "نوع، تعداد یا حجم یکی از فایل‌ها مجاز نیست.",
          file_signature_mismatch: "محتوای یکی از فایل‌ها با پسوند آن مطابقت ندارد.",
          rate_limited: "تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کن.",
          order_service_not_configured: "سامانه سفارش هنوز در سرور پیکربندی نشده است."
        };
        throw new Error(messages[result.error] || "ثبت سفارش انجام نشد. اطلاعات را بررسی و دوباره تلاش کن.");
      }
      status.textContent = "سفارش با موفقیت ثبت شد. کد پیگیری: " + result.orderCode + "؛ این کد را نگه دار.";
      form.reset();
      updateServiceFields();
    } catch (error) {
      status.textContent = error.message || "ارتباط با سرور برقرار نشد. کمی بعد دوباره تلاش کن.";
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "ثبت سفارش آنلاین";
    }
  });
})();
