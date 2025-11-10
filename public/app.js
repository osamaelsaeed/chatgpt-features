// Try common backend origins first, then fallback to relative origin (useful when
// editing with Live Server on :5500 which does not proxy /api endpoints).
const API_BASES = [
  "http://localhost:5000",
  "http://127.0.0.1:5000",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "",
];

async function fetchWithFallback(path, opts = {}) {
  let lastErr = null;
  const tried = [];
  for (const base of API_BASES) {
    const url = base + path;
    try {
      const res = await fetch(url, opts);
      // If server returns non-OK (404/405 etc) treat it as failure and try next origin.
      // This avoids using Live Server (or other static servers) which will respond
      // with 404/405 for API endpoints when the real backend is on another port.
      if (res.ok) return { res, base };
      tried.push({ url, status: res.status });
      // continue to try next base
    } catch (err) {
      lastErr = err;
      tried.push({ url, error: err.message });
    }
  }
  const err = lastErr || new Error("All fetch attempts failed");
  err.tried = tried;
  console.warn("fetchWithFallback: all attempts failed", tried);
  throw err;
}

// --- Tab UI initialization ---
function initTabs() {
  const tabs = document.querySelectorAll(".tab-btn");
  const panels = document.querySelectorAll(".tab-panel");

  function activate(tabBtn) {
    tabs.forEach((t) => {
      const isActive = t === tabBtn;
      t.classList.toggle("active", isActive);
      t.setAttribute("aria-selected", isActive ? "true" : "false");
    });
    panels.forEach((p) => {
      p.hidden = p.getAttribute("data-panel") !== tabBtn.dataset.tab;
    });
    try {
      // persist which tab is active so interactions (or occasional reloads)
      // don't unexpectedly return the user to the default Chat tab.
      localStorage.setItem("activeTab", tabBtn.dataset.tab);
    } catch (e) {
      // ignore storage errors (e.g., private mode)
    }
  }

  tabs.forEach((t) => {
    t.addEventListener("click", () => activate(t));
    t.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const idx = Array.from(tabs).indexOf(t);
        const dir = e.key === "ArrowRight" ? 1 : -1;
        const next = tabs[(idx + dir + tabs.length) % tabs.length];
        next.focus();
        activate(next);
      }
    });
  });

  // restore previously active tab (if any), otherwise use the first marked
  // active button or the first tab.
  const saved = (() => {
    try {
      return localStorage.getItem("activeTab");
    } catch (e) {
      return null;
    }
  })();
  let first = null;
  if (saved) first = Array.from(tabs).find((t) => t.dataset.tab === saved);
  if (!first) first = document.querySelector(".tab-btn.active") || tabs[0];
  if (first) activate(first);
}

document.addEventListener("DOMContentLoaded", initTabs);

const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatInput");
const chatLog = document.getElementById("chatLog");

const visionForm = document.getElementById("visionForm");
const visionFile = document.getElementById("visionFile");
const visionPrompt = document.getElementById("visionPrompt");
const visionResult = document.getElementById("visionResult");

const uploadForm = document.getElementById("uploadForm");
const fileInput = document.getElementById("fileInput");
const uploadResult = document.getElementById("uploadResult");

const reminderForm = document.getElementById("reminderForm");
const remEmail = document.getElementById("remEmail");
const remText = document.getElementById("remText");
const remDate = document.getElementById("remDate");
const reminderResult = document.getElementById("reminderResult");
const remList = document.getElementById("remList");

const filesList = document.getElementById("filesList");

function appendMsg(text, cls = "bot") {
  const el = document.createElement("div");
  el.className = `msg ${cls}`;
  el.textContent = text;
  chatLog.appendChild(el);
  chatLog.scrollTop = chatLog.scrollHeight;
}

chatForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const val = chatInput.value.trim();
  if (!val) return;
  appendMsg(val, "user");
  chatInput.value = "";

  const { res } = await fetchWithFallback("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: val }] }),
  });
  let data;
  try {
    data = await res.json();
  } catch (e) {
    appendMsg(`(non-json response, status ${res.status})`);
    return;
  }
  appendMsg(data.reply?.content || JSON.stringify(data.reply));
});

visionForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = visionFile.files[0];
  if (!file) return (visionResult.textContent = "Select an image first");
  visionResult.textContent = "Analyzing...";
  const form = new FormData();
  form.append("image", file);
  form.append("prompt", visionPrompt.value || "Describe this image");

  const { res } = await fetchWithFallback("/api/vision", {
    method: "POST",
    body: form,
  });
  let data;
  try {
    data = await res.json();
  } catch (e) {
    visionResult.textContent = `(vision: non-json response, status ${res.status})`;
    return;
  }
  visionResult.textContent =
    data.reply?.content || JSON.stringify(data.reply) || JSON.stringify(data);
});

uploadForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = fileInput.files[0];
  if (!file) return (uploadResult.textContent = "Select a file");
  uploadResult.textContent = "Uploading...";
  const form = new FormData();
  form.append("file", file);

  const { res } = await fetchWithFallback("/api/upload", {
    method: "POST",
    body: form,
  });
  let data;
  try {
    data = await res.json();
  } catch (e) {
    uploadResult.textContent = `(upload: non-json response, status ${res.status})`;
    return;
  }
  if (data.ok) {
    uploadResult.textContent = `Uploaded: ${data.meta.originalname}`;
    loadFiles();
  } else uploadResult.textContent = JSON.stringify(data);
});

reminderForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = remEmail.value;
  const text = remText.value;
  const runAt = remDate.value;
  reminderResult.textContent = "Scheduling...";

  const { res } = await fetchWithFallback("/api/reminders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, text, runAt, title: text.slice(0, 50) }),
  });
  let data;
  try {
    data = await res.json();
  } catch (e) {
    reminderResult.textContent = `(reminder: non-json response, status ${res.status})`;
    return;
  }
  if (data.ok) {
    reminderResult.textContent = "Scheduled";
    loadReminders();
  } else reminderResult.textContent = JSON.stringify(data);
});

async function loadFiles() {
  const { res } = await fetchWithFallback("/api/files");
  let data;
  try {
    data = await res.json();
  } catch (e) {
    filesList.innerHTML = "(could not load files)";
    return;
  }
  filesList.innerHTML = "";
  data.forEach((f) => {
    const li = document.createElement("li");
    li.textContent = `${f.originalname} — ${f.mimetype} — ${new Date(
      f.uploadedAt
    ).toLocaleString()}`;
    filesList.appendChild(li);
  });
}

async function loadReminders() {
  const { res } = await fetchWithFallback("/api/reminders");
  let data;
  try {
    data = await res.json();
  } catch (e) {
    remList.innerHTML = "(could not load reminders)";
    return;
  }
  remList.innerHTML = "";
  data.forEach((r) => {
    const li = document.createElement("li");
    li.textContent = `${r.title || r.text} — ${new Date(
      r.runAt
    ).toLocaleString()} — ${r.email} — ${r.sent ? "sent" : "pending"}`;
    remList.appendChild(li);
  });
}

// RAG ask example via prompt box
window.askFiles = async function () {
  const q = prompt("Ask something about your uploaded files:");
  if (!q) return;
  const { res } = await fetchWithFallback("/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: q }),
  });
  let data;
  try {
    data = await res.json();
  } catch (e) {
    appendMsg(`(ask: non-json response, status ${res.status})`);
    return;
  }
  appendMsg(`Q: ${q}`, "user");
  appendMsg(data.answer?.content || JSON.stringify(data.answer));
};

// Agent example: natural language reminder
window.agentRemind = async function () {
  const instr = prompt(
    'Tell the agent what to remind you, e.g. "Remind me to call John tomorrow at 3pm"'
  );
  const email = prompt("Email to send reminder to:");
  if (!instr || !email) return;
  const { res } = await fetchWithFallback("/api/agent/remind", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ instruction: instr, email }),
  });
  let data;
  try {
    data = await res.json();
  } catch (e) {
    alert(`Agent returned non-json (status ${res.status})`);
    return;
  }
  alert(JSON.stringify(data));
  loadReminders();
};

loadFiles();
loadReminders();
