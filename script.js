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
