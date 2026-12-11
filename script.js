const menuToggle = document.getElementById("menuToggle");
const nav = document.getElementById("nav");
menuToggle?.addEventListener("click", () => {
  const isOpen = nav.classList.toggle("open");
  menuToggle.setAttribute("aria-expanded", String(isOpen));
});
nav?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    nav.classList.remove("open");
    menuToggle?.setAttribute("aria-expanded", "false");
  });
});
document.getElementById("year").textContent = new Date().getFullYear();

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

  if (!launcher || !panel || !form || !input || !messagesElement) return;

  const conversation = [];
  let sending = false;

  function setOpen(open) {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) input.focus();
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
  }

  launcher.addEventListener("click", () => setOpen(panel.hidden));
  closeButton?.addEventListener("click", () => setOpen(false));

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
    if (conversation.length > 12) conversation.shift();
    addMessage("user", text);
    input.value = "";
    setSending(true);

    const typing = addMessage("assistant", "در حال نوشتن پاسخ...", "typing");

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: conversation })
      });

      const data = await response.json();
      typing.remove();

      if (!response.ok) {
        throw new Error(data.error || "ارتباط با دستیار برقرار نشد.");
      }

      const answer = typeof data.reply === "string" && data.reply.trim()
        ? data.reply
        : "پاسخی دریافت نشد. لطفاً دوباره تلاش کن.";

      conversation.push({ role: "assistant", content: answer });
      if (conversation.length > 12) conversation.shift();
      addMessage("assistant", answer);
    } catch (error) {
      typing.remove();
      addMessage("assistant",
        "متأسفانه الان نتونستم پاسخ بگیرم. لطفاً چند لحظه دیگه دوباره امتحان کن. (" +
        (error.message || "خطای ارتباط") + ")",
        "error"
      );
    } finally {
      setSending(false);
      input.focus();
    }
  });
})();
