/* OfficeLab admin UI. All authorization is enforced by the same-origin Worker. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const views = { login: $("loginView"), enroll: $("enrollView"), dashboard: $("dashboardView") };
  let currentOrder = null;
  let busy = false;

  async function api(path, options = {}) {
    const response = await fetch(path, {
      ...options, credentials: "same-origin", cache: "no-store",
      headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { const error = new Error(data.message || data.error || "درخواست انجام نشد."); error.status = response.status; throw error; }
    return data;
  }
  function show(view, message = "") {
    Object.entries(views).forEach(([key, element]) => element.classList.toggle("hidden", key !== view));
    if (view === "login") { $("loginMessage").textContent = message; $("adminPassword").value = ""; }
  }
  function node(tag, className, value) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value !== undefined && value !== null) el.textContent = String(value);
    return el;
  }
  function button(label, className, action) {
    const el = node("button", className, label); el.type = "button"; el.addEventListener("click", action); return el;
  }
  function dateLabel(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short" }).format(date);
  }
  function statusClass(status) { return "status status-" + status; }
  function showDashboard(session) {
    show("dashboard");
    $("deviceLabel").textContent = session.deviceLabel ? "دستگاه تأییدشده: " + session.deviceLabel : "دستگاه تأییدشده";
  }
  function renderOrders(orders) {
    const list = $("ordersList"); list.replaceChildren();
    if (!orders.length) { list.append(node("div", "empty-state", "سفارشی با این مشخصات پیدا نشد.")); return; }
    for (const order of orders) {
      const card = node("article", "order-card");
      const main = node("div", "order-main");
      main.append(node("h3", "", order.orderCode + " · " + order.customerName));
      main.append(node("p", "", [order.serviceLabel, order.customerPhone, dateLabel(order.createdAt)].join("  |  ")));
      const meta = node("div", "order-meta");
      meta.append(node("span", statusClass(order.status), order.statusLabel));
      meta.append(button("جزئیات", "quiet-button", () => loadOrderDetail(order.orderCode)));
      card.append(main, meta); list.append(card);
    }
  }
  async function loadOrders() {
    $("dashboardMessage").textContent = ""; $("refreshButton").disabled = true;
    const params = new URLSearchParams();
    if ($("statusFilter").value) params.set("status", $("statusFilter").value);
    if ($("searchOrders").value.trim()) params.set("q", $("searchOrders").value.trim());
    try {
      const data = await api("/api/admin/orders?" + params.toString());
      renderOrders(data.orders || []);
      for (const key of ["pending", "accepted", "rejected", "completed", "cancelled"]) $(key + "Count").textContent = String(data.counts?.[key] ?? 0);
    } catch (error) {
      if (error.status === 401) { show("login", "نشست معتبر نیست. دوباره وارد شو."); return; }
      $("dashboardMessage").textContent = "دریافت سفارش‌ها انجام نشد. اتصال سرور را بررسی کن.";
    } finally { $("refreshButton").disabled = false; }
  }
  function addField(parent, label, value) {
    const wrap = node("div", "detail-field");
    wrap.append(node("span", "detail-label", label), node("div", "detail-value", value || "—"));
    parent.append(wrap);
  }
  async function loadOrderDetail(code) {
    const panel = $("orderDetail"), content = $("orderDetailContent");
    panel.classList.remove("hidden"); content.replaceChildren(); content.append(node("div", "empty-state", "در حال دریافت جزئیات…"));
    try {
      const data = await api("/api/admin/orders/" + encodeURIComponent(code));
      currentOrder = data.order; content.replaceChildren();
      const order = data.order;
      const fields = node("div", "detail-grid");
      addField(fields, "کد سفارش", order.orderCode);
      addField(fields, "نام مشتری", order.customerName);
      addField(fields, "شماره تماس", order.customerPhone);
      addField(fields, "خدمت", order.serviceLabel);
      addField(fields, "وضعیت", order.statusLabel);
      addField(fields, "تاریخ ثبت", dateLabel(order.createdAt));
      addField(fields, "مهلت درخواستی", order.requestedDeadline || "اعلام نشده");
      addField(fields, "توضیحات مشتری", order.customerNote || "بدون توضیحات");
      if (order.rejectionReason) addField(fields, "دلیل رد", order.rejectionReason);
      content.append(fields);

      const details = node("section", "detail-block");
      details.append(node("h3", "", "جزئیات اختصاصی پروژه"));
      const entries = Object.entries(order.details || {});
      if (!entries.length) details.append(node("p", "muted", "جزئیات تکمیلی ثبت نشده است."));
      else {
        const grid = node("div", "detail-grid");
        for (const [key, value] of entries) addField(grid, key, typeof value === "object" ? JSON.stringify(value) : String(value));
        details.append(grid);
      }
      content.append(details);

      const filesBlock = node("section", "detail-block");
      filesBlock.append(node("h3", "", "فایل‌های پیوست"));
      if (!(data.files || []).length) filesBlock.append(node("p", "muted", "فایلی پیوست نشده است."));
      else {
        const fileList = node("div", "file-list");
        for (const file of data.files) {
          const a = node("a", "file-link", file.originalName + " · " + Math.ceil(file.sizeBytes / 1024) + " KB");
          a.href = "/api/admin/files/" + encodeURIComponent(file.id); a.setAttribute("download", file.originalName);
          fileList.append(a);
        }
        filesBlock.append(fileList);
      }
      content.append(filesBlock);

      const smsBlock = node("section", "detail-block");
      smsBlock.append(node("h3", "", "وضعیت پیامک‌ها"));
      if (!(data.sms || []).length) smsBlock.append(node("p", "muted", "پیامکی در صف ثبت نشده است؛ تنظیمات پیامک ممکن است هنوز فعال نباشد."));
      else {
        const smsList = node("div", "file-list");
        for (const sms of data.sms) {
          const row = node("div", "sms-row");
          const kindLabels = { new_order_admin: "اعلان سفارش جدید به مدیر", order_accepted_customer: "پیامک تأیید به مشتری", order_rejected_customer: "پیامک رد به مشتری" };
          const statusLabels = { pending: "در صف ارسال", sending: "در حال ارسال", sent: "پذیرفته‌شده توسط سرویس", failed: "ناموفق" };
          const summary = node("div", "sms-summary");
          summary.append(node("b", "", kindLabels[sms.kind] || sms.kind));
          summary.append(node("span", "status " + (sms.status === "sent" ? "status-accepted" : sms.status === "failed" ? "status-rejected" : "status-pending"), statusLabels[sms.status] || sms.status));
          summary.append(node("small", "", "تلاش: " + sms.attempts + " · " + (sms.recipientPhone || "")));
          if (sms.lastError) summary.append(node("small", "muted", "خطای ثبت‌شده: " + sms.lastError));
          row.append(summary);
          if (sms.status === "failed") row.append(button("تلاش مجدد", "quiet-button", async () => {
            try { await api("/api/admin/sms/" + encodeURIComponent(sms.id) + "/retry", { method: "POST", body: "{}" }); await loadOrderDetail(order.orderCode); }
            catch (_) { alert("درخواست تلاش مجدد انجام نشد."); }
          }));
          smsList.append(row);
        }
        smsBlock.append(smsList);
      }
      content.append(smsBlock);

      if (["pending", "accepted"].includes(order.status)) {
        const actions = node("section", "detail-block action-block");
        actions.append(node("h3", "", "اقدام مدیریتی"));
        if (order.status === "pending") {
          actions.append(button("تأیید سفارش", "primary-button action-button", () => submitDecision("accepted")));
          const rejectArea = node("div", "reject-area");
          const reason = document.createElement("textarea"); reason.id = "rejectionReason"; reason.rows = 3;
          reason.maxLength = 1000; reason.placeholder = "دلیل رد سفارش را بنویس؛ این متن برای مشتری ارسال می‌شود.";
          rejectArea.append(reason, button("رد سفارش", "danger-button", () => submitDecision("rejected")));
          actions.append(rejectArea);
          actions.append(node("p", "muted", "برای رد سفارش، وارد کردن دلیل الزامی است."));
          actions.append(button("لغو سفارش", "danger-button", () => updateStatus("cancelled")));
        } else {
          actions.append(button("علامت‌گذاری به‌عنوان تکمیل‌شده", "primary-button action-button", () => updateStatus("completed")));
          actions.append(button("لغو سفارش", "danger-button", () => updateStatus("cancelled")));
        }
        content.append(actions);
      }
      const history = node("section", "detail-block");
      history.append(node("h3", "", "تاریخچه سفارش"));
      const timeline = node("div", "timeline");
      for (const event of data.events || []) {
        const item = node("article", "timeline-item");
        item.append(node("b", "", event.message || event.eventType));
        item.append(node("p", "muted", [event.actorLabel || event.actorType, dateLabel(event.createdAt)].join(" · ")));
        timeline.append(item);
      }
      if (!timeline.childElementCount) timeline.append(node("p", "muted", "تاریخچه‌ای موجود نیست."));
      history.append(timeline); content.append(history);
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      content.replaceChildren(node("p", "form-message", "دریافت جزئیات سفارش انجام نشد."));
      if (error.status === 401) show("login", "نشست مدیریت منقضی شده است.");
    }
  }
  async function submitDecision(decision) {
    if (!currentOrder || busy) return;
    const reason = $("rejectionReason")?.value.trim() || "";
    if (decision === "rejected" && reason.length < 3) { $("rejectionReason").focus(); alert("برای رد سفارش، دلیل معتبر وارد کن."); return; }
    if (!confirm(decision === "accepted" ? "سفارش تأیید شود؟" : "سفارش با این دلیل رد شود؟")) return;
    busy = true;
    try {
      await api("/api/admin/orders/" + encodeURIComponent(currentOrder.orderCode) + "/decision", { method: "POST", body: JSON.stringify({ decision, reason }) });
      await loadOrders(); await loadOrderDetail(currentOrder.orderCode);
    } catch (_) { alert("ثبت تصمیم انجام نشد؛ وضعیت سفارش را دوباره بررسی کن."); }
    finally { busy = false; }
  }
  async function updateStatus(status) {
    if (!currentOrder || busy || !confirm(status === "completed" ? "این سفارش تکمیل‌شده علامت‌گذاری شود؟" : "این سفارش لغو شود؟")) return;
    busy = true;
    try {
      await api("/api/admin/orders/" + encodeURIComponent(currentOrder.orderCode) + "/status", { method: "POST", body: JSON.stringify({ status }) });
      await loadOrders(); await loadOrderDetail(currentOrder.orderCode);
    } catch (_) { alert("تغییر وضعیت انجام نشد."); }
    finally { busy = false; }
  }
  async function loadDevices() {
    $("devicesMessage").textContent = "";
    try {
      const data = await api("/api/admin/devices"), list = $("devicesList"); list.replaceChildren();
      if (!(data.devices || []).length) { list.append(node("div", "empty-state", "دستگاه ثبت‌شده‌ای وجود ندارد.")); return; }
      for (const device of data.devices) {
        const row = node("article", "device-card");
        const info = node("div", "");
        info.append(node("b", "", device.label + (device.id === data.currentDeviceId ? " · این دستگاه" : "")));
        info.append(node("p", "muted", "ثبت: " + dateLabel(device.createdAt) + " · آخرین فعالیت: " + dateLabel(device.lastSeenAt)));
        row.append(info);
        if (device.revokedAt) row.append(node("span", "status status-rejected", "لغوشده"));
        else if (device.id !== data.currentDeviceId) row.append(button("لغو دسترسی", "danger-button small-button", async () => {
          if (!confirm("دسترسی این دستگاه و نشست‌های آن لغو شود؟")) return;
          try { await api("/api/admin/devices/" + encodeURIComponent(device.id) + "/revoke", { method: "POST", body: "{}" }); await loadDevices(); }
          catch (_) { $("devicesMessage").textContent = "لغو دسترسی انجام نشد."; }
        }));
        else row.append(node("span", "status status-accepted", "فعال"));
        list.append(row);
      }
    } catch (error) { $("devicesMessage").textContent = error.status === 401 ? "نشست مدیریت معتبر نیست." : "فهرست دستگاه‌ها دریافت نشد."; }
  }

  $("loginForm").addEventListener("submit", async event => {
    event.preventDefault(); const btn = $("loginButton"); btn.disabled = true; btn.textContent = "در حال بررسی…";
    try { const result = await api("/api/admin/login", { method: "POST", body: JSON.stringify({ password: $("adminPassword").value }) }); showDashboard(result); await Promise.all([loadOrders(), loadDevices()]); }
    catch (_) { $("loginMessage").textContent = "ورود انجام نشد. رمز را بررسی کن یا بعداً دوباره تلاش کن."; }
    finally { btn.disabled = false; btn.textContent = "ورود امن"; }
  });
  $("showEnrollButton").addEventListener("click", () => show("enroll"));
  $("backToLoginButton").addEventListener("click", () => show("login"));
  $("enrollForm").addEventListener("submit", async event => {
    event.preventDefault(); const btn = $("enrollButton"); btn.disabled = true;
    try {
      const result = await api("/api/admin/enroll", { method: "POST", body: JSON.stringify({ password: $("enrollPassword").value, enrollmentSecret: $("enrollmentSecret").value, deviceLabel: $("deviceLabelInput").value }) });
      $("enrollForm").reset(); showDashboard(result); await Promise.all([loadOrders(), loadDevices()]);
    } catch (error) { $("enrollMessage").textContent = error.status === 403 ? "ظرفیت ثبت دستگاه تکمیل شده یا ثبت مجاز نیست." : "ثبت انجام نشد؛ اطلاعات را بررسی کن."; }
    finally { btn.disabled = false; }
  });
  $("refreshButton").addEventListener("click", loadOrders);
  $("applyFiltersButton").addEventListener("click", loadOrders);
  $("searchOrders").addEventListener("keydown", event => { if (event.key === "Enter") loadOrders(); });
  $("refreshDevicesButton").addEventListener("click", loadDevices);
  $("closeDetailButton").addEventListener("click", () => $("orderDetail").classList.add("hidden"));
  $("logoutButton").addEventListener("click", async () => {
    try { await api("/api/admin/logout", { method: "POST", body: "{}" }); } catch (_) {}
    currentOrder = null; show("login", "از پنل خارج شدی.");
  });
  async function restoreSession() {
    try { const session = await api("/api/admin/session"); if (session.authenticated) { showDashboard(session); await Promise.all([loadOrders(), loadDevices()]); } }
    catch (_) { show("login"); }
  }
  restoreSession();
})();