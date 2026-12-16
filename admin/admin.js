const loginScreen = document.getElementById("login-screen");
const adminApp = document.getElementById("admin-app");
const pageError = document.getElementById("page-error");
const state = {
  students: [],
  messages: [],
  overrides: [],
  activeView: "overview",
  growth: null,
  growthRange: "30d"
};
let toastTimer;
const contactSubjectLabels = {
  account: "Account & Login Issues",
  curriculum: "Curriculum & Content",
  technical: "Technical Support",
  partnership: "School Partnership",
  feedback: "Feedback & Suggestions",
  other: "Other"
};

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]);

async function api(url, options = {}) {
  let timeoutId;
  const requestOptions = { ...options };
  if (!requestOptions.signal && !requestOptions.method) {
    const controller = new AbortController();
    requestOptions.signal = controller.signal;
    timeoutId = setTimeout(() => controller.abort(), 12000);
  }
  let response;
  try {
    response = await fetch(url, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...requestOptions,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
  } catch (error) {
    if (error.name === "AbortError") throw new Error("The server took too long to return chart data. Check that LearnHub and MySQL are running, then retry.");
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) throw new Error(data.message || `Request failed (${response.status}).`);
  return data;
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
}

function metricCard(label, value, detail) {
  return `<article class="metric-card"><div class="metric-label">${escapeHtml(label)}</div><div class="metric-value">${escapeHtml(value)}</div><div class="metric-detail">${escapeHtml(detail)}</div></article>`;
}

function dateLabel(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function dateTimeLabel(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function studentRows(students, includeActions) {
  if (!students.length) return '<div class="empty-state">No students found.</div>';
  return `<table><thead><tr><th>Student</th><th>Country</th><th>Class</th><th>Status</th>${includeActions ? "<th>Joined</th><th>Action</th>" : ""}</tr></thead><tbody>${students.map(student => `
    <tr>
      <td><span class="student-name">${escapeHtml(student.name)}</span><span class="student-email">${escapeHtml(student.email)}</span></td>
      <td>${escapeHtml(student.country)}</td>
      <td>${escapeHtml(student.class)}</td>
      <td><span class="status-pill ${student.status === "suspended" ? "suspended" : ""}">${escapeHtml(student.status)}</span></td>
      ${includeActions ? `<td>${dateLabel(student.createdAt)}</td><td><button class="table-action" type="button" data-edit-student="${Number(student.id)}">Edit</button></td>` : ""}
    </tr>`).join("")}</tbody></table>`;
}

function renderContactMessages(messages) {
  if (!messages.length) return '<div class="empty-state">No contact messages yet.</div>';
  return messages.map(message => `
    <article class="contact-message-card">
      <div class="contact-message-heading">
        <div>
          <h3>${escapeHtml(contactSubjectLabels[message.subject] || message.subject)}</h3>
          <div class="contact-message-meta">${escapeHtml(message.name)} · <a href="mailto:${escapeHtml(message.email)}">${escapeHtml(message.email)}</a></div>
        </div>
        <time class="contact-message-meta">${escapeHtml(dateTimeLabel(message.createdAt))}</time>
      </div>
      <p class="contact-message-body">${escapeHtml(message.message)}</p>
      <div class="contact-message-actions">
        <button class="table-action" type="button" data-delete-contact-message="${Number(message.id)}">Delete</button>
      </div>
    </article>`).join("");
}

function renderGrowthChart(containerId, growth) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const series = growth?.series || [];
  if (!series.length) {
    const message = growth
      ? "No learning activity recorded yet."
      : "Learning activity data was not included in the server response. Restart LearnHub and refresh.";
    container.innerHTML = `<div class="growth-heading"><div><h3>Learning activity</h3><p class="muted">Daily learning events</p></div></div><div class="growth-empty"><span class="growth-empty-icon" aria-hidden="true">↗</span><span>${message}</span></div>`;
    return;
  }
  const width = 1000, height = 380, left = 58, right = 58, top = 26;
  const priceHeight = 215, volumeTop = 282, volumeHeight = 54, bottom = 30;
  const plotW = width - left - right;
  const prices = series.flatMap(point => [Number(point.high) || 0, Number(point.low) || 0]);
  const max = Math.max(1, ...prices);
  const y = value => top + priceHeight - (value / max) * priceHeight;
  const step = plotW / Math.max(1, series.length);
  const candleW = Math.min(13, Math.max(3, step * .56));
  const candles = series.map((point, i) => {
    const open = Number(point.open) || 0;
    const close = Number(point.close) || 0;
    const high = Math.max(open, close, Number(point.high) || 0);
    const low = Math.min(open, close, Number(point.low) || 0);
    const up = close >= open;
    const x = left + step * (i + .5);
    const bodyY = Math.min(y(open), y(close));
    const bodyH = Math.max(2, Math.abs(y(open) - y(close)));
    const volume = Number(point.volume) || 0;
    const volumeMax = Math.max(1, ...series.map(day => Number(day.volume) || 0));
    const volumeBarHeight = Math.max(volume ? 2 : 1, volume / volumeMax * volumeHeight);
    return `<g class="growth-candle ${up ? 'up' : 'down'}"><title>${escapeHtml(point.label)} | Open ${open} · High ${high} · Low ${low} · Close ${close} | ${volume} learning events</title><line x1="${x}" y1="${y(high)}" x2="${x}" y2="${y(low)}"/><rect x="${x - candleW / 2}" y="${bodyY}" width="${candleW}" height="${bodyH}" rx="1"/><rect class="growth-volume-bar ${up ? 'up' : 'down'}" x="${x - candleW / 2}" y="${volumeTop + volumeHeight - volumeBarHeight}" width="${candleW}" height="${volumeBarHeight}" rx="1"/></g>`;
  }).join('');
  const grid = [0, .25, .5, .75, 1].map(r => {
    const yy = top + r * priceHeight, val = Math.round(max * (1 - r));
    return `<line class="growth-gridline" x1="${left}" y1="${yy}" x2="${width-right}" y2="${yy}"/><text class="growth-axis-label" x="${width-right+8}" y="${yy+4}">${val}</text>`;
  }).join('');
  const volumeGrid = `<line class="growth-gridline growth-separator" x1="${left}" y1="${volumeTop - 12}" x2="${width-right}" y2="${volumeTop - 12}"/><text class="growth-axis-label" x="${left}" y="${volumeTop - 18}">DAILY EVENT VOLUME</text><text class="growth-axis-label" x="${left}" y="${top - 9}">EVENTS PER 6-HOUR WINDOW</text>`;
  const labelIndices = [...new Set([0, Math.floor((series.length-1)/4), Math.floor((series.length-1)/2), Math.floor((series.length-1)*3/4), series.length-1])];
  const labels = labelIndices.map(i => `<text class="growth-axis-label" text-anchor="middle" x="${left+step*(i+.5)}" y="${height-7}">${escapeHtml(series[i].label)}</text>`).join('');
  const totalVolume = series.reduce((sum, point) => sum + (Number(point.volume) || 0), 0);
  container.innerHTML = `<div class="growth-heading"><div><h3>Learning activity</h3><p class="muted">${growth.rangeDays || series.length} days · ${totalVolume.toLocaleString()} learning events</p></div><div class="growth-range" aria-label="Chart range"><button type="button" data-growth-range="7d" class="${state.growthRange==='7d'?'active':''}">7D</button><button type="button" data-growth-range="30d" class="${state.growthRange==='30d'?'active':''}">1M</button><button type="button" data-growth-range="90d" class="${state.growthRange==='90d'?'active':''}">3M</button></div></div><div class="growth-chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily learning activity OHLC candlestick chart">${grid}${volumeGrid}${candles}${labels}</svg></div><div class="growth-legend"><span><i class="up"></i> More activity in final 6-hour block</span><span><i class="down"></i> Less activity in final 6-hour block</span></div>`;
  container.querySelectorAll('[data-growth-range]').forEach(button => button.addEventListener('click', async () => {
    state.growthRange = button.dataset.growthRange;
    loadGrowthChart(containerId);
  }));
}

async function loadGrowthChart(containerId) {
  renderGrowthChart(containerId, null);
  try {
    const { growth } = await api(`/api/admin/growth?range=${encodeURIComponent(state.growthRange)}`);
    state.growth = growth;
    renderGrowthChart(containerId, growth);
  } catch (error) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = `<div class="growth-heading"><div><h3>Learning activity</h3><p class="muted">Daily events across the selected period</p></div></div><div class="growth-empty growth-error"><span>${escapeHtml(error.message)}</span><button class="button button-secondary" type="button" data-growth-retry>Retry</button></div>`;
    container.querySelector('[data-growth-retry]').addEventListener('click', () => loadGrowthChart(containerId));
  }
}

function renderActiveGrowth() {
  if (!state.growth) return;
  if (state.activeView === 'overview') renderGrowthChart('overview-growth-chart', state.growth);
  if (state.activeView === 'analytics') renderGrowthChart('analytics-growth-chart', state.growth);
}
async function loadOverview() {
  const data = await api("/api/admin/overview");
  const metrics = data.metrics;
  document.getElementById("overview-metrics").innerHTML = [
    metricCard("Total students", metrics.totalStudents, `${metrics.newStudents} joined in the last 30 days`),
    metricCard("Active accounts", metrics.activeStudents, "Currently able to sign in"),
    metricCard("Lessons completed", metrics.completedLessons, "Across all student accounts"),
    metricCard("Quiz average", `${metrics.averageQuizScore}%`, `${metrics.quizzesTaken} quiz attempts`)
  ].join("");
  state.growth = data.growth || null;
  if (state.growth) renderGrowthChart("overview-growth-chart", state.growth);
  else loadGrowthChart("overview-growth-chart");
  state.students = data.recentStudents || [];
  document.getElementById("recent-students").innerHTML = studentRows(state.students, true);
}

async function loadStudents(search = "") {
  const data = await api(`/api/admin/students?search=${encodeURIComponent(search)}`);
  state.students = data.students || [];
  document.getElementById("students-table").innerHTML = studentRows(state.students, true);
}

async function loadContactMessages() {
  const data = await api("/api/admin/contact-messages");
  state.messages = data.messages || [];
  document.getElementById("contact-messages").innerHTML = renderContactMessages(state.messages);
}

function renderCurricula() {
  const container = document.getElementById("curriculum-list");
  if (!state.overrides.length) {
    container.innerHTML = '<div class="empty-state">No curriculum overrides yet. Add one to customize lessons for a class.</div>';
    return;
  }
  container.innerHTML = state.overrides.map(item => `
    <article class="curriculum-row">
      <div><div class="curriculum-title">${escapeHtml(item.icon || "📚")} ${escapeHtml(item.subject_name)}</div>
        <div class="curriculum-meta">${escapeHtml(item.country)} · ${escapeHtml(item.education_level)} · ${escapeHtml(item.class_name)} · ${(item.topics || []).length} topics</div></div>
      <div class="row-actions"><button class="table-action" type="button" data-edit-curriculum="${Number(item.id)}">Edit</button><button class="table-action" type="button" data-delete-curriculum="${Number(item.id)}">Delete</button></div>
    </article>`).join("");
}

async function loadCurriculum() {
  const data = await api("/api/admin/curriculum");
  state.overrides = data.overrides || [];
  renderCurricula();
}

function renderBars(elementId, entries, labelKey) {
  const container = document.getElementById(elementId);
  if (!entries.length) {
    container.innerHTML = '<div class="empty-state">No data available yet.</div>';
    return;
  }
  const max = Math.max(1, ...entries.map(item => Number(item.students) || 0));
  container.innerHTML = entries.map(item => {
    const count = Number(item.students) || 0;
    return `<div class="bar-row"><span class="bar-label" title="${escapeHtml(item[labelKey])}">${escapeHtml(item[labelKey])}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(0, Math.min(100, count / max * 100))}%"></div></div><span class="bar-value">${count}</span></div>`;
  }).join("");
}

async function loadAnalytics() {
  const data = await api("/api/admin/analytics");
  state.growth = data.growth || null;
  if (state.growth) renderGrowthChart("analytics-growth-chart", state.growth);
  else loadGrowthChart("analytics-growth-chart");
  document.getElementById("analytics-summary").innerHTML = [
    metricCard("Average quiz score", `${data.quiz.averageScore}%`, `${data.quiz.attempts} attempts recorded`),
    metricCard("Countries represented", data.countries.length, "Across registered students")
  ].join("");
  renderBars("country-chart", data.countries, "country");
  renderBars("class-chart", data.classes, "className");
  const counts = new Map((data.dailyActivity || []).map(item => [
    new Date(item.day).toISOString().slice(0, 10),
    Number(item.completed) || 0
  ]));
  const days = [];
  for (let offset = 29; offset >= 0; offset -= 1) {
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    day.setUTCDate(day.getUTCDate() - offset);
    days.push({ label: day.toLocaleDateString(), count: counts.get(day.toISOString().slice(0, 10)) || 0 });
  }
  const max = Math.max(1, ...days.map(day => day.count));
  document.getElementById("activity-chart").innerHTML = days.map(day =>
    `<div class="activity-bar" title="${escapeHtml(day.label)}: ${day.count} completions" style="height:${Math.max(3, day.count / max * 100)}%"></div>`
  ).join("");
}

async function loadSettings() {
  const { settings } = await api("/api/admin/settings");
  document.getElementById("registration-open").checked = settings.registrationOpen;
  document.getElementById("platform-message").value = settings.platformMessage || "";
}

async function loadView(view) {
  state.activeView = view;
  pageError.textContent = "";
  document.querySelectorAll(".view-section").forEach(section => {
    section.hidden = section.id !== `view-${view}`;
  });
  document.querySelectorAll(".nav-link[data-view]").forEach(button => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  const title = view.charAt(0).toUpperCase() + view.slice(1);
  document.getElementById("page-title").textContent = title;
  try {
    if (view === "overview") await loadOverview();
    if (view === "students") await loadStudents(document.getElementById("student-search").value.trim());
    if (view === "messages") await loadContactMessages();
    if (view === "curriculum") await loadCurriculum();
    if (view === "analytics") await loadAnalytics();
    if (view === "settings") await loadSettings();
  } catch (error) {
    pageError.textContent = error.message;
  }
}

function openAdmin(user) {
  if (user.role !== "admin") {
    document.getElementById("login-error").textContent = "This account does not have administrator access.";
    return;
  }
  loginScreen.hidden = true;
  adminApp.hidden = false;
  document.getElementById("admin-name").textContent = user.name || user.email;
  loadView(state.activeView);
}

function editStudent(student) {
  document.getElementById("student-id").value = student.id;
  document.getElementById("student-name").value = student.name || "";
  document.getElementById("student-country").value = student.country || "";
  document.getElementById("student-level").value = student.level || "";
  document.getElementById("student-class").value = student.class || "";
  document.getElementById("student-stream").value = student.stream || "";
  document.getElementById("student-status").value = student.status || "active";
  document.getElementById("student-form-error").textContent = "";
  document.getElementById("student-dialog").showModal();
}

function editCurriculum(item = null) {
  document.getElementById("curriculum-form").reset();
  document.getElementById("curriculum-id").value = item ? item.id : "";
  document.getElementById("curriculum-dialog-title").textContent = item ? "Edit curriculum" : "Add curriculum";
  document.getElementById("curriculum-country").value = item?.country || "";
  document.getElementById("curriculum-level").value = item?.education_level || "";
  document.getElementById("curriculum-class").value = item?.class_name || "";
  document.getElementById("curriculum-subject").value = item?.subject_name || "";
  document.getElementById("curriculum-icon").value = item?.icon || "📚";
  document.getElementById("curriculum-category").value = item?.category || "core";
  document.getElementById("curriculum-description").value = item?.description || "";
  document.getElementById("curriculum-topics").value = JSON.stringify(item?.topics || [{ title: "New topic" }], null, 2);
  document.getElementById("curriculum-form-error").textContent = "";
  document.getElementById("curriculum-dialog").showModal();
}

document.getElementById("login-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button[type=submit]");
  const error = document.getElementById("login-error");
  error.textContent = "";
  button.disabled = true;
  try {
    const { user } = await api("/api/auth/login", {
      method: "POST",
      body: {
        email: document.getElementById("admin-email").value.trim(),
        password: document.getElementById("admin-password").value
      }
    });
    openAdmin(user);
  } catch (requestError) {
    error.textContent = requestError.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelectorAll(".nav-link[data-view]").forEach(button => {
  button.addEventListener("click", () => loadView(button.dataset.view));
});
document.querySelectorAll("[data-open-view]").forEach(button => {
  button.addEventListener("click", () => loadView(button.dataset.openView));
});
document.querySelectorAll("[data-refresh]").forEach(button => {
  button.addEventListener("click", () => loadView(state.activeView));
});

document.getElementById("student-search-form").addEventListener("submit", event => {
  event.preventDefault();
  loadStudents(document.getElementById("student-search").value.trim()).catch(error => { pageError.textContent = error.message; });
});
document.getElementById("students-table").addEventListener("click", event => {
  const button = event.target.closest("[data-edit-student]");
  if (!button) return;
  const student = state.students.find(item => Number(item.id) === Number(button.dataset.editStudent));
  if (student) editStudent(student);
});
document.getElementById("recent-students").addEventListener("click", event => {
  const button = event.target.closest("[data-edit-student]");
  if (!button) return;
  const student = state.students.find(item => Number(item.id) === Number(button.dataset.editStudent));
  if (student) editStudent(student);
});

document.getElementById("contact-messages").addEventListener("click", async event => {
  const button = event.target.closest("[data-delete-contact-message]");
  if (!button || !window.confirm("Delete this contact message permanently?")) return;
  try {
    await api(`/api/admin/contact-messages/${encodeURIComponent(button.dataset.deleteContactMessage)}`, { method: "DELETE" });
    await loadContactMessages();
    showToast("Contact message deleted.");
  } catch (error) {
    pageError.textContent = error.message;
  }
});

document.getElementById("student-form").addEventListener("submit", async event => {
  event.preventDefault();
  const id = document.getElementById("student-id").value;
  const error = document.getElementById("student-form-error");
  error.textContent = "";
  try {
    await api(`/api/admin/students/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: {
        name: document.getElementById("student-name").value.trim(),
        country: document.getElementById("student-country").value.trim(),
        level: document.getElementById("student-level").value.trim(),
        class: document.getElementById("student-class").value.trim(),
        stream: document.getElementById("student-stream").value.trim(),
        status: document.getElementById("student-status").value
      }
    });
    document.getElementById("student-dialog").close();
    showToast("Student profile saved.");
    await loadView(state.activeView);
  } catch (requestError) {
    error.textContent = requestError.message;
  }
});

document.getElementById("add-curriculum").addEventListener("click", () => editCurriculum());
document.getElementById("curriculum-list").addEventListener("click", async event => {
  const editButton = event.target.closest("[data-edit-curriculum]");
  if (editButton) {
    const item = state.overrides.find(entry => Number(entry.id) === Number(editButton.dataset.editCurriculum));
    if (item) editCurriculum(item);
    return;
  }
  const deleteButton = event.target.closest("[data-delete-curriculum]");
  if (!deleteButton) return;
  const item = state.overrides.find(entry => Number(entry.id) === Number(deleteButton.dataset.deleteCurriculum));
  if (!item || !window.confirm(`Delete the ${item.subject_name} override for ${item.class_name}?`)) return;
  try {
    await api(`/api/admin/curriculum/${encodeURIComponent(item.id)}`, { method: "DELETE" });
    await loadCurriculum();
    showToast("Curriculum override deleted.");
  } catch (error) {
    pageError.textContent = error.message;
  }
});

document.getElementById("curriculum-form").addEventListener("submit", async event => {
  event.preventDefault();
  const error = document.getElementById("curriculum-form-error");
  error.textContent = "";
  let topics;
  try {
    topics = JSON.parse(document.getElementById("curriculum-topics").value);
    if (!Array.isArray(topics)) throw new Error("Topics must be a JSON array.");
  } catch (parseError) {
    error.textContent = parseError.message;
    return;
  }
  const id = document.getElementById("curriculum-id").value;
  const body = {
    country: document.getElementById("curriculum-country").value.trim(),
    level: document.getElementById("curriculum-level").value.trim(),
    class: document.getElementById("curriculum-class").value.trim(),
    subject: document.getElementById("curriculum-subject").value.trim(),
    icon: document.getElementById("curriculum-icon").value,
    category: document.getElementById("curriculum-category").value,
    description: document.getElementById("curriculum-description").value,
    topics
  };
  try {
    await api(id ? `/api/admin/curriculum/${encodeURIComponent(id)}` : "/api/admin/curriculum", {
      method: id ? "PUT" : "POST",
      body
    });
    document.getElementById("curriculum-dialog").close();
    await loadCurriculum();
    showToast("Curriculum saved.");
  } catch (requestError) {
    error.textContent = requestError.message;
  }
});

document.getElementById("settings-form").addEventListener("submit", async event => {
  event.preventDefault();
  const feedback = document.getElementById("settings-feedback");
  feedback.textContent = "";
  try {
    await api("/api/admin/settings", {
      method: "PUT",
      body: {
        registrationOpen: document.getElementById("registration-open").checked,
        platformMessage: document.getElementById("platform-message").value
      }
    });
    feedback.textContent = "Settings saved.";
  } catch (error) {
    feedback.textContent = error.message;
  }
});

document.querySelectorAll("[data-close-dialog]").forEach(button => {
  button.addEventListener("click", () => document.getElementById(button.dataset.closeDialog).close());
});
document.getElementById("logout-button").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST", body: {} });
  } catch (error) {
    console.error("Could not sign out cleanly:", error);
    showToast(`Could not sign out cleanly: ${error.message}`);
  }
  adminApp.hidden = true;
  loginScreen.hidden = false;
  document.getElementById("admin-password").value = "";
});

api("/api/auth/session").then(({ user }) => {
  if (user?.role === "admin") openAdmin(user);
  else if (user) document.getElementById("login-error").textContent = "Please sign in with an administrator account.";
}).catch(error => {
  document.getElementById("login-error").textContent = `Could not connect to LearnHub: ${error.message}`;
});
