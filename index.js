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
const accountButton = document.querySelector("#account-button");
const accountAvatar = document.querySelector("#account-avatar");
const accountName = document.querySelector("#account-name");
const accountDetail = document.querySelector("#account-detail");
const accountStatus = document.querySelector("#account-status");
const donationStatus = document.querySelector("#donation-status");
const oneTimeDonationLink = document.querySelector("#donate-once");
const monthlyDonationLink = document.querySelector("#donate-monthly");
let modelName = "qwen3.5:4b";
const chatEndpoint = window.SOURCE_API_URL || "/api/chat";
const chatHistory = [];
let currentUser = null;
let supabaseClient = null;
let isRestoringAccount = false;
let accountTransitionQueue = Promise.resolve();
let cloudSyncQueue = Promise.resolve();
let conversations = loadConversations();
let activeConversationId = null;
let currentRequestController = null;
let isGenerating = false;

function formatModelName(name) {
  if (name === "qwen3.5:4b") return "Qwen3.5 4B";
  return name;
}

function updateAccountProfile(user) {
  const displayName = user?.user_metadata?.full_name || user?.email || "";
  const email = user?.email || "";
  accountAvatar.textContent = user ? (displayName[0] || "G").toUpperCase() : "G";
  accountName.textContent = user ? displayName : "Sign in with Google";
  accountDetail.textContent = user ? `${email} · Click to sign out` : "Sync history across devices";
  accountButton.setAttribute(
    "aria-label",
    user ? `Signed in as ${email}. Click to sign out.` : "Sign in with Google",
  );
}

function setAccountStatus(message, isError = false) {
  accountStatus.textContent = message;
  accountStatus.classList.toggle("error", isError);
}

function safeBuyMeACoffeeUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !["buymeacoffee.com", "www.buymeacoffee.com"].includes(url.hostname.toLowerCase()) ||
      url.pathname === "/" ||
      url.username ||
      url.password
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

function configureDonationLinks() {
  const donationUrls = [
    [oneTimeDonationLink, window.SOURCE_BMC_ONE_TIME_URL],
    [monthlyDonationLink, window.SOURCE_BMC_MONTHLY_URL],
  ];
  let enabled = 0;
  donationUrls.forEach(([link, value]) => {
    const url = safeBuyMeACoffeeUrl(value);
    if (url) {
      link.href = url;
      link.setAttribute("aria-disabled", "false");
      enabled += 1;
    } else {
      link.href = "#";
      link.setAttribute("aria-disabled", "true");
    }
  });
  donationStatus.textContent = enabled === donationUrls.length
    ? "Buy Me a Coffee checkout opens in a new tab."
    : "Add your Buy Me a Coffee payment-page links in config.js to enable donations.";
}

function conversationStorageKey(userId = currentUser?.id) {
  return userId ? `source-conversations-${userId}` : "source-conversations";
}

function queueCloudOperation(operation, description) {
  cloudSyncQueue = cloudSyncQueue.then(operation).catch((error) => {
    console.error(`${description} failed.`, error);
    setAccountStatus(`History sync failed: ${error.message}`, true);
  });
  return cloudSyncQueue;
}

function toCloudConversation(conversation, userId = currentUser?.id) {
  return {
    id: conversation.id,
    user_id: userId,
    title: conversation.title,
    messages: conversation.messages,
    updated_at: new Date(conversation.updatedAt || Date.now()).toISOString(),
  };
}

function queueConversationUpsert(conversation) {
  if (!supabaseClient || !currentUser || isRestoringAccount) return;
  const record = toCloudConversation(conversation);
  queueCloudOperation(async () => {
    const { error } = await supabaseClient
      .from("conversations")
      .upsert(record, { onConflict: "id" });
    if (error) throw error;
  }, "Saving conversation");
}

function queueConversationDelete(id) {
  if (!supabaseClient || !currentUser) return;
  const userId = currentUser.id;
  queueCloudOperation(async () => {
    const { error } = await supabaseClient
      .from("conversations")
      .delete()
      .eq("id", id)
      .eq("user_id", userId);
    if (error) throw error;
  }, "Deleting conversation");
}

function queueAllConversationsDelete() {
  if (!supabaseClient || !currentUser) return;
  const userId = currentUser.id;
  queueCloudOperation(async () => {
    const { error } = await supabaseClient
      .from("conversations")
      .delete()
      .eq("user_id", userId);
    if (error) throw error;
  }, "Deleting account history");
}

async function refreshActiveModel() {
  const modelEndpoint = chatEndpoint.replace(/\/chat(?:\?.*)?$/, "/model");
  const response = await fetch(modelEndpoint, { headers: { Accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`The hosted model endpoint returned HTTP ${response.status}.`);
  }

  const data = await response.json();
  if (typeof data.model !== "string" || !data.model.trim()) {
    throw new Error("The hosted model endpoint returned an invalid model name.");
  }

  modelName = data.model;
  const displayName = `${formatModelName(modelName)}${data.online === false ? " (offline)" : ""}`;
  modelPicker.querySelector("span:nth-child(2)").textContent = displayName;
  const selectedOption = modelMenu.querySelector(".model-option.selected");
  if (selectedOption) selectedOption.querySelector("strong").textContent = displayName;
}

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

function loadConversations(storageKey = conversationStorageKey()) {
  try {
    const stored = localStorage.getItem(storageKey);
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

function saveConversations(changedConversation = null) {
  localStorage.setItem(conversationStorageKey(), JSON.stringify(conversations));
  if (changedConversation) queueConversationUpsert(changedConversation);
}

function mergeConversations(remoteRows, localConversations) {
  const merged = new Map();
  remoteRows.forEach((row) => {
    if (
      !row ||
      typeof row.id !== "string" ||
      typeof row.title !== "string" ||
      !Array.isArray(row.messages)
    ) {
      return;
    }
    const updatedAt = Date.parse(row.updated_at) || 0;
    merged.set(row.id, { id: row.id, title: row.title, messages: row.messages, updatedAt });
  });
  localConversations.forEach((conversation) => {
    const existing = merged.get(conversation.id);
    if (!existing || conversation.updatedAt >= existing.updatedAt) {
      merged.set(conversation.id, conversation);
    }
  });
  return [...merged.values()].sort((first, second) => second.updatedAt - first.updatedAt);
}

async function applyAccountSession(session) {
  const user = session?.user || null;
  if (currentUser?.id === user?.id) {
    currentUser = user;
    updateAccountProfile(user);
    if (!user) {
      setAccountStatus("Guest chats stay on this device. Signed-in chats sync through Supabase.");
    }
    return;
  }

  currentUser = user;
  updateAccountProfile(user);
  if (!user) {
    isRestoringAccount = false;
    conversations = loadConversations("source-conversations");
    resetConversationView();
    setAccountStatus("Signed out. Guest chats stay on this device; account history is hidden.");
    return;
  }

  isRestoringAccount = true;
  setAccountStatus("Syncing your conversations…");
  const userStorageKey = conversationStorageKey(user.id);
  conversations = mergeConversations([], [
    ...loadConversations(userStorageKey),
    ...loadConversations("source-conversations"),
    ...conversations,
  ]);
  localStorage.setItem(userStorageKey, JSON.stringify(conversations));
  renderHistory();

  try {
    const { data, error } = await supabaseClient
      .from("conversations")
      .select("id, title, messages, updated_at")
      .order("updated_at", { ascending: false });
    if (error) throw error;
    if (currentUser?.id !== user.id) return;

    conversations = mergeConversations(data || [], [
      ...loadConversations(userStorageKey),
      ...loadConversations("source-conversations"),
      ...conversations,
    ]);
    localStorage.setItem(userStorageKey, JSON.stringify(conversations));
    renderHistory();

    if (conversations.length) {
      const { error: syncError } = await supabaseClient
        .from("conversations")
        .upsert(
          conversations.map((conversation) => toCloudConversation(conversation, user.id)),
          { onConflict: "id" },
        );
      if (syncError) throw syncError;
    }
    localStorage.removeItem("source-conversations");
    setAccountStatus("Signed in. Conversation history is synced across devices.");
  } finally {
    if (currentUser?.id === user.id) isRestoringAccount = false;
  }
}

function enqueueAccountSession(session) {
  accountTransitionQueue = accountTransitionQueue
    .then(() => applyAccountSession(session))
    .catch((error) => {
      console.error("Could not load account conversation history.", error);
      isRestoringAccount = false;
      setAccountStatus(`Account sync failed: ${error.message}`, true);
    });
  return accountTransitionQueue;
}

async function initializeSupabase() {
  updateAccountProfile(null);
  const projectUrl = window.SOURCE_SUPABASE_URL;
  const publishableKey = window.SOURCE_SUPABASE_ANON_KEY;
  if (!projectUrl || !publishableKey || window.SOURCE_SUPABASE_READY !== true) {
    setAccountStatus(
      projectUrl && publishableKey
        ? "Finish the Supabase schema and Google provider setup to enable account sync."
        : "Configure Supabase to enable Google sign-in and cross-device history.",
    );
    return;
  }

  try {
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2.121.0");
    if (typeof createClient !== "function") {
      throw new Error("The Supabase client could not be loaded.");
    }
    supabaseClient = createClient(projectUrl, publishableKey);
    supabaseClient.auth.onAuthStateChange((_event, session) => {
      enqueueAccountSession(session);
    });
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    await enqueueAccountSession(data.session);
  } catch (error) {
    console.error("Could not initialize Google sign-in.", error);
    setAccountStatus(`Google sign-in is unavailable: ${error.message}`, true);
  }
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
    deleteButton.addEventListener("click", (event) => {
      event.stopPropagation();
      deleteConversation(conversation.id);
    });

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
  queueConversationDelete(id);
  renderHistory();
}

function deleteAllConversations() {
  if (!conversations.length) return;
  if (!window.confirm("Delete all saved conversations? This cannot be undone.")) return;

  if (currentRequestController) currentRequestController.abort();
  conversations = [];
  resetConversationView();
  saveConversations();
  queueAllConversationsDelete();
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
  saveConversations(conversation);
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
    saveConversations(conversation);
    renderHistory();
  } catch (error) {
    if (error.name === "AbortError") return;

    userTurn.failed = true;
    const turnIndex = chatHistory.indexOf(userTurn);
    if (turnIndex !== -1) chatHistory.splice(turnIndex, 1);
    assistantReply.message.classList.add("error");
    assistantReply.paragraph.textContent =
      `The hosted model request failed. Check that the Source inference service is online. ${error.message}`;
    conversation.messages.push({
      role: "assistant",
      content: assistantReply.paragraph.textContent,
      error: true,
    });
    conversation.updatedAt = Date.now();
    saveConversations(conversation);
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

accountButton.addEventListener("click", async () => {
  if (!supabaseClient) {
    setAccountStatus("Google sign-in is not ready. Finish the Supabase setup instructions first.", true);
    return;
  }

  accountButton.disabled = true;
  try {
    if (currentUser) {
      await cloudSyncQueue;
      const { error } = await supabaseClient.auth.signOut();
      if (error) throw error;
      await enqueueAccountSession(null);
    } else {
      const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}${window.location.pathname}` },
      });
      if (error) throw error;
    }
  } catch (error) {
    console.error("Google sign-in action failed.", error);
    setAccountStatus(`Google sign-in failed: ${error.message}`, true);
  } finally {
    accountButton.disabled = false;
  }
});

[oneTimeDonationLink, monthlyDonationLink].forEach((link) => {
  link.addEventListener("click", (event) => {
    if (link.getAttribute("aria-disabled") === "true") {
      event.preventDefault();
      donationStatus.textContent = "Donation links are not configured yet.";
    }
  });
});

configureDonationLinks();
initializeSupabase();
refreshActiveModel().catch((error) => {
  console.error("Could not refresh the active model name.", error);
});
window.setInterval(() => {
  refreshActiveModel().catch((error) => {
    console.error("Could not refresh the active model name.", error);
  });
}, 30_000);
    deleteButton.addEventListener("click", (event) => {
            event.stopPropagation();
            deleteConversation(conversation.id);
    });const composer = document.querySelector("#composer");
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
const accountButton = document.querySelector("#account-button");
const accountAvatar = document.querySelector("#account-avatar");
const accountName = document.querySelector("#account-name");
const accountDetail = document.querySelector("#account-detail");
const accountStatus = document.querySelector("#account-status");
const donationStatus = document.querySelector("#donation-status");
const oneTimeDonationLink = document.querySelector("#donate-once");
const monthlyDonationLink = document.querySelector("#donate-monthly");
let modelName = "qwen3.5:4b";
const chatEndpoint = window.SOURCE_API_URL || "/api/chat";
const chatHistory = [];
let currentUser = null;
let supabaseClient = null;
let isRestoringAccount = false;
let accountTransitionQueue = Promise.resolve();
let cloudSyncQueue = Promise.resolve();
let conversations = loadConversations();
let activeConversationId = null;
let currentRequestController = null;
let isGenerating = false;

function formatModelName(name) {
  if (name === "qwen3.5:4b") return "Qwen3.5 4B";
  return name;
}

function updateAccountProfile(user) {
  const displayName = user?.user_metadata?.full_name || user?.email || "";
  const email = user?.email || "";
  accountAvatar.textContent = user ? (displayName[0] || "G").toUpperCase() : "G";
  accountName.textContent = user ? displayName : "Sign in with Google";
  accountDetail.textContent = user ? `${email} · Click to sign out` : "Sync history across devices";
  accountButton.setAttribute(
    "aria-label",
    user ? `Signed in as ${email}. Click to sign out.` : "Sign in with Google",
  );
}

function setAccountStatus(message, isError = false) {
  accountStatus.textContent = message;
  accountStatus.classList.toggle("error", isError);
}

function safeBuyMeACoffeeUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !["buymeacoffee.com", "www.buymeacoffee.com"].includes(url.hostname.toLowerCase()) ||
      url.pathname === "/" ||
      url.username ||
      url.password
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

function configureDonationLinks() {
  const donationUrls = [
    [oneTimeDonationLink, window.SOURCE_BMC_ONE_TIME_URL],
    [monthlyDonationLink, window.SOURCE_BMC_MONTHLY_URL],
  ];
  let enabled = 0;
  donationUrls.forEach(([link, value]) => {
    const url = safeBuyMeACoffeeUrl(value);
    if (url) {
      link.href = url;
      link.setAttribute("aria-disabled", "false");
      enabled += 1;
    } else {
      link.href = "#";
      link.setAttribute("aria-disabled", "true");
    }
  });
  donationStatus.textContent = enabled === donationUrls.length
    ? "Buy Me a Coffee checkout opens in a new tab."
    : "Add your Buy Me a Coffee payment-page links in config.js to enable donations.";
}

function conversationStorageKey(userId = currentUser?.id) {
  return userId ? `source-conversations-${userId}` : "source-conversations";
}

function queueCloudOperation(operation, description) {
  cloudSyncQueue = cloudSyncQueue.then(operation).catch((error) => {
    console.error(`${description} failed.`, error);
    setAccountStatus(`History sync failed: ${error.message}`, true);
  });
  return cloudSyncQueue;
}

function toCloudConversation(conversation, userId = currentUser?.id) {
  return {
    id: conversation.id,
    user_id: userId,
    title: conversation.title,
    messages: conversation.messages,
    updated_at: new Date(conversation.updatedAt || Date.now()).toISOString(),
  };
}

function queueConversationUpsert(conversation) {
  if (!supabaseClient || !currentUser || isRestoringAccount) return;
  const record = toCloudConversation(conversation);
  queueCloudOperation(async () => {
    const { error } = await supabaseClient
      .from("conversations")
      .upsert(record, { onConflict: "id" });
    if (error) throw error;
  }, "Saving conversation");
}

function queueConversationDelete(id) {
  if (!supabaseClient || !currentUser) return;
  const userId = currentUser.id;
  queueCloudOperation(async () => {
    const { error } = await supabaseClient
      .from("conversations")
      .delete()
      .eq("id", id)
      .eq("user_id", userId);
    if (error) throw error;
  }, "Deleting conversation");
}

function queueAllConversationsDelete() {
  if (!supabaseClient || !currentUser) return;
  const userId = currentUser.id;
  queueCloudOperation(async () => {
    const { error } = await supabaseClient
      .from("conversations")
      .delete()
      .eq("user_id", userId);
    if (error) throw error;
  }, "Deleting account history");
}

async function refreshActiveModel() {
  const modelEndpoint = chatEndpoint.replace(/\/chat(?:\?.*)?$/, "/model");
  const response = await fetch(modelEndpoint, { headers: { Accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`The hosted model endpoint returned HTTP ${response.status}.`);
  }

  const data = await response.json();
  if (typeof data.model !== "string" || !data.model.trim()) {
    throw new Error("The hosted model endpoint returned an invalid model name.");
  }

  modelName = data.model;
  const displayName = `${formatModelName(modelName)}${data.online === false ? " (offline)" : ""}`;
  modelPicker.querySelector("span:nth-child(2)").textContent = displayName;
  const selectedOption = modelMenu.querySelector(".model-option.selected");
  if (selectedOption) selectedOption.querySelector("strong").textContent = displayName;
}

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

function loadConversations(storageKey = conversationStorageKey()) {
  try {
    const stored = localStorage.getItem(storageKey);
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

function saveConversations(changedConversation = null) {
  localStorage.setItem(conversationStorageKey(), JSON.stringify(conversations));
  if (changedConversation) queueConversationUpsert(changedConversation);
}

function mergeConversations(remoteRows, localConversations) {
  const merged = new Map();
  remoteRows.forEach((row) => {
    if (
      !row ||
      typeof row.id !== "string" ||
      typeof row.title !== "string" ||
      !Array.isArray(row.messages)
    ) {
      return;
    }
    const updatedAt = Date.parse(row.updated_at) || 0;
    merged.set(row.id, { id: row.id, title: row.title, messages: row.messages, updatedAt });
  });
  localConversations.forEach((conversation) => {
    const existing = merged.get(conversation.id);
    if (!existing || conversation.updatedAt >= existing.updatedAt) {
      merged.set(conversation.id, conversation);
    }
  });
  return [...merged.values()].sort((first, second) => second.updatedAt - first.updatedAt);
}

async function applyAccountSession(session) {
  const user = session?.user || null;
  if (currentUser?.id === user?.id) {
    currentUser = user;
    updateAccountProfile(user);
    if (!user) {
      setAccountStatus("Guest chats stay on this device. Signed-in chats sync through Supabase.");
    }
    return;
  }

  currentUser = user;
  updateAccountProfile(user);
  if (!user) {
    isRestoringAccount = false;
    conversations = loadConversations("source-conversations");
    resetConversationView();
    setAccountStatus("Signed out. Guest chats stay on this device; account history is hidden.");
    return;
  }

  isRestoringAccount = true;
  setAccountStatus("Syncing your conversations…");
  const userStorageKey = conversationStorageKey(user.id);
  conversations = mergeConversations([], [
    ...loadConversations(userStorageKey),
    ...loadConversations("source-conversations"),
    ...conversations,
  ]);
  localStorage.setItem(userStorageKey, JSON.stringify(conversations));
  renderHistory();

  try {
    const { data, error } = await supabaseClient
      .from("conversations")
      .select("id, title, messages, updated_at")
      .order("updated_at", { ascending: false });
    if (error) throw error;
    if (currentUser?.id !== user.id) return;

    conversations = mergeConversations(data || [], [
      ...loadConversations(userStorageKey),
      ...loadConversations("source-conversations"),
      ...conversations,
    ]);
    localStorage.setItem(userStorageKey, JSON.stringify(conversations));
    renderHistory();

    if (conversations.length) {
      const { error: syncError } = await supabaseClient
        .from("conversations")
        .upsert(
          conversations.map((conversation) => toCloudConversation(conversation, user.id)),
          { onConflict: "id" },
        );
      if (syncError) throw syncError;
    }
    localStorage.removeItem("source-conversations");
    setAccountStatus("Signed in. Conversation history is synced across devices.");
  } finally {
    if (currentUser?.id === user.id) isRestoringAccount = false;
  }
}

function enqueueAccountSession(session) {
  accountTransitionQueue = accountTransitionQueue
    .then(() => applyAccountSession(session))
    .catch((error) => {
      console.error("Could not load account conversation history.", error);
      isRestoringAccount = false;
      setAccountStatus(`Account sync failed: ${error.message}`, true);
    });
  return accountTransitionQueue;
}

async function initializeSupabase() {
  updateAccountProfile(null);
  const projectUrl = window.SOURCE_SUPABASE_URL;
  const publishableKey = window.SOURCE_SUPABASE_ANON_KEY;
  if (!projectUrl || !publishableKey || window.SOURCE_SUPABASE_READY !== true) {
    setAccountStatus(
      projectUrl && publishableKey
        ? "Finish the Supabase schema and Google provider setup to enable account sync."
        : "Configure Supabase to enable Google sign-in and cross-device history.",
    );
    return;
  }

  try {
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2.121.0");
    if (typeof createClient !== "function") {
      throw new Error("The Supabase client could not be loaded.");
    }
    supabaseClient = createClient(projectUrl, publishableKey);
    supabaseClient.auth.onAuthStateChange((_event, session) => {
      enqueueAccountSession(session);
    });
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    await enqueueAccountSession(data.session);
  } catch (error) {
    console.error("Could not initialize Google sign-in.", error);
    setAccountStatus(`Google sign-in is unavailable: ${error.message}`, true);
  }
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
  queueConversationDelete(id);
  renderHistory();
}

function deleteAllConversations() {
  if (!conversations.length) return;
  if (!window.confirm("Delete all saved conversations? This cannot be undone.")) return;

  if (currentRequestController) currentRequestController.abort();
  conversations = [];
  resetConversationView();
  saveConversations();
  queueAllConversationsDelete();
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
  saveConversations(conversation);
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
    saveConversations(conversation);
    renderHistory();
  } catch (error) {
    if (error.name === "AbortError") return;

    userTurn.failed = true;
    const turnIndex = chatHistory.indexOf(userTurn);
    if (turnIndex !== -1) chatHistory.splice(turnIndex, 1);
    assistantReply.message.classList.add("error");
    assistantReply.paragraph.textContent =
      `The hosted model request failed. Check that the Source inference service is online. ${error.message}`;
    conversation.messages.push({
      role: "assistant",
      content: assistantReply.paragraph.textContent,
      error: true,
    });
    conversation.updatedAt = Date.now();
    saveConversations(conversation);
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

accountButton.addEventListener("click", async () => {
  if (!supabaseClient) {
    setAccountStatus("Google sign-in is not ready. Finish the Supabase setup instructions first.", true);
    return;
  }

  accountButton.disabled = true;
  try {
    if (currentUser) {
      await cloudSyncQueue;
      const { error } = await supabaseClient.auth.signOut();
      if (error) throw error;
      await enqueueAccountSession(null);
    } else {
      const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}${window.location.pathname}` },
      });
      if (error) throw error;
    }
  } catch (error) {
    console.error("Google sign-in action failed.", error);
    setAccountStatus(`Google sign-in failed: ${error.message}`, true);
  } finally {
    accountButton.disabled = false;
  }
});

[oneTimeDonationLink, monthlyDonationLink].forEach((link) => {
  link.addEventListener("click", (event) => {
    if (link.getAttribute("aria-disabled") === "true") {
      event.preventDefault();
      donationStatus.textContent = "Donation links are not configured yet.";
    }
  });
});

configureDonationLinks();
initializeSupabase();
refreshActiveModel().catch((error) => {
  console.error("Could not refresh the active model name.", error);
});
window.setInterval(() => {
  refreshActiveModel().catch((error) => {
    console.error("Could not refresh the active model name.", error);
  });
}, 30_000);
