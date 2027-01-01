const composer = document.querySelector("#composer");
const input = document.querySelector("#message-input");
const sendButton = document.querySelector("#send-button");
const welcome = document.querySelector("#welcome");
const messages = document.querySelector("#messages");
const sidebar = document.querySelector("#sidebar");
const sidebarScrim = document.querySelector("#sidebar-scrim");
const modelPicker = document.querySelector("#model-picker");
const modelMenu = document.querySelector("#model-menu");
const themePicker = document.querySelector("#theme-picker");
const themeMenu = document.querySelector("#theme-menu");
const themeOptions = [...document.querySelectorAll("[data-theme-option]")];
const availableThemes = new Set(themeOptions.map((option) => option.dataset.themeOption));
const historyList = document.querySelector("#history-list");
const historyEmpty = document.querySelector("#history-empty");
const historyMenuToggle = document.querySelector("#history-menu-toggle");
const historyMenu = document.querySelector("#history-menu");
const clearConversationsButton = document.querySelector("#clear-conversations");
const modelName = "qwen3.5:4b";
const chatEndpoint = window.SOURCE_API_URL || "/api/chat";
const chatHistory = [];
let conversations = loadConversations();
let activeConversationId = null;
let currentRequestController = null;
let isGenerating = false;

function setTheme(theme) {
  if (!availableThemes.has(theme)) return;

  document.body.dataset.theme = theme;
  themeOptions.forEach((option) => {
    option.setAttribute("aria-pressed", String(option.dataset.themeOption === theme));
  });
  localStorage.setItem("source-theme", theme);
}

const savedTheme = localStorage.getItem("source-theme");
if (savedTheme && availableThemes.has(savedTheme)) {
  document.body.dataset.theme = savedTheme;
}
themeOptions.forEach((option) => {
  option.setAttribute(
    "aria-pressed",
    String(option.dataset.themeOption === document.body.dataset.theme),
  );
  option.addEventListener("click", () => {
    setTheme(option.dataset.themeOption);
    themeMenu.hidden = true;
    themePicker.setAttribute("aria-expanded", "false");
  });
});

themePicker.addEventListener("click", () => {
  const isExpanded = themePicker.getAttribute("aria-expanded") === "true";
  themePicker.setAttribute("aria-expanded", String(!isExpanded));
  themeMenu.hidden = isExpanded;
});

function resizeInput() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 150)}px`;
}

function addMessage(text, role, content) {
  const message = document.createElement("article");
  message.className = `message ${role}`;

  if (role === "assistant") {
    const avatar = document.createElement("span");
    avatar.className = "message-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = "✳";
    message.append(avatar);
  }

  const body = document.createElement("div");
  body.className = "message-body";
  if (role === "assistant") {
    const label = document.createElement("span");
    label.className = "message-label";
    label.textContent = "Source";
    body.append(label);
  }
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  body.append(paragraph);
  if (content) body.append(content);
  message.append(body);
  messages.append(message);
  return { message, paragraph };
}

function loadConversations() {
  try {
    const stored = localStorage.getItem("source-conversations");
    if (!stored) return [];

    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      throw new Error("Saved conversation data must be an array.");
    }

    return parsed
      .filter(
        (conversation) =>
          conversation &&
          typeof conversation.id === "string" &&
          typeof conversation.title === "string" &&
          Array.isArray(conversation.messages),
      )
      .map((conversation) => ({
        ...conversation,
        messages: conversation.messages.filter(
          (message) =>
            message &&
            (message.role === "user" || message.role === "assistant") &&
            typeof message.content === "string",
        ),
        updatedAt: Number(conversation.updatedAt) || 0,
      }));
  } catch (error) {
    console.error("Could not load saved conversations.", error);
    return [];
  }
}

function saveConversations() {
  localStorage.setItem("source-conversations", JSON.stringify(conversations));
}

function renderHistory() {
  historyList.replaceChildren();
  const recentConversations = [...conversations].sort(
    (first, second) => second.updatedAt - first.updatedAt,
  );
  historyEmpty.hidden = recentConversations.length > 0;
  clearConversationsButton.disabled = recentConversations.length === 0;

  recentConversations.forEach((conversation) => {
    const entry = document.createElement("div");
    entry.className = "history-entry";

    const openButton = document.createElement("button");
    openButton.className = "history-item";
    openButton.type = "button";
    openButton.dataset.chatId = conversation.id;
    openButton.setAttribute(
      "aria-current",
      String(conversation.id === activeConversationId ? "page" : "false"),
    );

    const dot = document.createElement("span");
    dot.className = "history-dot";
    dot.setAttribute("aria-hidden", "true");
    const title = document.createElement("span");
    title.textContent = conversation.title;
    openButton.append(dot, title);

    const deleteButton = document.createElement("button");
    deleteButton.className = "history-delete";
    deleteButton.type = "button";
    deleteButton.dataset.deleteChat = conversation.id;
    deleteButton.setAttribute("aria-label", `Delete ${conversation.title}`);
    deleteButton.title = "Delete conversation";
    deleteButton.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>';

    entry.append(openButton, deleteButton);
    historyList.append(entry);
  });
}

function getConversation(id) {
  return conversations.find((conversation) => conversation.id === id);
}

function closeHistoryMenu() {
  historyMenu.hidden = true;
  historyMenuToggle.setAttribute("aria-expanded", "false");
}

function resetConversationView(closeSidebarAfter = false) {
  if (currentRequestController) currentRequestController.abort();
  chatHistory.length = 0;
  activeConversationId = null;
  messages.replaceChildren();
  messages.classList.remove("has-messages");
  welcome.hidden = false;
  input.value = "";
  resizeInput();
  sendButton.disabled = true;
  renderHistory();
  if (closeSidebarAfter) closeSidebar();
}

function openConversation(id) {
  const conversation = getConversation(id);
  if (!conversation) return;

  if (currentRequestController) currentRequestController.abort();
  activeConversationId = id;
  chatHistory.splice(
    0,
    chatHistory.length,
    ...conversation.messages
      .filter((message) => !message.error && !message.failed)
      .map(({ role, content }) => ({ role, content })),
  );
  input.value = "";
  resizeInput();
  sendButton.disabled = true;
  messages.replaceChildren();
  messages.classList.add("has-messages");
  welcome.hidden = true;
  conversation.messages.forEach((message) => {
    const rendered = addMessage(message.content, message.role);
    if (message.error) rendered.message.classList.add("error");
  });
  renderHistory();
  closeSidebar();
}

function deleteConversation(id) {
  const conversation = getConversation(id);
  if (!conversation) return;
  if (!window.confirm(`Delete "${conversation.title}"? This cannot be undone.`)) return;

  conversations = conversations.filter((item) => item.id !== id);
  if (activeConversationId === id) resetConversationView();
  saveConversations();
  renderHistory();
}

function deleteAllConversations() {
  if (!conversations.length) return;
  if (!window.confirm("Delete all saved conversations? This cannot be undone.")) return;

  if (currentRequestController) currentRequestController.abort();
  conversations = [];
  resetConversationView();
  saveConversations();
  renderHistory();
}

function startNewChat() {
  resetConversationView(true);
  input.focus();
}

async function readChatStream(response, onContent) {
  if (!response.body) {
    throw new Error("The hosted model returned a response without a readable stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let result = "";

  function consumeLine(line) {
    if (!line.trim()) return;

    let payload;
    try {
      payload = JSON.parse(line);
    } catch {
      throw new Error("The hosted model returned an invalid streaming response.");
    }

    if (payload.error) throw new Error(payload.error);
    const content = payload.message && payload.message.content;
    if (typeof content === "string" && content) {
      result += content;
      onContent(result);
    }
  }

  while (true) {
    const { value, done } = await reader.read();
    pending += decoder.decode(value, { stream: !done });
    const lines = pending.split("\n");
    pending = lines.pop();
    lines.forEach(consumeLine);
    if (done) break;
  }

  if (pending.trim()) consumeLine(pending);
  return result;
}

async function submitMessage(text) {
  const message = text.trim();
  if (!message || isGenerating) return;

  let conversation = getConversation(activeConversationId);
  if (!conversation) {
    const title = message.replace(/\s+/g, " ").slice(0, 40);
    conversation = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      title: title || "New conversation",
      messages: [],
      updatedAt: Date.now(),
    };
    conversations.unshift(conversation);
    activeConversationId = conversation.id;
  }

  welcome.hidden = true;
  messages.classList.add("has-messages");
  addMessage(message, "user");

  const userTurn = { role: "user", content: message };
  chatHistory.push(userTurn);
  conversation.messages.push(userTurn);
  conversation.updatedAt = Date.now();
  saveConversations();
  renderHistory();
  const assistantReply = addMessage("Thinking...", "assistant");

  input.value = "";
  resizeInput();
  input.disabled = true;
  sendButton.disabled = true;
  isGenerating = true;
  const requestController = new AbortController();
  currentRequestController = requestController;
  messages.scrollIntoView({ behavior: "smooth", block: "end" });

  try {
    const response = await fetch(chatEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelName,
        messages: chatHistory,
        stream: true,
      }),
      signal: requestController.signal,
    });

    if (!response.ok) {
      const details = await response.text();
      throw new Error(`The hosted model returned HTTP ${response.status}: ${details}`);
    }

    const reply = await readChatStream(response, (content) => {
      assistantReply.paragraph.textContent = content;
      messages.scrollIntoView({ behavior: "smooth", block: "end" });
    });
    if (!reply.trim()) throw new Error("The model returned an empty response.");

    const assistantTurn = { role: "assistant", content: reply };
    chatHistory.push(assistantTurn);
    conversation.messages.push(assistantTurn);
    conversation.updatedAt = Date.now();
    saveConversations();
    renderHistory();
  } catch (error) {
    if (error.name === "AbortError") return;

    userTurn.failed = true;
    const turnIndex = chatHistory.indexOf(userTurn);
    if (turnIndex !== -1) chatHistory.splice(turnIndex, 1);
    assistantReply.message.classList.add("error");
    assistantReply.paragraph.textContent =
      `The hosted Qwen model request failed. Check that the Source inference service is online. ${error.message}`;
    conversation.messages.push({
      role: "assistant",
      content: assistantReply.paragraph.textContent,
      error: true,
    });
    conversation.updatedAt = Date.now();
    saveConversations();
    renderHistory();
  } finally {
    if (currentRequestController === requestController) {
      currentRequestController = null;
    }
    isGenerating = false;
    input.disabled = false;
    sendButton.disabled = !input.value.trim();
    input.focus();
  }
}

composer.addEventListener("submit", (event) => {
  event.preventDefault();
  submitMessage(input.value);
});

input.addEventListener("input", () => {
  resizeInput();
  sendButton.disabled = !input.value.trim();
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    composer.requestSubmit();
  }
});

document.querySelectorAll(".prompt-card").forEach((card) => {
  card.addEventListener("click", () => submitMessage(card.dataset.prompt));
});

renderHistory();

function closeSidebar() {
  sidebar.classList.remove("open");
  sidebarScrim.classList.remove("visible");
}

document.querySelector("#open-sidebar").addEventListener("click", () => {
  sidebar.classList.add("open");
  sidebarScrim.classList.add("visible");
});
document.querySelector("#close-sidebar").addEventListener("click", closeSidebar);
sidebarScrim.addEventListener("click", closeSidebar);

document.querySelector("#new-chat").addEventListener("click", startNewChat);

historyMenuToggle.addEventListener("click", () => {
  const isExpanded = historyMenuToggle.getAttribute("aria-expanded") === "true";
  historyMenuToggle.setAttribute("aria-expanded", String(!isExpanded));
  historyMenu.hidden = isExpanded;
});

historyList.addEventListener("click", (event) => {
  const deleteButton = event.target.closest("[data-delete-chat]");
  if (deleteButton) {
    deleteConversation(deleteButton.dataset.deleteChat);
    return;
  }

  const openButton = event.target.closest("[data-chat-id]");
  if (openButton) openConversation(openButton.dataset.chatId);
});
clearConversationsButton.addEventListener("click", () => {
  closeHistoryMenu();
  deleteAllConversations();
});

modelPicker.addEventListener("click", () => {
  const isExpanded = modelPicker.getAttribute("aria-expanded") === "true";
  modelPicker.setAttribute("aria-expanded", String(!isExpanded));
  modelMenu.hidden = isExpanded;
});

modelMenu.querySelectorAll(".model-option").forEach((option) => {
  option.addEventListener("click", () => {
    modelMenu.querySelectorAll(".model-option").forEach((item) => {
      item.classList.remove("selected");
      item.setAttribute("aria-selected", "false");
    });
    option.classList.add("selected");
    option.setAttribute("aria-selected", "true");
    modelPicker.querySelector("span:nth-child(2)").textContent =
      option.querySelector("strong").textContent;
    modelPicker.setAttribute("aria-expanded", "false");
    modelMenu.hidden = true;
  });
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".model-picker-wrap")) {
    modelPicker.setAttribute("aria-expanded", "false");
    modelMenu.hidden = true;
  }
  if (!event.target.closest(".theme-picker-wrap")) {
    themePicker.setAttribute("aria-expanded", "false");
    themeMenu.hidden = true;
  }
  if (!event.target.closest(".history-heading")) closeHistoryMenu();
});

document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    document.querySelector("#new-chat").click();
  }
  if (event.key === "Escape") {
    closeSidebar();
    modelPicker.setAttribute("aria-expanded", "false");
    modelMenu.hidden = true;
    themePicker.setAttribute("aria-expanded", "false");
    themeMenu.hidden = true;
    closeHistoryMenu();
  }
});