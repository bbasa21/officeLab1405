/* Admin UI contract. Authentication and authorization must be enforced by the same-origin Worker.
   No password, session token, or device credential is stored in localStorage/sessionStorage. */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const loginView = $("loginView");
  const dashboardView = $("dashboardView");
  const loginForm = $("loginForm");
  const enrollView = $("enrollView");
  const enrollForm = $("enrollForm");
  const loginButton = $("loginButton");
  const loginMessage = $("loginMessage");
  const dashboardMessage = $("dashboardMessage");
  const ordersList = $("ordersList");

  async function api(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {})
      },
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.message || "درخواست انجام نشد.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function showLogin(message = "") {
    dashboardView.classList.add("hidden");
    enrollView.classList.add("hidden");
    loginView.classList.remove("hidden");
    loginMessage.textContent = message;
    $("adminPassword").value = "";
  }

  function showEnrollment() {
    loginView.classList.add("hidden");
    dashboardView.classList.add("hidden");
    enrollView.classList.remove("hidden");
    $("enrollMessage").textContent = "";
  }

  function showDashboard(session) {
    loginView.classList.add("hidden");
    enrollView.classList.add("hidden");
    dashboardView.classList.remove("hidden");
    $("deviceLabel").textContent = session.deviceLabel
      ? "دستگاه تأییدشده: " + session.deviceLabel
      : "دستگاه تأییدشده";
  }

  function renderOrders(orders) {
    ordersList.replaceChildren();
    if (!Array.isArray(orders) || orders.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "هنوز سفارشی ثبت نشده است.";
      ordersList.append(empty);
      return;
    }

    for (const order of orders) {
      const card = document.createElement("article");
      card.className = "order-card";
      const title = document.createElement("h3");
      title.textContent = (order.orderCode || "سفارش") + " · " + (order.customerName || "مشتری");
      const detail = document.createElement("p");
      detail.textContent = [order.serviceLabel, order.statusLabel, order.createdAtLabel]
        .filter(Boolean).join("  |  ");
      card.append(title, detail);
      ordersList.append(card);
    }
  }

  async function loadOrders() {
    dashboardMessage.textContent = "";
    $("refreshButton").disabled = true;
    try {
      const data = await api("/api/admin/orders");
      const orders = Array.isArray(data.orders) ? data.orders : [];
      renderOrders(orders);
      $("pendingCount").textContent = String(data.counts?.pending ?? "—");
      $("acceptedCount").textContent = String(data.counts?.accepted ?? "—");
      $("rejectedCount").textContent = String(data.counts?.rejected ?? "—");
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        showLogin("نشست معتبر نیست یا این دستگاه مجوز دسترسی ندارد. دوباره وارد شو.");
        return;
      }
      dashboardMessage.textContent = "ارتباط با سرور برقرار نشد. کمی بعد دوباره تلاش کن.";
      renderOrders([]);
    } finally {
      $("refreshButton").disabled = false;
    }
  }

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    loginMessage.textContent = "";
    loginButton.disabled = true;
    loginButton.textContent = "در حال بررسی…";
    try {
      const password = $("adminPassword").value;
      const session = await api("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ password })
      });
      if (!session.authenticated) throw new Error("ورود تأیید نشد.");
      showDashboard(session);
      await loadOrders();
    } catch (error) {
      loginMessage.textContent = error.status === 403
        ? "این دستگاه مجاز نیست یا هنوز ثبت نشده است."
        : "ورود انجام نشد. رمز را بررسی کن یا بعداً دوباره تلاش کن.";
    } finally {
      loginButton.disabled = false;
      loginButton.textContent = "ورود امن";
    }
  });

  $("showEnrollButton").addEventListener("click", showEnrollment);
  $("backToLoginButton").addEventListener("click", () => showLogin());

  enrollForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("enrollButton");
    const message = $("enrollMessage");
    button.disabled = true;
    button.textContent = "در حال ثبت…";
    message.textContent = "";
    try {
      const result = await api("/api/admin/enroll", {
        method: "POST",
        body: JSON.stringify({
          password: $("enrollPassword").value,
          enrollmentSecret: $("enrollmentSecret").value,
          deviceLabel: $("deviceLabelInput").value
        })
      });
      if (!result.authenticated) throw new Error("Enrollment failed");
      enrollForm.reset();
      showDashboard(result);
      await loadOrders();
    } catch (error) {
      message.textContent = error.status === 403
        ? "ظرفیت ثبت دستگاه تکمیل شده یا ثبت مجاز نیست."
        : "ثبت انجام نشد. اطلاعات را بررسی کن و دوباره تلاش کن.";
    } finally {
      button.disabled = false;
      button.textContent = "ثبت امن دستگاه";
    }
  });

  $("refreshButton").addEventListener("click", loadOrders);

  $("logoutButton").addEventListener("click", async () => {
    $("logoutButton").disabled = true;
    try {
      await api("/api/admin/logout", { method: "POST" });
    } catch (_) {
      // The server must revoke the cookie/session; the UI still returns to login.
    } finally {
      $("logoutButton").disabled = false;
      showLogin("از پنل خارج شدی.");
    }
  });

  async function restoreSession() {
    try {
      const session = await api("/api/admin/session");
      if (session.authenticated) {
        showDashboard(session);
        await loadOrders();
      }
    } catch (_) {
      // Unauthenticated visitors remain on the login view.
    }
  }

  restoreSession();
})();
