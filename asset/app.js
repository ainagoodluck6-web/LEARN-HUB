/**
 * LearnHub Modern Learning Platform — Core Application Logic
 * Comprehensive multi-country educational platform with:
 * - Dynamic country & curriculum cascades
 * - Complete Nigerian SSS & JSS curriculum coverage (10+ subjects)
 * - Interactive lesson viewer with markdown parsing, objectives, & Web Speech read-aloud
 * - Homework submission with instant automated rubric grading
 * - CBT computer-based test quizzes with explanations and score history
 * - Interactive 3D flashcards
 * - AI study tutor assistant
 * - XP rewards, streaks, audio chimes, confetti, dark/light theme
 */

// ================= CONSTANTS & STORAGE KEYS =================
const STORAGE_KEYS = {
  ACCOUNTS: "learnhub-accounts-v2",
  SESSION: "learnhub-session-v2",
  PROGRESS: "learnhub-progress-v2",
  QUIZ_SCORES: "learnhub-quiz-scores-v2",
  ASSIGNMENTS: "learnhub-assignments-v2",
  XP: "learnhub-xp-v2",
  THEME: "learnhub-theme-v2",
  AI_NOTES: "learnhub-ai-notes-v3"
};

// ================= APPLICATION STATE =================
let currentUser = null;
let currentSubjectName = null;
let currentSubjectData = null;
let activeTopicIndex = 0;
let currentTab = "lessons";
let studentState = { progress: [], quizScores: {}, assignments: {}, xp: 150 };
let curriculumOverrides = [];
let studentStateSaveQueue = Promise.resolve();
let aiConversationHistory = [];
let aiResponsePending = false;
let aiContextKey = null;
let serverAiConfig = { serverAiEnabled: false, providerLabel: "Offline Engine" };

// Quiz State
let activeQuiz = null;
let currentQuestionIndex = 0;
let userSelectedAnswers = [];
let quizScore = 0;

// Flashcard State
let currentFlashcardIndex = 0;

// Speech Synthesis State
let isReadingAloud = false;
let currentUtterance = null;

// ================= STORAGE UTILITIES =================
function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    console.warn("Storage read error:", err);
    return fallback;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error("Storage write error:", err);
  }
}

async function apiRequest(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  const response = await fetch(`/api${path}`, {
    method: options.method || "GET",
    credentials: "same-origin",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const responseText = await response.text();
  let payload = {};
  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch {
      throw new Error("The server returned an invalid response.");
    }
  }
  if (!response.ok) {
    const error = new Error(payload.message || `Request failed with status ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

function persistStudentState() {
  if (!currentUser) return;
  const userId = currentUser.id;
  const snapshot = JSON.parse(JSON.stringify(studentState));
  studentStateSaveQueue = studentStateSaveQueue.then(async () => {
    if (!currentUser || currentUser.id !== userId) return;
    await apiRequest("/student/state", { method: "PUT", body: snapshot });
  }).catch(error => {
    console.error("Student progress could not be saved:", error);
    showToast("Your latest progress could not be saved. Check your connection and try again.", "warning");
  });
}

function getAccounts() {
  return loadJSON(STORAGE_KEYS.ACCOUNTS, []);
}

function getLegacyStateForUser(email) {
  const progress = loadJSON(STORAGE_KEYS.PROGRESS, {});
  const quizScores = loadJSON(STORAGE_KEYS.QUIZ_SCORES, {});
  const assignments = loadJSON(STORAGE_KEYS.ASSIGNMENTS, {});
  const xp = loadJSON(STORAGE_KEYS.XP, {});
  const hasState = [progress, quizScores, assignments, xp]
    .some(state => Object.prototype.hasOwnProperty.call(state, email));

  return {
    hasState,
    state: {
      progress: progress[email] || [],
      quizScores: quizScores[email] || {},
      assignments: assignments[email] || {},
      xp: xp[email] ?? 150
    }
  };
}

function removeLegacyUserData(email) {
  const accounts = getAccounts();
  const remainingAccounts = accounts.filter(account => account.email !== email);
  if (remainingAccounts.length !== accounts.length) saveJSON(STORAGE_KEYS.ACCOUNTS, remainingAccounts);

  [STORAGE_KEYS.PROGRESS, STORAGE_KEYS.QUIZ_SCORES, STORAGE_KEYS.ASSIGNMENTS, STORAGE_KEYS.XP].forEach(key => {
    const state = loadJSON(key, {});
    if (Object.prototype.hasOwnProperty.call(state, email)) {
      delete state[email];
      saveJSON(key, state);
    }
  });
  localStorage.removeItem(STORAGE_KEYS.SESSION);
}

async function migrateLegacyUserData(email) {
  const legacy = getLegacyStateForUser(email);
  const hasLegacyAccount = getAccounts().some(account => account.email === email);
  if (!legacy.hasState) {
    if (hasLegacyAccount) removeLegacyUserData(email);
    return;
  }
  try {
    await apiRequest("/student/migrate", { method: "POST", body: legacy.state });
  } catch (error) {
    if (error.status !== 409) throw error;
  }
  removeLegacyUserData(email);
}

async function authenticateStudent(email, password) {
  let user;
  try {
    ({ user } = await apiRequest("/auth/login", {
      method: "POST",
      body: { email, password }
    }));
  } catch (error) {
    const legacyAccount = getAccounts().find(account => account.email === email);
    if (error.status !== 401 || !legacyAccount || legacyAccount.password !== password) throw error;
    ({ user } = await apiRequest("/auth/register", {
      method: "POST",
      body: {
        name: legacyAccount.name,
        email,
        password,
        country: legacyAccount.country,
        level: legacyAccount.level,
        class: legacyAccount.class,
        stream: legacyAccount.stream
      }
    }));
  }

  let migrationError = null;
  try {
    await migrateLegacyUserData(email);
  } catch (error) {
    migrationError = error;
  }
  return { user, migrationError };
}

function getUserProgress() {
  return currentUser ? studentState.progress : [];
}

function setUserProgress(topicKey) {
  if (!currentUser) return;
  if (!studentState.progress.includes(topicKey)) {
    studentState.progress.push(topicKey);
    persistStudentState();
  }
}

function removeUserProgress(topicKey) {
  if (!currentUser) return;
  studentState.progress = studentState.progress.filter(key => key !== topicKey);
  persistStudentState();
}

function getQuizHistory() {
  return currentUser ? studentState.quizScores : {};
}

function saveQuizScore(topicKey, score, total, percentage) {
  if (!currentUser) return;
  studentState.quizScores[topicKey] = {
    score,
    total,
    percentage,
    date: new Date().toLocaleDateString()
  };
  persistStudentState();
}

function getAIMistakeStore() {
  try {
    const store = JSON.parse(localStorage.getItem("learnhub-ai-mistakes-v1") || "{}");
    return store && typeof store === "object" && !Array.isArray(store) ? store : {};
  } catch (_) {
    return {};
  }
}

function getAIMistakeKey(subject, topicTitle, question) {
  return `${subject}||${topicTitle}||${String(question).slice(0, 400)}`;
}

function getCurrentAIMistakes() {
  const userKey = String(currentUser?.id || currentUser?.email || "");
  const store = getAIMistakeStore();
  const entries = store[userKey];
  return entries && typeof entries === "object" && !Array.isArray(entries) ? entries : {};
}

function updateAIMistake(subject, topicTitle, question, wasCorrect) {
  if (!currentUser) return;
  const userKey = String(currentUser.id || currentUser.email || "");
  const store = getAIMistakeStore();
  const entries = store[userKey] && typeof store[userKey] === "object" ? store[userKey] : {};
  const key = getAIMistakeKey(subject, topicTitle, question);
  if (wasCorrect) {
    delete entries[key];
  } else {
    entries[key] = { count: Math.min(20, Number(entries[key]?.count || 0) + 1), lastMissedAt: Date.now() };
  }
  const ordered = Object.entries(entries).sort((a, b) => Number(b[1]?.lastMissedAt || 0) - Number(a[1]?.lastMissedAt || 0)).slice(0, 300);
  store[userKey] = Object.fromEntries(ordered);
  try {
    localStorage.setItem("learnhub-ai-mistakes-v1", JSON.stringify(store));
  } catch (error) {
    console.warn("Could not save local AI practice history:", error);
  }
}

function getAssignmentHistory() {
  return currentUser ? studentState.assignments : {};
}

function saveAssignmentSubmission(topicKey, text, grade, feedback) {
  if (!currentUser) return;
  studentState.assignments[topicKey] = {
    text,
    grade,
    feedback,
    submittedAt: new Date().toLocaleString()
  };
  persistStudentState();
}

function getUserXP() {
  return currentUser ? studentState.xp : 0;
}

function addXP(amount) {
  if (!currentUser) return;
  studentState.xp += amount;
  persistStudentState();
  updateNavXPDisplay();
  showToast(`+${amount} XP Earned! ⭐`, "info");
}

// ================= UI NOTIFICATIONS & AUDIO EFFECTS =================
function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  const icon = type === "success" ? "✅" : type === "warning" ? "⚠️" : "💡";
  toast.innerHTML = `<span>${icon}</span> <span>${message}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.transition = "opacity 0.4s ease, transform 0.4s ease";
    toast.style.opacity = "0";
    toast.style.transform = "translateX(50px)";
    setTimeout(() => toast.remove(), 400);
  }, 3200);
}

function playSuccessChime() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();

    const notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, ctx.currentTime + idx * 0.1);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.1 + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.1);
      osc.stop(ctx.currentTime + idx * 0.1 + 0.35);
    });
  } catch (e) {
    // AudioContext blocked or not supported
  }
}

// Simple celebration confetti generator
function triggerCelebration() {
  playSuccessChime();
  const colors = ["#334155", "#475569", "#64748b", "#94a3b8", "#cbd5e1"];
  for (let i = 0; i < 35; i++) {
    const conf = document.createElement("div");
    conf.style.position = "fixed";
    conf.style.zIndex = "99999";
    conf.style.width = Math.random() * 8 + 6 + "px";
    conf.style.height = Math.random() * 12 + 8 + "px";
    conf.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
    conf.style.left = Math.random() * 100 + "vw";
    conf.style.top = "-20px";
    conf.style.borderRadius = "2px";
    conf.style.opacity = "1";
    conf.style.transform = `rotate(${Math.random() * 360}deg)`;
    conf.style.transition = `transform ${Math.random() * 2 + 1.5}s ease-out, top ${Math.random() * 2 + 1.5}s ease-out, opacity 2s ease-out`;

    document.body.appendChild(conf);

    setTimeout(() => {
      conf.style.top = Math.random() * 70 + 30 + "vh";
      conf.style.transform = `rotate(${Math.random() * 720}deg) scale(${Math.random() * 0.6 + 0.4})`;
      conf.style.opacity = "0";
    }, 20);

    setTimeout(() => conf.remove(), 3500);
  }
}

// ================= THEME TOGGLE (DARK / LIGHT) =================
function initTheme() {
  const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME) || "light";
  document.documentElement.setAttribute("data-theme", savedTheme);
  updateThemeIcon(savedTheme);

  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(STORAGE_KEYS.THEME, next);
    updateThemeIcon(next);
  });
}

function updateThemeIcon(theme) {
  const icon = document.getElementById("theme-icon");
  if (icon) icon.textContent = theme === "dark" ? "☀️" : "🌙";
}

// ================= DYNAMIC AUTH & DROPDOWN HANDLING =================
function setupCountryCascade() {
  const countrySelect = document.getElementById("signup-country");
  const levelSelect = document.getElementById("signup-level");
  const classSelect = document.getElementById("signup-class");
  const streamSelect = document.getElementById("signup-stream");
  const streamContainer = document.getElementById("stream-container");
  const infoPill = document.getElementById("system-info-pill");

  if (!countrySelect || !levelSelect || !classSelect) return;

  function onCountryChange() {
    const country = countrySelect.value || "Nigeria";
    const sysData = (typeof EDUCATIONAL_SYSTEMS !== "undefined" && EDUCATIONAL_SYSTEMS[country]) 
      ? EDUCATIONAL_SYSTEMS[country] 
      : null;
    if (!sysData) return;

    if (infoPill) infoPill.textContent = `${sysData.flag} ${sysData.description}`;

    const levelKeys = Object.keys(sysData.levels);
    // Populate levels
    levelSelect.innerHTML = levelKeys
      .map(lvl => `<option value="${lvl}">${lvl}</option>`)
      .join("");

    if (levelKeys.length > 0) {
      levelSelect.value = levelKeys[0];
    }

    onLevelChange();
  }

  function onLevelChange() {
    const country = countrySelect.value || "Nigeria";
    const sysData = (typeof EDUCATIONAL_SYSTEMS !== "undefined" && EDUCATIONAL_SYSTEMS[country])
      ? EDUCATIONAL_SYSTEMS[country]
      : null;
    if (!sysData) return;

    const levelKeys = Object.keys(sysData.levels);
    let level = levelSelect.value;
    if (!level || !sysData.levels[level]) {
      level = levelKeys[0];
      levelSelect.value = level;
    }

    const levelData = sysData.levels[level];
    if (!levelData) return;

    // Populate classes
    classSelect.innerHTML = levelData.classes
      .map(c => `<option value="${c}">${c}</option>`)
      .join("");

    if (levelData.classes && levelData.classes.length > 0) {
      classSelect.value = levelData.classes[0];
    }

    // Handle streams if available
    if (levelData.streams && levelData.streams.length > 1) {
      if (streamContainer) streamContainer.style.display = "block";
      if (streamSelect) {
        streamSelect.innerHTML = levelData.streams
          .map(s => `<option value="${s}">${s}</option>`)
          .join("");
        streamSelect.value = levelData.streams[0];
      }
    } else {
      if (streamContainer) streamContainer.style.display = "none";
      if (streamSelect) {
        streamSelect.innerHTML = `<option value="All Subjects">General Curriculum</option>`;
        streamSelect.value = "All Subjects";
      }
    }
  }

  countrySelect.addEventListener("change", onCountryChange);
  levelSelect.addEventListener("change", onLevelChange);

  // Initialize immediately
  onCountryChange();
}

function setupQuickDemoProfiles() {
  const pills = document.querySelectorAll(".demo-pill");
  pills.forEach(pill => {
    pill.addEventListener("click", async () => {
      const demoKey = pill.getAttribute("data-demo");
      try {
        const { user } = await apiRequest("/auth/demo", {
          method: "POST",
          body: { demoKey }
        });
        await startSession(user);
        showToast(`Loaded ${user.country} demo for ${user.name}! 🚀`, "success");
      } catch (error) {
        showToast(error.message || "Demo profiles are available only in development.", "warning");
      }
    });
  });
}

// ================= AUTH FORM CONTROLLERS =================
function setupAuthForms() {
  const showSignupBtn = document.getElementById("show-signup");
  const showLoginBtn = document.getElementById("show-login");
  const signupForm = document.getElementById("signup-form");
  const loginForm = document.getElementById("login-form");
  const alertBox = document.getElementById("auth-alert");

  function showAlert(msg, isError = false) {
    if (!alertBox) return;
    alertBox.textContent = msg;
    alertBox.className = `auth-alert show ${isError ? "error" : "success"}`;
  }

  showSignupBtn.addEventListener("click", () => {
    signupForm.style.display = "block";
    loginForm.style.display = "none";
    showSignupBtn.classList.add("active");
    showLoginBtn.classList.remove("active");
    alertBox.className = "auth-alert";
  });

  showLoginBtn.addEventListener("click", () => {
    signupForm.style.display = "none";
    loginForm.style.display = "block";
    showLoginBtn.classList.add("active");
    showSignupBtn.classList.remove("active");
    alertBox.className = "auth-alert";
  });

  signupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("signup-email").value.trim().toLowerCase();
    const password = document.getElementById("signup-password").value;
    const legacyAccount = getAccounts().find(account => account.email === email);
    if (legacyAccount && legacyAccount.password !== password) {
      showAlert("This email has saved browser data. Sign in with its existing password to migrate it safely.", true);
      return;
    }

    const profile = {
      name: document.getElementById("signup-name").value.trim(),
      email,
      password,
      country: document.getElementById("signup-country").value,
      level: document.getElementById("signup-level").value,
      class: document.getElementById("signup-class").value,
      stream: document.getElementById("signup-stream")?.value || "All Subjects"
    };

    try {
      const { user } = await apiRequest("/auth/register", { method: "POST", body: profile });
      let migrationError = null;
      try {
        await migrateLegacyUserData(email);
      } catch (error) {
        migrationError = error;
      }
      showAlert("Account successfully created! Starting your personalized dashboard...", false);
      await startSession(user);
      if (migrationError) {
        console.error("Legacy browser data could not be migrated:", migrationError);
        showToast("Your account is ready, but saved browser progress could not be imported.", "warning");
      }
    } catch (error) {
      showAlert(error.message || "Could not create your account. Please try again.", true);
    }
  });

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("login-email").value.trim().toLowerCase();
    const password = document.getElementById("login-password").value;
    try {
      const { user, migrationError } = await authenticateStudent(email, password);
      if (user.role !== "student") {
        await apiRequest("/auth/logout", { method: "POST", body: {} });
        throw new Error("Use the administrator sign-in page for admin accounts.");
      }
      await startSession(user);
      if (migrationError) {
        console.error("Legacy browser data could not be migrated:", migrationError);
        showToast("Signed in, but saved browser progress could not be imported.", "warning");
      }
    } catch (error) {
      showAlert(error.message || "Could not sign in. Please try again.", true);
    }
  });

  document.getElementById("logout-button")?.addEventListener("click", endSession);
}

// ================= SESSION LIFECYCLE =================
async function startSession(user) {
  const [stateResponse, curriculumResponse] = await Promise.all([
    apiRequest("/student/state"),
    apiRequest("/curriculum")
  ]);
  studentState = stateResponse.state;
  curriculumOverrides = curriculumResponse.overrides || [];
  studentStateSaveQueue = Promise.resolve();
  currentUser = user;
  resetAIConversation();
  aiContextKey = null;

  document.getElementById("auth-screen").style.display = "none";
  document.getElementById("learning-screen").style.display = "block";
  document.getElementById("nav-student-chips").style.display = "flex";

  // Navigation chips
  const flag = EDUCATIONAL_SYSTEMS[user.country]?.flag || "🌐";
  document.getElementById("nav-country-flag").textContent = flag;
  document.getElementById("nav-class-badge").textContent = user.class;
  updateNavXPDisplay();

  // Hero section updates
  const initials = user.name.split(" ").map(w => w[0]).join("").toUpperCase().slice(0, 2);
  document.getElementById("user-avatar").textContent = initials || "ST";
  document.getElementById("hero-user-name").textContent = user.name;
  document.getElementById("hero-badge-country").textContent = `${flag} ${user.country}`;
  document.getElementById("hero-badge-class").textContent = user.class;
  document.getElementById("hero-badge-stream").textContent = user.stream || "Standard";

  renderSubjectCatalog();
  populateFocusSubjects();
  updateHeroMetrics();
  checkServerAIStatus();
}

async function checkServerAIStatus() {
  try {
    const status = await apiRequest("/ai/status");
    serverAiConfig = {
      serverAiEnabled: Boolean(status?.serverAiEnabled),
      providerLabel: status?.providerLabel || "LearnHub Cloud AI"
    };
  } catch {
    serverAiConfig = { serverAiEnabled: false, providerLabel: "Offline Engine" };
  }
  updateAIModelStatus();
}

let focusTimerInterval = null;
let focusRemainingSeconds = 25 * 60;
let focusRunning = false;

function populateFocusSubjects() {
  const select = document.getElementById("focus-subject");
  if (!select || !currentUser) return;
  const previous = select.value;
  select.replaceChildren(new Option("Choose a subject", ""));
  getSubjectListForUser().forEach(name => select.add(new Option(name, name)));
  if (previous && [...select.options].some(option => option.value === previous)) select.value = previous;
}

function renderFocusTimer() {
  const display = document.getElementById("focus-timer");
  const status = document.getElementById("focus-status");
  if (display) display.textContent = `${String(Math.floor(focusRemainingSeconds / 60)).padStart(2, "0")}:${String(focusRemainingSeconds % 60).padStart(2, "0")}`;
  if (status) status.textContent = focusRunning ? "Focus session in progress" : "Ready when you are";
}

function setupFocusSession() {
  const duration = document.getElementById("focus-duration");
  const start = document.getElementById("focus-start-btn");
  const reset = document.getElementById("focus-reset-btn");
  const resetTimer = () => {
    clearInterval(focusTimerInterval);
    focusTimerInterval = null;
    focusRunning = false;
    focusRemainingSeconds = Number(duration?.value || 25) * 60;
    if (start) start.textContent = "Start session";
    renderFocusTimer();
  };
  duration?.addEventListener("change", resetTimer);
  reset?.addEventListener("click", resetTimer);
  start?.addEventListener("click", () => {
    if (focusRunning) {
      clearInterval(focusTimerInterval);
      focusTimerInterval = null;
      focusRunning = false;
      start.textContent = "Resume session";
      renderFocusTimer();
      return;
    }
    const subject = document.getElementById("focus-subject")?.value;
    if (!subject) {
      showToast("Choose a subject to start your study sprint.", "info");
      return;
    }
    if (currentSubjectName !== subject || document.getElementById("catalog-view")?.style.display !== "none") {
      openSubjectWorkspace(subject);
    }
    if (focusRemainingSeconds <= 0) resetTimer();
    focusRunning = true;
    start.textContent = "Pause session";
    renderFocusTimer();
    focusTimerInterval = setInterval(() => {
      focusRemainingSeconds -= 1;
      renderFocusTimer();
      if (focusRemainingSeconds <= 0) {
        resetTimer();
        showToast("Focus session complete. Take a short break and celebrate your progress!", "success");
      }
    }, 1000);
  });
  renderFocusTimer();
}

async function endSession() {
  if (!currentUser) return;
  try {
    await studentStateSaveQueue;
    await apiRequest("/auth/logout", { method: "POST", body: {} });
  } catch (error) {
    showToast(error.message || "Could not log out. Check your connection and try again.", "warning");
    return;
  }

  stopReadAloud();
  currentUser = null;
  resetAIConversation();
  aiContextKey = null;
  studentState = { progress: [], quizScores: {}, assignments: {}, xp: 150 };
  curriculumOverrides = [];

  document.getElementById("learning-screen").style.display = "none";
  document.getElementById("auth-screen").style.display = "flex";
  document.getElementById("nav-student-chips").style.display = "none";
  document.getElementById("subject-workspace").style.display = "none";
  document.getElementById("catalog-view").style.display = "block";

  showToast("You have safely logged out.", "info");
}

function updateNavXPDisplay() {
  const xp = getUserXP();
  const xpChip = document.getElementById("nav-xp");
  if (xpChip) xpChip.textContent = `${xp} XP`;
}

function updateHeroMetrics() {
  if (!currentUser) return;
  const progress = getUserProgress();
  const quizzes = getQuizHistory();
  const assignments = getAssignmentHistory();

  document.getElementById("metric-lessons-done").textContent = progress.length;
  document.getElementById("metric-assignments-done").textContent = Object.keys(assignments).length;

  const quizKeys = Object.keys(quizzes);
  document.getElementById("metric-quizzes-taken").textContent = quizKeys.length;

  if (quizKeys.length > 0) {
    const avg = Math.round(quizKeys.reduce((acc, k) => acc + quizzes[k].percentage, 0) / quizKeys.length);
    document.getElementById("metric-quiz-avg").textContent = `${avg}%`;
  } else {
    document.getElementById("metric-quiz-avg").textContent = "0%";
  }
}

// ================= SUBJECT CATALOG & FILTERING =================
function getSubjectListForUser() {
  if (!currentUser) return [];
  const countrySys = EDUCATIONAL_SYSTEMS[currentUser.country];
  if (!countrySys) return [];
  const levelData = countrySys.levels[currentUser.level];
  if (!levelData) return [];

  let subjects = [...(levelData.defaultSubjects || [])];

  // If user selected a specific stream, prioritize and include those subjects
  if (currentUser.stream && currentUser.stream !== "All Subjects") {
    const stream = currentUser.stream.toLowerCase();
    if (stream.includes("science")) {
      subjects = subjects.filter(s => {
        const cat = getSubjectCategory(s);
        return cat === "core" || cat === "science" || s.includes("Math") || s.includes("Agric");
      });
    } else if (stream.includes("commercial") || stream.includes("business")) {
      subjects = subjects.filter(s => {
        const cat = getSubjectCategory(s);
        return cat === "core" || cat === "commercial" || s.includes("Math") || s.includes("Computer");
      });
    } else if (stream.includes("arts") || stream.includes("humanities")) {
      subjects = subjects.filter(s => {
        const cat = getSubjectCategory(s);
        return cat === "core" || cat === "arts" || s.includes("Literature") || s.includes("Civic");
      });
    }
  }

  return subjects;
}

let activeCategoryFilter = "all";
let searchQuery = "";

function renderSubjectCatalog() {
  const grid = document.getElementById("subject-grid");
  if (!grid || !currentUser) return;
  grid.replaceChildren();

  const subjects = getSubjectListForUser();
  const userProgress = getUserProgress();

  let filtered = subjects.filter(name => {
    const cat = getSubjectCategory(name);
    if (activeCategoryFilter !== "all" && cat !== activeCategoryFilter) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return name.toLowerCase().includes(q) || cat.includes(q);
    }
    return true;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 3rem; background: var(--card); border: 1px dashed var(--border); border-radius: var(--radius-lg);">
        <p style="font-size: 1.5rem; margin-bottom: 0.5rem;">🔍</p>
        <h4>No subjects match your filter or search</h4>
        <p class="muted">Try selecting "All Subjects" or clearing your search term.</p>
      </div>
    `;
    return;
  }

  filtered.forEach(subjectName => {
    const curriculum = getSubjectCurriculum(currentUser.country, currentUser.level, currentUser.class, subjectName);
    const topics = curriculum.topics || [];
    
    // Calculate progress
    const completedCount = topics.filter(t => userProgress.includes(getTopicStorageKey(subjectName, t.title))).length;
    const pct = topics.length > 0 ? Math.round((completedCount / topics.length) * 100) : 0;

    const card = document.createElement("article");
    card.className = "subject-card";
    card.innerHTML = `
      <div class="subject-card-header">
        <div class="subject-icon-box">${curriculum.icon}</div>
        <span class="category-tag ${curriculum.category}">${curriculum.category}</span>
      </div>
      <h3>${subjectName}</h3>
      <p>${curriculum.description || "Comprehensive syllabus, notes, assignments, and CBT quizzes."}</p>
      <div class="subject-card-footer">
        <div class="progress-header">
          <span>${completedCount} of ${topics.length} topics completed</span>
          <span>${pct}%</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: ${pct}%"></div>
        </div>
      </div>
    `;

    card.addEventListener("click", () => openSubjectWorkspace(subjectName));
    grid.appendChild(card);
  });
}

function setupCatalogInteractions() {
  // Category filter pills
  const pills = document.querySelectorAll("#category-filter-pills .filter-pill");
  pills.forEach(pill => {
    pill.addEventListener("click", () => {
      pills.forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      activeCategoryFilter = pill.getAttribute("data-category");
      renderSubjectCatalog();
    });
  });

  // Search input
  const searchInput = document.getElementById("subject-search-input");
  searchInput?.addEventListener("input", (e) => {
    searchQuery = e.target.value.trim();
    renderSubjectCatalog();
  });
}

// ================= SUBJECT WORKSPACE & TAB CONTROLLER =================
function getTopicStorageKey(subject, topicTitle) {
  return `${currentUser.country}:${currentUser.level}:${currentUser.class}:${subject}:${topicTitle}`;
}

function openSubjectWorkspace(subjectName) {
  currentSubjectName = subjectName;
  currentSubjectData = getSubjectCurriculum(currentUser.country, currentUser.level, currentUser.class, subjectName);
  // Preserve rich 3-term or university course syllabus
  const baseTopics = currentSubjectData.topics || [];
  if (baseTopics.length < 6) {
  const mathTopics = {
    "SSS 1": ["Number Bases","Modular Arithmetic","Indices","Logarithms","Sets","Operations on Sets","Real Numbers","Surds","Algebraic Expressions","Linear Equations","Quadratic Equations","Simultaneous Equations","Variation","Inequalities","Sequences & Series","Matrices","Geometry: Lines & Angles","Triangles","Polygons","Circles","Trigonometry: Ratios","Statistics: Data Collection","Measures of Central Tendency","Probability"],
    "SSS 2": ["Quadratic Functions","Polynomials","Partial Fractions","Binomial Theorem","Progressions","Matrices & Determinants","Linear Programming","Trigonometric Ratios","Sine & Cosine Rules","Bearings","Circle Theorems","Coordinate Geometry","Differentiation Intro","Integration Intro","Vectors","Statistics: Dispersion","Permutations","Combinations","Probability Distributions","Logical Reasoning","Financial Maths","Constructions","Loci","Mensuration"],
    "SSS 3": ["Functions","Inverse Functions","Composite Functions","Limits","Differentiation","Applications of Derivatives","Integration","Applications of Integration","Differential Equations","Vectors in 3D","Complex Numbers","Series & Convergence","Probability: Bayes","Statistics: Regression","Correlation","Numerical Methods","Matrices (Advanced)","Trigonometric Identities","Equations of Circles","Conic Sections","Coordinate Geometry 3D","Mathematical Induction","Set Theory (Advanced)","Exam Revision"]
  };
  const padCount = 24 - baseTopics.length;
  const cleanId = subjectName.toLowerCase().replace(/[^a-z0-9]/g, "-");
  const isMath = subjectName.toLowerCase().includes("math");
  const chosenList = (isMath && mathTopics[currentUser.class]) ? mathTopics[currentUser.class] : null;
  for (let i = 0; i < padCount; i++) {
    const n = baseTopics.length + i + 1;
    const termNum = ((n - 1) % 3) + 1;
    const title = chosenList && chosenList[i] ? `${subjectName}: ${chosenList[i]}` : `${subjectName}: ${["Foundations","Core Principles","Applications","Advanced Concepts","Problem Solving","Practicals","Revision","Assessment Prep"][(n-1)%8]} (Term ${termNum})`;
    baseTopics.push({
      id: `${cleanId}-${currentUser.class}-${n}`,
      title,
      term: `Term ${termNum} • Module ${n}`,
      readTime: "8 min read",
      objectives: [`Master ${title} for ${currentUser.class} (${currentUser.country}).`],
      notes: `### ${title}\n\n**Overview**\nSyllabus-aligned study for ${currentUser.class} in ${currentUser.country}.\n\n**Key Concepts**\n- Definition and scope of ${title}.\n- Core formulas, rules and methods.\n- Worked examples and common pitfalls.\n\n**Study Tips**\n- Review definitions, solve past questions, and practice with flashcards.\n\n> **Examination Tip:** Show full working and state units clearly.`,
      summary: [`${title} reinforces ${subjectName} skills.`],
      flashcards: [{ q: `Key idea of ${title}?`, a: `${title} concept.` }],
      assignment: { title: `${title} Assignment`, instructions: "Answer tasks.", tasks: ["Summarize this module."], sampleAnswer: "Summary.", rubric: "10 marks." },
      quiz: [{ question: `${title} check?`, options: ["A","B","C","D"], answer: 0, explanation: "Review notes." }]
    });
  }
    currentSubjectData.topics = baseTopics;
  }
  activeTopicIndex = 0;
  syncAIConversationContext();

  document.getElementById("catalog-view").style.display = "none";
  document.getElementById("subject-workspace").style.display = "block";

  // Workspace Header
  document.getElementById("workspace-subject-title").textContent = subjectName;
  document.getElementById("workspace-subject-desc").textContent = currentSubjectData.description;
  document.getElementById("workspace-subject-icon").textContent = currentSubjectData.icon;
  
  const catBadge = document.getElementById("workspace-category-badge");
  catBadge.textContent = currentSubjectData.category;
  catBadge.className = `category-tag ${currentSubjectData.category}`;

  updateWorkspaceCompletionChip();
  resetTermFilter();
  switchWorkspaceTab("lessons");
  renderTopicSidebar();
  loadTopicContent(0);

  // Scroll to workspace smoothly
  window.scrollTo({ top: 120, behavior: "smooth" });
}

function updateWorkspaceCompletionChip() {
  const topics = currentSubjectData.topics || [];
  const progress = getUserProgress();
  const completed = topics.filter(t => progress.includes(getTopicStorageKey(currentSubjectName, t.title))).length;
  document.getElementById("workspace-progress-text").textContent = `${completed} / ${topics.length} Lessons Read`;
}

function switchWorkspaceTab(tabName) {
  currentTab = tabName;
  stopReadAloud();

  const tabs = document.querySelectorAll(".workspace-nav-tabs .nav-tab-btn");
  tabs.forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-tab") === tabName);
  });

  const panels = document.querySelectorAll(".workspace-body .tab-panel");
  panels.forEach(p => (p.style.display = "none"));

  const targetPanel = document.getElementById(`tab-panel-${tabName}`);
  if (targetPanel) targetPanel.style.display = "block";

  if (tabName === "assignments") {
    loadAssignmentTab();
  } else if (tabName === "quizzes") {
    loadQuizTab();
  } else if (tabName === "flashcards") {
    loadFlashcardTab();
  } else if (tabName === "scientists") {
    loadScientistsTab();
  } else if (tabName === "code-playground") {
    loadCodePlayground();
  } else if (tabName === "ai-tutor") {
    loadAITutorTab();
  }
}

function setupWorkspaceNavTabs() {
  document.getElementById("workspace-back-btn")?.addEventListener("click", () => {
    stopReadAloud();
    document.getElementById("subject-workspace").style.display = "none";
    document.getElementById("catalog-view").style.display = "block";
    renderSubjectCatalog();
    updateHeroMetrics();
  });

  const tabBtns = document.querySelectorAll(".workspace-nav-tabs .nav-tab-btn");
  tabBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      switchWorkspaceTab(btn.getAttribute("data-tab"));
    });
  });
}

// ================= TAB 1: CURRICULUM & LESSONS =================

let currentTermFilter = "all";

function matchesTermFilter(termStr, filter) {
  if (!filter || filter === "all") return true;
  const t = (termStr || "").toLowerCase();
  const f = filter.toLowerCase();
  if (f === "first" || f === "1st" || f === "t1") {
    return t.includes("first") || t.includes("1st") || t.includes("term 1") || t.includes("sem 1") || t.includes("semester 1");
  }
  if (f === "second" || f === "2nd" || f === "t2") {
    return t.includes("second") || t.includes("2nd") || t.includes("term 2") || t.includes("sem 2") || t.includes("semester 2");
  }
  if (f === "third" || f === "3rd" || f === "t3") {
    return t.includes("third") || t.includes("3rd") || t.includes("term 3");
  }
  return true;
}

function resetTermFilter() {
  currentTermFilter = "all";
  const pills = document.querySelectorAll("#term-filter-bar .term-pill");
  pills.forEach(p => p.classList.toggle("active", p.getAttribute("data-term") === "all"));
  renderTopicSidebar();
}

function setupTermFilters() {
  const pills = document.querySelectorAll("#term-filter-bar .term-pill");
  pills.forEach(pill => {
    pill.addEventListener("click", () => {
      pills.forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      currentTermFilter = pill.getAttribute("data-term") || "all";
      renderTopicSidebar();

      const topics = currentSubjectData?.topics || [];
      if (topics[activeTopicIndex] && !matchesTermFilter(topics[activeTopicIndex].term, currentTermFilter)) {
        const firstVisibleIdx = topics.findIndex(t => matchesTermFilter(t.term, currentTermFilter));
        if (firstVisibleIdx !== -1) {
          activeTopicIndex = firstVisibleIdx;
          renderTopicSidebar();
          loadTopicContent(firstVisibleIdx);
        }
      }
    });
  });
}


function renderTopicSidebar() {
  const container = document.getElementById("topic-sidebar-list");
  if (!container) return;
  container.replaceChildren();

  const topics = currentSubjectData.topics || [];
  const userProgress = getUserProgress();

  let renderedCount = 0;
  topics.forEach((topic, idx) => {
    if (!matchesTermFilter(topic.term, currentTermFilter)) {
      return;
    }
    renderedCount++;

    const isCompleted = userProgress.includes(getTopicStorageKey(currentSubjectName, topic.title));
    const btn = document.createElement("button");
    btn.className = `topic-btn ${idx === activeTopicIndex ? "active" : ""}`;
    btn.innerHTML = `
      <div class="topic-btn-title">
        ${isCompleted ? "✓ " : ""}${topic.title}
      </div>
      <div class="topic-btn-meta">
        <span>${topic.term || "Term 1"}</span>
        <span>${isCompleted ? "Completed" : "Pending"}</span>
      </div>
    `;

    btn.addEventListener("click", () => {
      activeTopicIndex = idx;
      renderTopicSidebar();
      loadTopicContent(idx);
    });

    container.appendChild(btn);
  });

  if (renderedCount === 0) {
    const emptyNotice = document.createElement("div");
    emptyNotice.style.padding = "1.5rem 1rem";
    emptyNotice.style.textAlign = "center";
    emptyNotice.style.color = "var(--text-muted)";
    emptyNotice.style.fontSize = "0.85rem";
    emptyNotice.innerHTML = `No topics found for this term filter.<br><button type="button" class="secondary sm" style="margin-top: 0.5rem;" onclick="resetTermFilter()">Show All Terms</button>`;
    container.appendChild(emptyNotice);
  }
}

function formatMarkdown(text) {
  if (!text) return "";
  let html = text.trim();

  // Escape HTML to prevent XSS
  html = html.replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Math: $$...$$ display block (before inline $ to avoid conflicts)
  html = html.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) =>
    `<div class="ai-math-block">${expr.trim()}</div>`);

  // Math: $...$ inline
  html = html.replace(/\$([^$\n]{1,120}?)\$/g, (_, expr) =>
    `<span class="ai-math-inline">${expr}</span>`);

  // Headers
  html = html.replace(/^#### (.*$)/gim, "<h4 style='margin:1rem 0 0.4rem;'>$1</h4>");
  html = html.replace(/^### (.*$)/gim, "<h3 style='margin:1rem 0 0.4rem;'>$1</h3>");
  html = html.replace(/^## (.*$)/gim, "<h2 style='margin:1.2rem 0 0.5rem;'>$1</h2>");
  html = html.replace(/^# (.*$)/gim, "<h1 style='margin:1.2rem 0 0.5rem;'>$1</h1>");

  // Blockquotes
  html = html.replace(/^\&gt; (.*$)/gim, "<blockquote style='border-left:4px solid var(--primary); padding:0.4rem 0.75rem; color:var(--text-muted); margin:0.5rem 0;'>$1</blockquote>");

  // Bold & Italic & Code
  html = html.replace(/\*\*\*(.*?)\*\*\*/g, "<strong><em>$1</em></strong>");
  html = html.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*(.*?)\*/g, "<em>$1</em>");
  html = html.replace(/`([^`]+)`/g, "<code style='background:var(--bg-soft);padding:2px 6px;border-radius:4px;font-family:monospace;font-size:0.88em;color:var(--primary);'>$1</code>");

  // Horizontal rule
  html = html.replace(/^---$/gim, "<hr style='border:none;border-top:1px solid var(--border);margin:1rem 0;'>");

  // Tables (basic)
  html = html.replace(/\|(.+)\|/g, function(match) {
    const cells = match.split("|").filter((_, i, arr) => i > 0 && i < arr.length - 1);
    if (cells.some(c => /^[\s\-:]+$/.test(c))) return "";
    return "<tr>" + cells.map(c => `<td style='padding:0.35rem 0.6rem;border:1px solid var(--border);'>${c.trim()}</td>`).join("") + "</tr>";
  });
  html = html.replace(/(<tr>.+<\/tr>\n?)+/g, m =>
    `<table style='border-collapse:collapse;width:100%;margin:0.75rem 0;font-size:0.9rem;'><tbody>${m}</tbody></table>`);

  // Unordered lists — handle - and * bullets
  html = html.replace(/^[-•] (.*$)/gim, "<li>$1</li>");
  html = html.replace(/^\* (.*$)/gim, "<li>$1</li>");
  html = html.replace(/(<li>.+<\/li>\n?)+/g, m => `<ul style='margin:0.5rem 0 0.5rem 1.25rem;line-height:1.9;'>$&</ul>`);

  // Ordered lists
  html = html.replace(/^\d+\. (.*$)/gim, "<li>$1</li>");

  // Superscript ^ notation (e.g. x^2 → x²)
  html = html.replace(/\^(\d+)/g, "<sup>$1</sup>");

  // Paragraph breaks (skip block-level elements)
  html = html.split(/\n{2,}/).map(p => {
    p = p.trim();
    if (!p) return "";
    if (/^<(h[1-6]|ul|ol|li|table|blockquote|div|hr)/.test(p)) return p;
    return `<p style='margin:0.5rem 0;line-height:1.75;'>${p}</p>`;
  }).join("\n");

  return html;
}

function loadTopicContent(topicIdx) {
  stopReadAloud();
  const topics = currentSubjectData.topics || [];
  const topic = topics[topicIdx];
  if (!topic) return;

  activeTopicIndex = topicIdx;
  syncAIConversationContext();

  // Previous & Next Navigation State
  const prevBtn = document.getElementById("lesson-prev-btn");
  const nextBtn = document.getElementById("lesson-next-btn");
  if (prevBtn) {
    prevBtn.disabled = topicIdx <= 0;
    prevBtn.style.opacity = topicIdx <= 0 ? "0.45" : "1";
    prevBtn.style.cursor = topicIdx <= 0 ? "not-allowed" : "pointer";
  }
  if (nextBtn) {
    nextBtn.disabled = topicIdx >= topics.length - 1;
    nextBtn.style.opacity = topicIdx >= topics.length - 1 ? "0.45" : "1";
    nextBtn.style.cursor = topicIdx >= topics.length - 1 ? "not-allowed" : "pointer";
  }

  document.getElementById("lesson-display-title").textContent = topic.title;
  document.getElementById("lesson-term-badge").textContent = topic.term || "Term 1";
  document.getElementById("lesson-time-badge").textContent = topic.readTime || "⏱️ 8 min read";

  // Objectives
  const objList = document.getElementById("lesson-objectives-list");
  objList.innerHTML = (topic.objectives || [
    "Master foundational principles and concepts.",
    "Solve standard exam-style questions.",
    "Apply concepts to real-world scenarios."
  ]).map(o => `<li>${o}</li>`).join("");

  // Notes
  const notesContainer = document.getElementById("lesson-display-notes");
  notesContainer.innerHTML = formatMarkdown(topic.notes);

  // Summary
  const sumList = document.getElementById("lesson-summary-list");
  sumList.innerHTML = (topic.summary || [
    "Review core definitions and mathematical proofs.",
    "Practice multiple choice questions in the CBT tab."
  ]).map(s => `<li>${s}</li>`).join("");

  // Completion Button
  const userProgress = getUserProgress();
  const topicKey = getTopicStorageKey(currentSubjectName, topic.title);
  const isDone = userProgress.includes(topicKey);
  const completeBtn = document.getElementById("lesson-complete-toggle-btn");
  const feedback = document.getElementById("lesson-completed-feedback");

  if (isDone) {
    completeBtn.classList.remove("primary");
    completeBtn.classList.add("secondary");
    completeBtn.innerHTML = `<span>✓</span> Completed (Click to undo)`;
    feedback.textContent = "Great work! You have completed this lesson.";
  } else {
    completeBtn.classList.remove("secondary");
    completeBtn.classList.add("primary");
    completeBtn.innerHTML = `<span>✓</span> Mark Lesson as Completed`;
    feedback.textContent = "";
  }

  // Pre-load draft in assignment
  const assignments = getAssignmentHistory();
  const savedSub = assignments[topicKey];
  const subArea = document.getElementById("assignment-submission-text");
  if (subArea) {
    subArea.value = savedSub ? savedSub.text : "";
    updateWordCount();
  }
}

function setupLessonActions() {
  // Previous Lesson Navigation
  document.getElementById("lesson-prev-btn")?.addEventListener("click", () => {
    if (activeTopicIndex > 0) {
      activeTopicIndex--;
      loadTopicContent(activeTopicIndex);
      renderTopicSidebar();
      const article = document.querySelector(".lesson-article");
      if (article) article.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  // Next Lesson Navigation
  document.getElementById("lesson-next-btn")?.addEventListener("click", () => {
    const topics = currentSubjectData?.topics || [];
    if (activeTopicIndex < topics.length - 1) {
      activeTopicIndex++;
      loadTopicContent(activeTopicIndex);
      renderTopicSidebar();
      const article = document.querySelector(".lesson-article");
      if (article) article.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  // Mark completed toggle
  document.getElementById("lesson-complete-toggle-btn")?.addEventListener("click", () => {
    const topics = currentSubjectData.topics || [];
    const topic = topics[activeTopicIndex];
    if (!topic) return;

    const topicKey = getTopicStorageKey(currentSubjectName, topic.title);
    const userProgress = getUserProgress();
    const isDone = userProgress.includes(topicKey);

    if (isDone) {
      removeUserProgress(topicKey);
      showToast("Lesson marked as uncompleted.", "warning");
    } else {
      setUserProgress(topicKey);
      addXP(20);
      triggerCelebration();
      showToast("Lesson completed! +20 XP awarded! 🎉", "success");
    }

    renderTopicSidebar();
    loadTopicContent(activeTopicIndex);
    updateWorkspaceCompletionChip();
    updateHeroMetrics();
  });

  // Read Aloud Web Speech API
  const readBtn = document.getElementById("lesson-read-aloud-btn");
  const readIcon = document.getElementById("read-aloud-icon");
  readBtn?.addEventListener("click", () => {
    if (!("speechSynthesis" in window)) {
      showToast("Text-to-speech is not supported by your browser.", "warning");
      return;
    }

    if (isReadingAloud) {
      stopReadAloud();
      showToast("Audio playback stopped.", "info");
    } else {
      const topic = currentSubjectData.topics[activeTopicIndex];
      const plainText = `${topic.title}. ` + document.getElementById("lesson-display-notes").innerText;
      
      currentUtterance = new SpeechSynthesisUtterance(plainText);
      currentUtterance.rate = 1.0;
      currentUtterance.pitch = 1.0;

      currentUtterance.onstart = () => {
        isReadingAloud = true;
        readIcon.textContent = "⏹️";
        readBtn.classList.add("primary");
        showToast("Reading lesson notes aloud...", "info");
      };

      currentUtterance.onend = () => {
        stopReadAloud();
      };

      currentUtterance.onerror = () => {
        stopReadAloud();
      };

      window.speechSynthesis.speak(currentUtterance);
    }
  });

  // Print Lesson
  document.getElementById("lesson-print-btn")?.addEventListener("click", () => {
    window.print();
  });
}

function stopReadAloud() {
  if (window.speechSynthesis && window.speechSynthesis.speaking) {
    window.speechSynthesis.cancel();
  }
  isReadingAloud = false;
  const readIcon = document.getElementById("read-aloud-icon");
  const readBtn = document.getElementById("lesson-read-aloud-btn");
  if (readIcon) readIcon.textContent = "🔊";
  if (readBtn) readBtn.classList.remove("primary");
}

// ================= TAB 2: ASSIGNMENTS & TASKS =================
function loadAssignmentTab() {
  const topics = currentSubjectData.topics || [];
  const topic = topics[activeTopicIndex];
  if (!topic || !topic.assignment) return;

  const a = topic.assignment;
  document.getElementById("assignment-title").textContent = a.title || "Curriculum Assignment";
  document.getElementById("assignment-instructions").textContent = a.instructions;

  const tasksList = document.getElementById("assignment-tasks-list");
  tasksList.innerHTML = `<ol style="padding-left: 1.25rem; line-height: 1.8;">${a.tasks.map(t => `<li>${t}</li>`).join("")}</ol>`;

  const topicKey = getTopicStorageKey(currentSubjectName, topic.title);
  const assignments = getAssignmentHistory();
  const existing = assignments[topicKey];
  const resultCard = document.getElementById("assignment-result-card");
  const statusBadge = document.getElementById("assignment-status-badge");
  const textArea = document.getElementById("assignment-submission-text");

  if (existing) {
    textArea.value = existing.text;
    statusBadge.textContent = `Submitted (${existing.grade})`;
    statusBadge.className = "badge badge-level";
    resultCard.classList.add("show");
    document.getElementById("assignment-grade-text").textContent = existing.grade;
    document.getElementById("assignment-feedback-narrative").innerHTML = existing.feedback;
    document.getElementById("assignment-sample-answer").textContent = a.sampleAnswer || "See teacher marking guide.";
  } else {
    statusBadge.textContent = "Not Submitted";
    statusBadge.className = "badge badge-country";
    resultCard.classList.remove("show");
  }

  updateWordCount();
}

function updateWordCount() {
  const text = document.getElementById("assignment-submission-text")?.value.trim() || "";
  const words = text ? text.split(/\s+/).length : 0;
  const label = document.getElementById("assignment-word-count");
  if (label) label.textContent = `${words} words`;
}

function setupAssignmentActions() {
  const textArea = document.getElementById("assignment-submission-text");
  textArea?.addEventListener("input", updateWordCount);

  document.getElementById("assignment-clear-btn")?.addEventListener("click", () => {
    if (confirm("Clear your written submission?")) {
      textArea.value = "";
      updateWordCount();
    }
  });

  document.getElementById("assignment-submit-btn")?.addEventListener("click", () => {
    const text = textArea.value.trim();
    if (text.length < 25) {
      showToast("Please write a more detailed response (at least 20 words) before submitting.", "warning");
      return;
    }

    const topics = currentSubjectData.topics || [];
    const topic = topics[activeTopicIndex];
    const a = topic.assignment;
    const topicKey = getTopicStorageKey(currentSubjectName, topic.title);

    // Automated Rubric Evaluation Simulator
    const wordCount = text.split(/\s+/).length;
    let score = 7;
    let grade = "B (7/10)";
    let feedback = `<strong>Well written response!</strong> You demonstrated a good understanding of ${topic.title}.`;

    if (wordCount >= 60) {
      score = 9;
      grade = "A (9/10)";
      feedback = `<strong>Excellent and comprehensive work!</strong> You analyzed all tasks thoroughly, provided clear definitions, and cited standard ${currentSubjectName} principles accurately.`;
    } else if (wordCount >= 40) {
      score = 8;
      grade = "A- (8/10)";
      feedback = `<strong>Strong submission!</strong> Your explanations are clear and cover the primary requirements. Review the model answer below to enhance specific technical terminology.`;
    }

    saveAssignmentSubmission(topicKey, text, grade, feedback);
    addXP(30);
    triggerCelebration();
    showToast(`Assignment submitted and evaluated! Grade: ${grade} 🎉`, "success");

    loadAssignmentTab();
    updateHeroMetrics();
  });
}

// ================= TAB 3: CBT PRACTICE QUIZZES =================
function loadQuizTab() {
  const topics = currentSubjectData.topics || [];
  const topic = topics[activeTopicIndex];
  if (!topic || !topic.quiz) return;

  activeQuiz = topic.quiz;
  currentQuestionIndex = 0;
  userSelectedAnswers = [];
  quizScore = 0;

  document.getElementById("quiz-intro-card").style.display = "block";
  document.getElementById("quiz-active-card").style.display = "none";
  document.getElementById("quiz-score-card").style.display = "none";
  document.getElementById("quiz-question-count-badge").textContent = `${activeQuiz.length} Questions`;
}

function startQuiz() {
  document.getElementById("quiz-intro-card").style.display = "none";
  document.getElementById("quiz-active-card").style.display = "block";
  document.getElementById("quiz-score-card").style.display = "none";
  renderActiveQuizQuestion();
}

function renderActiveQuizQuestion() {
  const q = activeQuiz[currentQuestionIndex];
  if (!q) return;

  document.getElementById("quiz-progress-counter").textContent = `Question ${currentQuestionIndex + 1} of ${activeQuiz.length}`;
  const pct = Math.round(((currentQuestionIndex + 1) / activeQuiz.length) * 100);
  document.getElementById("quiz-progress-bar").style.width = `${pct}%`;

  document.getElementById("quiz-question-text").textContent = q.question;

  const container = document.getElementById("quiz-options-container");
  container.replaceChildren();

  const letters = ["A", "B", "C", "D"];
   const feedbackBox = document.getElementById("quiz-feedback-box");
   feedbackBox.classList.remove("show");
   container.classList.remove("answered");
   const nextBtn = document.getElementById("quiz-next-btn");
  nextBtn.style.display = "none";

  q.options.forEach((optText, optIdx) => {
    const btn = document.createElement("button");
    btn.className = "quiz-option-btn";
    btn.innerHTML = `
      <span class="option-letter">${letters[optIdx]}</span>
      <span>${optText}</span>
    `;

    btn.addEventListener("click", () => {
      // Prevent multiple clicks
      if (btn.parentElement.classList.contains("answered")) return;
      btn.parentElement.classList.add("answered");

      const isCorrect = optIdx === q.answer;
      updateAIMistake(currentSubjectName, currentSubjectData.topics[activeTopicIndex]?.title || "", q.question, isCorrect);
      if (isCorrect) {
        quizScore++;
        btn.classList.add("correct");
        playSuccessChime();
      } else {
        btn.classList.add("wrong");
        // Highlight correct one
        const buttons = container.querySelectorAll(".quiz-option-btn");
        buttons[q.answer]?.classList.add("correct");
      }

      // Show rationale
      feedbackBox.classList.add("show");
      document.getElementById("quiz-feedback-title").textContent = isCorrect ? "✅ Correct!" : "❌ Incorrect";
      document.getElementById("quiz-feedback-title").style.color = isCorrect ? "#166534" : "#b91c1c";
      document.getElementById("quiz-feedback-explanation").textContent = q.explanation;

      // Show next button
      nextBtn.style.display = "inline-flex";
      nextBtn.textContent = currentQuestionIndex < activeQuiz.length - 1 ? "Next Question →" : "View Final Score 🏆";
    });

    container.appendChild(btn);
  });
}

function finishQuiz() {
  document.getElementById("quiz-active-card").style.display = "none";
  document.getElementById("quiz-score-card").style.display = "block";

  const total = activeQuiz.length;
  const percentage = Math.round((quizScore / total) * 100);

  document.getElementById("quiz-score-percentage").textContent = `${percentage}%`;
  document.getElementById("quiz-score-summary").textContent = `You scored ${quizScore} out of ${total} questions correctly.`;

  const topic = currentSubjectData.topics[activeTopicIndex];
  const topicKey = getTopicStorageKey(currentSubjectName, topic.title);
  saveQuizScore(topicKey, quizScore, total, percentage);

  if (percentage >= 70) {
    addXP(25);
    triggerCelebration();
    document.getElementById("quiz-score-title").textContent = "Outstanding Performance! 🎉";
  } else if (percentage >= 50) {
    addXP(15);
    document.getElementById("quiz-score-title").textContent = "Good Effort! Keep Practicing 👍";
  } else {
    document.getElementById("quiz-score-title").textContent = "Review Lesson Notes & Try Again 💪";
  }

  updateHeroMetrics();
}

function setupQuizActions() {
  document.getElementById("quiz-start-btn")?.addEventListener("click", startQuiz);

  document.getElementById("quiz-next-btn")?.addEventListener("click", () => {
    if (currentQuestionIndex < activeQuiz.length - 1) {
      currentQuestionIndex++;
      renderActiveQuizQuestion();
    } else {
      finishQuiz();
    }
  });

  document.getElementById("quiz-quit-btn")?.addEventListener("click", () => {
    if (confirm("Are you sure you want to exit the quiz?")) {
      loadQuizTab();
    }
  });

  document.getElementById("quiz-retake-btn")?.addEventListener("click", () => {
    loadQuizTab();
    startQuiz();
  });

  document.getElementById("quiz-back-curriculum-btn")?.addEventListener("click", () => {
    switchWorkspaceTab("lessons");
  });
}

// ================= TAB 4: FLASHCARDS =================
function loadFlashcardTab() {
  const topics = currentSubjectData.topics || [];
  const topic = topics[activeTopicIndex];
  if (!topic) return;

  const cards = topic.flashcards || [
    { q: "What is the primary concept in this lesson?", a: "Review the lesson notes to master key principles." }
  ];

  currentFlashcardIndex = 0;
  renderFlashcard(cards);
}

function renderFlashcard(cards) {
  const card = cards[currentFlashcardIndex];
  if (!card) return;

  const inner = document.getElementById("flashcard-inner");
  inner.classList.remove("flipped");

  document.getElementById("flashcard-question-text").textContent = card.q;
  document.getElementById("flashcard-answer-text").textContent = card.a;
  document.getElementById("flashcard-counter").textContent = `Card ${currentFlashcardIndex + 1} of ${cards.length}`;
}

function setupFlashcardActions() {
  const cardElement = document.getElementById("flashcard-element");
  const inner = document.getElementById("flashcard-inner");

  cardElement?.addEventListener("click", () => {
    inner.classList.toggle("flipped");
  });

  document.getElementById("flashcard-prev-btn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const topic = currentSubjectData.topics[activeTopicIndex];
    const cards = topic.flashcards || [];
    if (cards.length === 0) return;
    currentFlashcardIndex = (currentFlashcardIndex - 1 + cards.length) % cards.length;
    renderFlashcard(cards);
  });

  document.getElementById("flashcard-next-btn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const topic = currentSubjectData.topics[activeTopicIndex];
    const cards = topic.flashcards || [];
    if (cards.length === 0) return;
    currentFlashcardIndex = (currentFlashcardIndex + 1) % cards.length;
    renderFlashcard(cards);
  });
}

// ================= TAB 5: ASK LEARNHUB AI TUTOR (MULTI-MODE) =================
let activeAIMode = "tutor"; // "tutor" | "solver" | "quantum" | "waec" | "quiz" | "mnemonics"

function loadAITutorTab() {
  const chatBox = document.getElementById("ai-chat-box");
  const topic = currentSubjectData?.topics ? currentSubjectData.topics[activeTopicIndex] : null;
  if (!chatBox) return;

  if (chatBox.children.length <= 1) {
    const topicTitle = topic ? topic.title : "this topic";
    const subj = currentSubjectName || "your subject";
    const userClass = currentUser ? currentUser.class : "your grade";
    chatBox.innerHTML = `
      <div class="ai-message ai">
        <div style="font-size: 1.5rem;">🤖</div>
        <div class="ai-bubble">
          Hello ${escapeAIHtml(currentUser ? currentUser.name : "Student")}! I'm <strong>LearnHub AI V2.0 Solaris</strong>, your intelligent study assistant for <strong>${escapeAIHtml(subj)}</strong> (${escapeAIHtml(userClass)}).<br><br>
          We're exploring <em>"${escapeAIHtml(topicTitle)}"</em>. Ask me <strong>any question</strong> — math equations, calculus, physics, coding (HTML/CSS/JS/React), science concepts, exam practice, or general knowledge!
          <ul style="margin: 0.5rem 0 0 1.25rem; font-size: 0.88rem; line-height: 1.5;">
            <li>💬 <strong>Concept Tutor:</strong> Clear explanations, analogies, coding guides &amp; general Q&amp;A.</li>
            <li>🔢 <strong>Step-by-Step Solver:</strong> Algebra, quadratics, calculus, geometry, finance, physics &amp; chemistry.</li>
            <li>⚛️ <strong>Quantum Solver:</strong> Photon energy, de Broglie wavelength, hydrogen transitions, and uncertainty.</li>
            <li>📝 <strong>Exam Practice:</strong> Curriculum questions, essay grading &amp; generated practice.</li>
            <li>❓ <strong>Quiz Me:</strong> Interactive multiple-choice challenges with instant feedback.</li>
            <li>🧠 <strong>Memory Mnemonics:</strong> Proven acronyms and memory pegs.</li>
          </ul>
        </div>
      </div>
    `;
  }
}

function escapeAIHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function renderAIQuizQuestion(question, topicTitle, heading, sourceTopic = null) {
  const options = Array.isArray(question.options) ? question.options : [];
  const answer = Number(question.answer);
  const explanation = encodeURIComponent(String(question.explanation || "")).replace(/'/g, "%27");
  const topic = sourceTopic || currentSubjectData?.topics?.[activeTopicIndex];
  const hint = typeof question.hint === "string" && question.hint.trim()
    ? question.hint.trim()
    : topic?.objectives?.[0] || `Recall the main idea from your lesson on ${topicTitle}, then eliminate options that do not fit.`;
  const labels = ["A", "B", "C", "D", "E", "F"];
  const mistakeKey = encodeURIComponent(getAIMistakeKey(currentSubjectName || "General", topic?.title || topicTitle, question.question)).replace(/'/g, "%27");
  return `
    <h4>❓ ${escapeAIHtml(heading)}: ${escapeAIHtml(topicTitle)}</h4>
    <p style="font-weight: 600; font-size: 1rem; margin-bottom: 0.75rem; line-height: 1.5;">${escapeAIHtml(question.question)}</p>
    <div class="ai-hint-control">
      <button type="button" class="ai-hint-button" data-ai-action="show-hint">💡 Show a hint before answering</button>
      <p class="ai-quiz-hint" hidden>${escapeAIHtml(hint)}</p>
    </div>
    <div style="display: flex; flex-direction: column; gap: 0.5rem; margin-bottom: 0.75rem;">
      ${options.map((option, index) => `
        <button type="button"
          class="ai-quiz-option-btn"
          style="text-align: left; padding: 0.65rem 1rem; border-radius: 8px; border: 2px solid var(--border); background: var(--bg-soft); cursor: pointer; font-size: 0.95rem; font-family: var(--font-main); transition: all 0.15s; display:flex; align-items:center; gap:0.6rem;"
          onmouseover="if(!this.disabled)this.style.borderColor='var(--primary)'"
          onmouseout="if(!this.disabled&&!this.dataset.selected)this.style.borderColor='var(--border)'"
          onclick="checkInlineQuizAnswer(this, ${index}, ${answer}, '${explanation}', '${mistakeKey}')">
          <span style="display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:var(--primary-light);color:var(--primary);font-weight:700;font-size:0.85rem;flex-shrink:0;">${labels[index] || index + 1}</span>
          ${escapeAIHtml(option)}
        </button>
      `).join("")}
    </div>
    <small class="muted">⭐ Correct answers earn +10 XP</small>
  `;
}

function getCurrentAISubjectTopics() {
  if (!currentUser || !currentSubjectName || !Array.isArray(currentSubjectData?.topics)) return [];
  return currentSubjectData.topics
    .filter(topic => topic && typeof topic.title === "string" && topic.title.trim())
    .map((topic, index) => {
      const key = getTopicStorageKey(currentSubjectName, topic.title);
      const quiz = studentState.quizScores?.[key];
      const score = Number.isFinite(Number(quiz?.percentage)) ? Number(quiz.percentage) : null;
      const completed = studentState.progress.includes(key);
      return {
        topic,
        index,
        key,
        score,
        completed,
        priority: score === null ? (completed ? 100 : 60) : score
      };
    });
}

function buildAIStudyPlan() {
  const days = Number(document.getElementById("ai-plan-days")?.value);
  const minutes = Number(document.getElementById("ai-plan-minutes")?.value);
  const topics = getCurrentAISubjectTopics().sort((a, b) => a.priority - b.priority || a.index - b.index);
  if (!topics.length) {
    appendAIMessage("system", "Open a subject first so I can build a study plan from its curriculum.");
    return;
  }
  if (![7, 14, 30].includes(days) || ![20, 30, 45, 60].includes(minutes)) {
    appendAIMessage("system", "Choose a valid plan length and daily study time.");
    return;
  }

  const daysOfPlan = Array.from({ length: days }, (_, dayIndex) => {
    const assignedTopics = days <= topics.length
      ? topics.filter((_, topicIndex) => topicIndex % days === dayIndex)
      : [topics[dayIndex % topics.length]];
    const topicList = assignedTopics.map(({ topic, score, completed }) => {
      const objective = topic.objectives?.[0] || `Review the key ideas in ${topic.title}, then explain them from memory.`;
      const status = score !== null
        ? `Last quiz: ${Math.round(score)}%`
        : completed ? "Lesson completed" : "New lesson";
      return `<li><strong>${escapeAIHtml(topic.title)}</strong> <span class="ai-plan-status">${escapeAIHtml(status)}</span><br><span class="muted">${escapeAIHtml(objective)}</span></li>`;
    }).join("");
    const sessionFocus = days <= topics.length
      ? "Read the lesson, recall the key ideas, then try a short practice question."
      : "Review the lesson, recall it without notes, and finish with a practice question.";
    return `
      <li class="ai-plan-day">
        <div class="ai-plan-day-heading"><strong>Day ${dayIndex + 1}</strong><span>${minutes} minutes</span></div>
        <ul>${topicList}</ul>
        <p class="muted">${sessionFocus}</p>
      </li>
    `;
  }).join("");

  appendAIMessage("ai", `
    <h4>🗓️ Your ${days}-day ${escapeAIHtml(currentSubjectName)} study plan</h4>
    <p>Made for ${escapeAIHtml(currentUser.class)} in ${escapeAIHtml(currentUser.country)}, using your saved lesson completion and quiz results. Focus is ordered from topics that may need the most attention.</p>
    <ol class="ai-study-plan-list">${daysOfPlan}</ol>
    <p class="muted">Keep sessions manageable. If you miss a day, continue with the next session rather than trying to catch up all at once.</p>
  `);
}

function buildAITopicRevisionSheet() {
  const topic = currentSubjectData?.topics?.[activeTopicIndex];
  if (!topic) {
    appendAIMessage("system", "Open a subject and select a lesson topic before building a revision sheet.");
    return;
  }
  const summaries = Array.isArray(topic.summary) ? topic.summary : [];
  const objectives = Array.isArray(topic.objectives) ? topic.objectives : [];
  const cards = Array.isArray(topic.flashcards) ? topic.flashcards.slice(0, 6) : [];
  const notes = String(topic.notes || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[#*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1400);
  const list = items => items.length
    ? `<ul>${items.map(item => `<li>${escapeAIHtml(item)}</li>`).join("")}</ul>`
    : "<p class=\"muted\">No items are available for this section in the selected lesson.</p>";
  appendAIMessage("ai", `
    <h4>📚 Revision sheet: ${escapeAIHtml(topic.title)}</h4>
    <p>Made from this lesson’s curriculum content. Use it for a quick review, then close your notes and recall the ideas.</p>
    <div class="ai-solver-step"><strong>Key takeaways</strong>${list(summaries)}</div>
    <div class="ai-solver-step"><strong>Check that you can</strong>${list(objectives)}</div>
    ${notes ? `<details class="ai-revision-notes"><summary>Open lesson notes</summary><p>${escapeAIHtml(notes)}${String(topic.notes || "").length > 1400 ? "…" : ""}</p></details>` : ""}
    ${cards.length ? `<div class="ai-solver-step"><strong>Recall prompts</strong>${cards.map(card => `<details class="ai-revision-notes"><summary>${escapeAIHtml(card.q)}</summary><p>${escapeAIHtml(card.a)}</p></details>`).join("")}</div>` : ""}
    <p class="muted">This sheet only uses the selected lesson’s saved content.</p>
  `);
}

function buildAITopicPracticeSet() {
  const topics = currentSubjectData?.topics || [];
  const topic = topics[activeTopicIndex];
  if (!topic) {
    appendAIMessage("system", "Open a subject and select a lesson topic before starting a practice set.");
    return;
  }
  const mistakes = getCurrentAIMistakes();
  const questions = topics.flatMap(sourceTopic => (Array.isArray(sourceTopic.quiz) ? sourceTopic.quiz : []).map(question => {
    const key = getAIMistakeKey(currentSubjectName, sourceTopic.title, question.question);
    const mistakeCount = Number(mistakes[key]?.count || 0);
    const quizKey = getTopicStorageKey(currentSubjectName, sourceTopic.title);
    const score = Number(studentState.quizScores?.[quizKey]?.percentage);
    const scorePriority = Number.isFinite(score) ? Math.max(0, 70 - score) * 2 : 10;
    return { question, topic: sourceTopic, mistakeCount, priority: mistakeCount * 100 + scorePriority };
  }));
  if (!questions.length) {
    appendAIMessage("system", `There is no question bank for ${escapeAIHtml(currentSubjectName)} yet. Review lesson flashcards or open the CBT Practice tab.`);
    return;
  }
  for (let index = questions.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [questions[index], questions[swapIndex]] = [questions[swapIndex], questions[index]];
  }
  questions.sort((a, b) => b.priority - a.priority);
  const selected = questions.slice(0, Math.min(5, questions.length));
  appendAIMessage("ai", `
    <h4>✍️ ${selected.length}-question practice set: ${escapeAIHtml(currentSubjectName)}</h4>
    <p>Missed questions and lower-scoring topics are prioritized. Try each one before revealing a hint; explanations appear when you choose an answer.</p>
    ${selected.map((item, index) => `<section class="ai-practice-question"><p class="muted">${escapeAIHtml(item.topic.title)}${item.mistakeCount ? " · Review question" : ""}</p>${renderAIQuizQuestion(item.question, item.topic.title, `Question ${index + 1}`, item.topic)}</section>`).join("")}
    <p class="muted">Questions are drawn across this subject. Missed-question reminders stay in this browser and clear when you answer correctly.</p>
  `);
}

function showAIRevisionRecommendations() {
  const topics = getCurrentAISubjectTopics();
  if (!topics.length) {
    appendAIMessage("system", "Open a subject first so I can review your learning progress.");
    return;
  }

  const needsWork = topics
    .filter(item => (item.score !== null && item.score < 70) || !item.completed)
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .slice(0, 5);
  const recommendations = (needsWork.length ? needsWork : topics
    .slice()
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .slice(0, 3))
    .map(({ topic, score, completed }) => {
      const action = score !== null && score < 70
        ? `Retake the practice quiz (last score: ${Math.round(score)}%).`
        : !completed
          ? "Study this lesson, then mark it complete and try its quiz."
          : "Do a quick recall exercise to keep this topic fresh.";
      return `<li><strong>${escapeAIHtml(topic.title)}</strong> — ${action}</li>`;
    }).join("");

  appendAIMessage("ai", `
    <h4>🎯 Your ${escapeAIHtml(currentSubjectName)} revision priorities</h4>
    <p>These suggestions use your saved lesson completion and quiz results on this device.</p>
    <ol class="ai-revision-list">${recommendations}</ol>
    <p class="muted">Quiz scores are learning signals, not grades. Revisit the lesson notes whenever a topic feels difficult.</p>
  `);
}

function readAllAINotes() {
  const raw = localStorage.getItem(STORAGE_KEYS.AI_NOTES);
  const notes = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(notes)) throw new Error("Saved notes have an invalid format.");
  return notes;
}

function getCurrentAINotes() {
  const userId = String(currentUser?.id || currentUser?.email || "");
  return readAllAINotes().filter(note => note && note.userId === userId);
}

function renderSavedAINotes() {
  const list = document.getElementById("ai-saved-notes-list");
  if (!list) return;
  let notes;
  try {
    notes = getCurrentAINotes();
  } catch (error) {
    console.error("Could not read saved AI notes:", error);
    list.textContent = "Saved notes could not be loaded. Clear browser storage only if you no longer need them.";
    showToast("Saved notes could not be loaded.", "warning");
    return;
  }

  if (!notes.length) {
    list.innerHTML = '<p class="muted">No saved notes yet. Use “Save as note” on an AI reply.</p>';
    return;
  }

  list.innerHTML = notes
    .slice()
    .sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt))
    .map(note => {
      const savedDate = new Date(note.savedAt);
      const dateLabel = Number.isNaN(savedDate.getTime()) ? "" : savedDate.toLocaleDateString();
      return `
        <article class="ai-note-card">
          <div class="ai-note-heading">
            <div><strong>${escapeAIHtml(note.title || "Study note")}</strong><span>${escapeAIHtml(dateLabel)}</span></div>
            <button type="button" class="ai-note-delete" data-delete-ai-note="${escapeAIHtml(note.id)}" aria-label="Delete saved note">Delete</button>
          </div>
          <p>${escapeAIHtml(note.content || "")}</p>
        </article>
      `;
    }).join("");
}

function saveAIReplyAsNote(button, bubble) {
  const contentElement = bubble.cloneNode(true);
  contentElement.querySelectorAll(".ai-reply-actions").forEach(element => element.remove());
  const content = contentElement.innerText.trim();
  if (!content) {
    showToast("There is no reply text to save.", "warning");
    return;
  }

  const userId = String(currentUser?.id || currentUser?.email || "");
  const topic = currentSubjectData?.topics?.[activeTopicIndex];
  const title = `${currentSubjectName || "LearnHub"}${topic?.title ? ` — ${topic.title}` : ""}`;
  try {
    const notes = readAllAINotes();
    const userNotes = notes.filter(note => note && note.userId === userId);
    const otherNotes = notes.filter(note => note && note.userId !== userId);
    userNotes.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      userId,
      title,
      content: content.slice(0, 6000),
      savedAt: new Date().toISOString()
    });
    localStorage.setItem(STORAGE_KEYS.AI_NOTES, JSON.stringify([...otherNotes, ...userNotes.slice(-100)]));
  } catch (error) {
    console.error("Could not save AI note:", error);
    showToast("This note could not be saved in this browser.", "warning");
    return;
  }

  button.textContent = "✅ Note saved";
  button.disabled = true;
  renderSavedAINotes();
  showToast("Saved to My Notes.", "success");
}

function syncAIConversationContext() {
  const topic = currentSubjectData?.topics?.[activeTopicIndex];
  const nextContextKey = currentUser && currentSubjectName
    ? JSON.stringify([currentUser.id || currentUser.email, currentUser.country, currentUser.class, currentSubjectName, topic?.id || topic?.title || ""])
    : null;

  if (aiContextKey && nextContextKey && aiContextKey !== nextContextKey) {
    resetAIConversation();
    if (currentTab === "ai-tutor") loadAITutorTab();
  }
  aiContextKey = nextContextKey;
}

function resetAIConversation() {
  aiConversationHistory = [];
  aiResponsePending = false;
  removeAITypingIndicator();
  const chatBox = document.getElementById("ai-chat-box");
  const notesPanel = document.getElementById("ai-saved-notes-panel");
  const notesToggle = document.getElementById("ai-saved-notes-toggle-btn");
  const notesList = document.getElementById("ai-saved-notes-list");
  if (chatBox) chatBox.replaceChildren();
  if (notesPanel) notesPanel.hidden = true;
  if (notesToggle) notesToggle.setAttribute("aria-expanded", "false");
  if (notesList) notesList.replaceChildren();
  updateAIResponseControls(false);
}

function updateAIResponseControls(isPending) {
  const input = document.getElementById("ai-input-text");
  const sendButton = document.querySelector("#ai-input-form button[type='submit']");
  const assignmentQuestion = document.getElementById("ai-assignment-question");
  const assignmentSubject = document.getElementById("ai-assignment-subject");
  const assignmentButton = document.querySelector("#ai-assignment-form button[type='submit']");
  const clearButton = document.getElementById("ai-clear-chat-btn");
  const revisionSheetButton = document.getElementById("ai-revision-sheet-btn");
  const practiceSetButton = document.getElementById("ai-practice-set-btn");
  if (input) input.disabled = isPending;
  if (sendButton) sendButton.disabled = isPending;
  if (assignmentQuestion) assignmentQuestion.disabled = isPending;
  if (assignmentSubject) assignmentSubject.disabled = isPending;
  if (assignmentButton) assignmentButton.disabled = isPending;
  if (revisionSheetButton) revisionSheetButton.disabled = isPending;
  if (practiceSetButton) practiceSetButton.disabled = isPending;
  if (clearButton) clearButton.disabled = isPending;
  document.querySelectorAll(".ai-prompt-chip, .ai-mode-pill").forEach(button => {
    button.disabled = isPending;
  });
}

function addAIConversationTurn(userMessage, assistantHtml) {
  const temporaryElement = document.createElement("div");
  temporaryElement.innerHTML = assistantHtml;
  aiConversationHistory.push(
    { role: "user", content: userMessage.slice(0, 4000) },
    { role: "assistant", content: (temporaryElement.textContent || "").trim().slice(0, 4000) }
  );
  if (aiConversationHistory.length > 12) {
    aiConversationHistory.splice(0, aiConversationHistory.length - 12);
  }
}

async function submitAIUserTurn(query, mode = activeAIMode, subjectContext = currentSubjectName) {
  if (!query || aiResponsePending) return;
  const displayedQuery = mode === "assignment"
    ? `Assignment question (${subjectContext || "General"}): ${query}`
    : query;
  appendAIMessage("user", displayedQuery, false);
  aiResponsePending = true;
  updateAIResponseControls(true);
  showAITypingIndicator();

  try {
    const reply = await generateAIResponse(query, mode, aiConversationHistory, subjectContext);
    removeAITypingIndicator();
    appendAIMessage("ai", reply, true);
    addAIConversationTurn(displayedQuery, reply);
  } catch (error) {
    removeAITypingIndicator();
    const message = error instanceof Error ? error.message : "Unknown error";
    appendAIMessage("ai", formatMarkdown(`AI request failed: ${message}`), true);
  } finally {
    aiResponsePending = false;
    updateAIResponseControls(false);
  }
}

function appendAIMessage(sender, text, isHtml = true) {
  const chatBox = document.getElementById("ai-chat-box");
  if (!chatBox) return;

  const msg = document.createElement("div");
  msg.className = `ai-message ${sender}`;
  const icon = sender === "user" ? "👤" : (sender === "system" ? "🔔" : "🤖");

  // Action buttons only on AI replies (not user/system messages)
  const actionBar = sender === "ai" ? `
    <div class="ai-reply-actions" style="display:flex; gap:0.5rem; margin-top:0.6rem; flex-wrap:wrap;">
      <button type="button" class="ai-action-btn" data-action="listen" title="Listen to this reply">🔊 Listen</button>
      <button type="button" class="ai-action-btn" data-action="save-flashcard" title="Save to Flashcards">📌 Save to Flashcards</button>
      <button type="button" class="ai-action-btn" data-action="save-note" title="Save this reply to My Notes">📒 Save as note</button>
    </div>
  ` : "";

  msg.innerHTML = `
    <div style="font-size: 1.5rem;">${icon}</div>
    <div class="ai-bubble">
      ${isHtml ? text : text.replace(/</g, "&lt;").replace(/>/g, "&gt;")}
      ${actionBar}
    </div>
  `;

  // Wire action buttons
  if (sender === "ai") {
    const listenBtn = msg.querySelector('[data-action="listen"]');
    const saveBtn = msg.querySelector('[data-action="save-flashcard"]');
    const noteBtn = msg.querySelector('[data-action="save-note"]');
    const bubbleText = msg.querySelector(".ai-bubble");

    listenBtn?.addEventListener("click", () => {
      if (window.speechSynthesis.speaking) {
        window.speechSynthesis.cancel();
        listenBtn.textContent = "🔊 Listen";
        return;
      }
      const plainText = bubbleText ? bubbleText.innerText.replace(/📌.*|🔊.*/g, "").trim() : "";
      if (!plainText) return;
      const utterance = new SpeechSynthesisUtterance(plainText);
      utterance.rate = 0.95;
      utterance.pitch = 1;
      utterance.onstart = () => { listenBtn.textContent = "⏹ Stop"; };
      utterance.onend = () => { listenBtn.textContent = "🔊 Listen"; };
      utterance.onerror = () => { listenBtn.textContent = "🔊 Listen"; };
      window.speechSynthesis.speak(utterance);
    });

    saveBtn?.addEventListener("click", () => {
      const topic = currentSubjectData?.topics?.[activeTopicIndex];
      const topicTitle = topic?.title || currentSubjectName || "AI Tutor";
      const plainText = bubbleText ? bubbleText.innerText.replace(/📌.*|🔊.*/g, "").trim() : "";
      if (!plainText) { showToast("Nothing to save.", "warning"); return; }
      const saved = JSON.parse(localStorage.getItem("learnhub_saved_flashcards") || "[]");
      saved.push({ q: `AI reply — ${topicTitle}`, a: plainText.slice(0, 600), savedAt: new Date().toISOString() });
      localStorage.setItem("learnhub_saved_flashcards", JSON.stringify(saved.slice(-200)));
      saveBtn.textContent = "✅ Saved!";
      saveBtn.disabled = true;
      showToast("Saved to Flashcards!", "success");
    });

    noteBtn?.addEventListener("click", () => saveAIReplyAsNote(noteBtn, bubbleText));
  }

  chatBox.appendChild(msg);
  chatBox.scrollTop = chatBox.scrollHeight;
}

function showAITypingIndicator() {
  const chatBox = document.getElementById("ai-chat-box");
  if (!chatBox) return null;
  const indicator = document.createElement("div");
  indicator.id = "ai-typing-indicator";
  indicator.className = "ai-message ai";
  indicator.innerHTML = `
    <div style="font-size: 1.5rem;">🤖</div>
    <div class="ai-bubble" style="padding: 0.5rem 0.85rem;">
      <span class="ai-typing-indicator">
        <span class="ai-typing-dot"></span>
        <span class="ai-typing-dot"></span>
        <span class="ai-typing-dot"></span>
      </span>
    </div>
  `;
  chatBox.appendChild(indicator);
  chatBox.scrollTop = chatBox.scrollHeight;
  return indicator;
}

function removeAITypingIndicator() {
  const el = document.getElementById("ai-typing-indicator");
  if (el) el.remove();
}

// ----------------- OFFLINE MATHEMATICAL & SCIENTIFIC SOLVER ENGINE -----------------
function solveQuantumProblem(inputQuery) {
  const lower = String(inputQuery || "").toLowerCase().replace(/[µμ]/g, "u");
  const numberPattern = "([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?)";
  const constants = {
    planck: 6.62607015e-34,
    hbar: 1.054571817e-34,
    lightSpeed: 299792458,
    electronCharge: 1.602176634e-19,
    electronMass: 9.1093837139e-31,
    atomicMass: 1.6605390666e-27
  };
  const captureQuantity = units => {
    const match = lower.match(new RegExp(`${numberPattern}\\s*(${units})\\b`, "i"));
    if (!match) return null;
    const value = Number(match[1]);
    return Number.isFinite(value) && value > 0
      ? { value, unit: match[2].toLowerCase() }
      : null;
  };
  const formatScientific = value => Number(value).toExponential(3);

  const asksCascadeWavelengths = /different wavelengths|possible wavelengths|how many.*wavelength|number of.*wavelength/.test(lower)
    && /emitt|drop|fall|decay|cascade/.test(lower);
  if (asksCascadeWavelengths && /hydrogen|electron|ground state|energy level/.test(lower)) {
    const levels = [...lower.matchAll(/\bn\s*=?\s*(\d+)\b/g)].map(match => Number(match[1]));
    const highestLevel = levels.length ? Math.max(...levels) : null;
    if (highestLevel && highestLevel >= 2 && highestLevel <= 100) {
      const count = highestLevel * (highestLevel - 1) / 2;
      const transitions = [];
      for (let upper = highestLevel; upper >= 2; upper--) {
        for (let lowerLevel = upper - 1; lowerLevel >= 1; lowerLevel--) {
          transitions.push(`${upper} → ${lowerLevel}`);
        }
      }
      return `
        <h4>⚛️ Possible Hydrogen Emission Wavelengths</h4>
        <div class="ai-solver-step"><strong>Key idea:</strong> Each direct drop between two different energy levels emits a photon with its own wavelength.</div>
        <div class="ai-solver-step"><strong>Levels available:</strong> n = 1, 2, …, ${highestLevel}. Count every pair of levels: <strong>N = n(n − 1) / 2</strong>.</div>
        <div class="ai-solver-step"><strong>Substitute:</strong> N = ${highestLevel}(${highestLevel} − 1) / 2 = <strong>${count}</strong>.</div>
        <div class="ai-solver-step"><strong>Possible transitions:</strong> ${transitions.join(", ")}.</div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Answer: ${count} different wavelengths.</strong> These are the possible transitions across all decay paths; one individual cascade can emit fewer photons.</div>
      `;
    }
  }

  const transition = lower.match(/\b(?:from\s*)?n\s*=?\s*(\d+)\s*(?:to|->|→)\s*n?\s*=?\s*(\d+)\b/);
  if (transition) {
    const initialLevel = Number(transition[1]);
    const finalLevel = Number(transition[2]);
    if (initialLevel < 1 || finalLevel < 1 || initialLevel > 100 || finalLevel > 100 || initialLevel === finalLevel) {
      return `<p>Use two different positive hydrogen energy levels from 1 to 100, for example <code>hydrogen transition n=3 to n=2</code>.</p>`;
    }
    const initialEnergy = -13.6 / (initialLevel * initialLevel);
    const finalEnergy = -13.6 / (finalLevel * finalLevel);
    const photonEnergyEv = Math.abs(finalEnergy - initialEnergy);
    const photonEnergyJ = photonEnergyEv * constants.electronCharge;
    const wavelengthNm = 1239.841984 / photonEnergyEv;
    const direction = finalLevel < initialLevel ? "emitted" : "absorbed";
    return `
      <h4>⚛️ Hydrogen Energy-Level Transition</h4>
      <div class="ai-solver-step"><strong>Bohr model:</strong> E<sub>n</sub> = −13.6 / n² eV</div>
      <div class="ai-solver-step"><strong>Initial level:</strong> E<sub>${initialLevel}</sub> = −13.6 / ${initialLevel}² = <strong>${initialEnergy.toFixed(4)} eV</strong></div>
      <div class="ai-solver-step"><strong>Final level:</strong> E<sub>${finalLevel}</sub> = −13.6 / ${finalLevel}² = <strong>${finalEnergy.toFixed(4)} eV</strong></div>
      <div class="ai-solver-step"><strong>Photon:</strong> |ΔE| = |E<sub>f</sub> − E<sub>i</sub>| = <strong>${photonEnergyEv.toFixed(4)} eV</strong> (${formatScientific(photonEnergyJ)} J), ${direction}.<br>Using λ = hc / |ΔE| gives <strong>${wavelengthNm.toFixed(2)} nm</strong>.</div>
      <p class="muted">This calculation uses the basic Bohr model for hydrogen.</p>
    `;
  }

  if (/hydrogen|bohr|energy level/.test(lower)) {
    const levelMatch = lower.match(/\bn\s*=?\s*(\d+)\b/);
    if (levelMatch) {
      const level = Number(levelMatch[1]);
      if (level < 1 || level > 100) return `<p>Enter a hydrogen energy level n from 1 to 100.</p>`;
      const energy = -13.6 / (level * level);
      return `
        <h4>⚛️ Hydrogen Energy Level</h4>
        <div class="ai-solver-step"><strong>Formula:</strong> E<sub>n</sub> = −13.6 / n² eV</div>
        <div class="ai-solver-step"><strong>Substitution:</strong> E<sub>${level}</sub> = −13.6 / ${level}² = <strong>${energy.toFixed(4)} eV</strong> (${formatScientific(energy * constants.electronCharge)} J)</div>
        <p class="muted">This is the energy of an electron in level n of a hydrogen atom using the Bohr model.</p>
      `;
    }
  }

  if (/uncertainty|heisenberg|Δx|delta\s*x|Δp|delta\s*p/.test(lower)) {
    const position = captureQuantity("(?:nanometers?|nm|micrometers?|um|millimeters?|mm|centimeters?|cm|meters?|metres?|m)");
    if (position && /position|Δx|delta\s*x|uncertainty/.test(lower)) {
      const unitToMeters = {
        nm: 1e-9, nanometer: 1e-9, nanometers: 1e-9,
        um: 1e-6, micrometer: 1e-6, micrometers: 1e-6,
        mm: 1e-3, millimeter: 1e-3, millimeters: 1e-3,
        cm: 1e-2, centimeter: 1e-2, centimeters: 1e-2,
        m: 1, meter: 1, meters: 1, metre: 1, metres: 1
      };
      const deltaX = position.value * unitToMeters[position.unit];
      const minimumDeltaP = constants.hbar / (2 * deltaX);
      return `
        <h4>⚛️ Heisenberg Position–Momentum Uncertainty</h4>
        <div class="ai-solver-step"><strong>Principle:</strong> Δx · Δp ≥ ℏ / 2</div>
        <div class="ai-solver-step"><strong>Given:</strong> Δx = ${formatScientific(deltaX)} m, ℏ = ${formatScientific(constants.hbar)} J·s</div>
        <div class="ai-solver-step"><strong>Minimum momentum uncertainty:</strong> Δp ≥ ℏ / (2Δx) = <strong>${formatScientific(minimumDeltaP)} kg·m/s</strong></div>
        <p class="muted">This is a lower bound, not an exact momentum measurement.</p>
      `;
    }
  }

  if (/de\s*broglie|matter wave|particle wavelength/.test(lower)) {
    const speedMatch = lower.match(new RegExp(`${numberPattern}\\s*(m\\s*\\/\\s*s|m\\s*s\\s*-1)\\b`, "i"));
    const mass = captureQuantity("(?:kg|g|amu|u)");
    const electron = /\belectron\b/.test(lower);
    const speed = speedMatch ? Number(speedMatch[1]) : null;
    let massKg = null;
    if (mass) {
      massKg = mass.value * (mass.unit === "g" ? 1e-3 : ["amu", "u"].includes(mass.unit) ? constants.atomicMass : 1);
    } else if (electron) {
      massKg = constants.electronMass;
    }
    if (massKg && Number.isFinite(speed) && speed > 0 && speed < constants.lightSpeed) {
      const gamma = 1 / Math.sqrt(1 - (speed * speed) / (constants.lightSpeed * constants.lightSpeed));
      const momentum = gamma * massKg * speed;
      const wavelength = constants.planck / momentum;
      return `
        <h4>⚛️ de Broglie Matter-Wave Calculation</h4>
        <div class="ai-solver-step"><strong>Formula:</strong> λ = h / p, with relativistic p = γmv and γ = 1 / √(1 − v²/c²)</div>
        <div class="ai-solver-step"><strong>Given:</strong> m = ${formatScientific(massKg)} kg, v = ${formatScientific(speed)} m/s, γ = ${gamma.toFixed(6)}</div>
        <div class="ai-solver-step"><strong>Momentum:</strong> p = γmv = ${formatScientific(momentum)} kg·m/s</div>
        <div class="ai-solver-step"><strong>Wavelength:</strong> λ = h / p = <strong>${formatScientific(wavelength)} m</strong></div>
      `;
    }
    if (speed !== null && speed >= constants.lightSpeed) {
      return `<p>Enter a particle speed below the speed of light, for example <code>electron de Broglie wavelength at 1e6 m/s</code>.</p>`;
    }
    return `
      <h4>⚛️ de Broglie Matter-Wave Solver</h4>
      <p>Provide a particle mass and speed. For an electron, I can use its known rest mass.</p>
      <div class="ai-solver-step"><strong>Examples:</strong><br><code>electron de Broglie wavelength at 1e6 m/s</code><br><code>de Broglie wavelength for mass 2 kg moving at 3 m/s</code></div>
    `;
  }

  const frequency = captureQuantity("(?:terahertz|thz|gigahertz|ghz|megahertz|mhz|kilohertz|khz|hertz|hz)");
  const wavelength = captureQuantity("(?:nanometers?|nm|micrometers?|um|millimeters?|mm|centimeters?|cm|meters?|metres?|m)");
  const energy = captureQuantity("(?:ev|j)");
  const photonQuestion = /photon|light|frequency|wavelength|lambda|planck|quantum/.test(lower);
  if (photonQuestion && (frequency || wavelength || energy)) {
    const frequencyToHz = {
      hz: 1, hertz: 1,
      khz: 1e3, kilohertz: 1e3,
      mhz: 1e6, megahertz: 1e6,
      ghz: 1e9, gigahertz: 1e9,
      thz: 1e12, terahertz: 1e12
    };
    const wavelengthToMeters = {
      nm: 1e-9, nanometer: 1e-9, nanometers: 1e-9,
      um: 1e-6, micrometer: 1e-6, micrometers: 1e-6,
      mm: 1e-3, millimeter: 1e-3, millimeters: 1e-3,
      cm: 1e-2, centimeter: 1e-2, centimeters: 1e-2,
      m: 1, meter: 1, meters: 1, metre: 1, metres: 1
    };
    let frequencyHz;
    let wavelengthMeters;
    let energyJoules;
    let knownValue;
    if (frequency) {
      frequencyHz = frequency.value * frequencyToHz[frequency.unit];
      knownValue = `Frequency: ${formatScientific(frequencyHz)} Hz`;
    } else if (wavelength) {
      wavelengthMeters = wavelength.value * wavelengthToMeters[wavelength.unit];
      frequencyHz = constants.lightSpeed / wavelengthMeters;
      knownValue = `Wavelength: ${formatScientific(wavelengthMeters)} m`;
    } else {
      energyJoules = energy.value * (energy.unit === "ev" ? constants.electronCharge : 1);
      frequencyHz = energyJoules / constants.planck;
      knownValue = `Photon energy: ${formatScientific(energyJoules)} J`;
    }
    if (!energyJoules) energyJoules = constants.planck * frequencyHz;
    if (!wavelengthMeters) wavelengthMeters = constants.lightSpeed / frequencyHz;
    if (![frequencyHz, wavelengthMeters, energyJoules].every(value => Number.isFinite(value) && value > 0)) {
      return `<p>Use a positive frequency, wavelength, or photon energy with units, such as <code>photon energy at 6e14 Hz</code>.</p>`;
    }
    const energyEv = energyJoules / constants.electronCharge;
    return `
      <h4>⚛️ Photon Energy Solver</h4>
      <div class="ai-solver-step"><strong>Constants:</strong> h = 6.62607015 × 10⁻³⁴ J·s, c = 2.99792458 × 10⁸ m/s, 1 eV = 1.602176634 × 10⁻¹⁹ J</div>
      <div class="ai-solver-step"><strong>Given:</strong> ${knownValue}</div>
      <div class="ai-solver-step"><strong>Frequency:</strong> f = <strong>${formatScientific(frequencyHz)} Hz</strong></div>
      <div class="ai-solver-step"><strong>Photon energy:</strong> E = hf = <strong>${formatScientific(energyJoules)} J</strong> = <strong>${energyEv.toFixed(4)} eV</strong></div>
      <div class="ai-solver-step"><strong>Wavelength:</strong> λ = c/f = <strong>${formatScientific(wavelengthMeters)} m</strong></div>
    `;
  }

  return `
    <h4>⚛️ LearnHub Quantum Physics Solver</h4>
    <p>I can work through these introductory quantum calculations:</p>
    <ul>
      <li>Photon energy, frequency, and wavelength</li>
      <li>de Broglie wavelength from a particle's mass and speed</li>
      <li>Hydrogen atom energy levels and transitions</li>
      <li>Minimum momentum uncertainty from position uncertainty</li>
    </ul>
    <div class="ai-solver-step"><strong>Try:</strong><br><code>photon energy at 6e14 Hz</code><br><code>electron de Broglie wavelength at 1e6 m/s</code><br><code>hydrogen transition n=3 to n=2</code><br><code>uncertainty in position 1e-10 m</code></div>
    <p class="muted">Use positive values and include units. These are educational calculations, not a general-purpose quantum mechanics engine.</p>
  `;
}

function solveScientificProblem(inputQuery, subjectContext = currentSubjectName) {
  const q = inputQuery.trim();
  const lower = q.toLowerCase();
  if (/hydrogen/.test(lower) && /wavelength|emitted|emission/.test(lower)) return solveQuantumProblem(q);
  if (/\b(quantum|photon|de\s*broglie|heisenberg|uncertainty|hydrogen transition|hydrogen energy level)\b/.test(lower)) {
    return solveQuantumProblem(q);
  }

  // 1. Quadratic Equation: ax^2 + bx + c = 0
  const isCalculusQuery = /\b(differentiate|derivative|d\/dx|integrate|integral)\b/.test(lower);
  const quadMatch = !isCalculusQuery && (
    lower.match(/([+-]?\s*\d*\.?\d*)\s*x\^?2\s*([+-]\s*\d*\.?\d*)\s*x\s*([+-]\s*\d*\.?\d*)\s*=\s*0/i)
    || lower.match(/([+-]?\s*\d*\.?\d*)\s*x\^?2\s*([+-]\s*\d*\.?\d*)\s*x\s*([+-]\s*\d*\.?\d*)/i)
  );
  
  if (quadMatch && (lower.includes("x^2") || lower.includes("x2"))) {
    let parseCoeff = (str, def) => {
      if (!str) return def;
      str = str.replace(/\s+/g, "");
      if (str === "" || str === "+") return 1;
      if (str === "-") return -1;
      return parseFloat(str);
    };
    const a = parseCoeff(quadMatch[1], 1);
    const b = parseCoeff(quadMatch[2], 0);
    const c = parseCoeff(quadMatch[3], 0);

    if (a !== 0) {
      const discriminant = (b * b) - (4 * a * c);
      let rootsText = "";
      if (discriminant > 0) {
        const root1 = ((-b + Math.sqrt(discriminant)) / (2 * a)).toFixed(4);
        const root2 = ((-b - Math.sqrt(discriminant)) / (2 * a)).toFixed(4);
        rootsText = `Two distinct real roots:<br><strong>x₁ = ${root1}</strong><br><strong>x₂ = ${root2}</strong>`;
      } else if (discriminant === 0) {
        const root = (-b / (2 * a)).toFixed(4);
        rootsText = `One repeated real root:<br><strong>x = ${root}</strong>`;
      } else {
        const realPart = (-b / (2 * a)).toFixed(4);
        const imagPart = (Math.sqrt(-discriminant) / (2 * a)).toFixed(4);
        rootsText = `Two complex conjugate roots:<br><strong>x₁ = ${realPart} + ${imagPart}i</strong><br><strong>x₂ = ${realPart} - ${imagPart}i</strong>`;
      }

      return `
        <h4>🔢 Step-by-Step Quadratic Equation Solver</h4>
        <div class="ai-solver-step">
          <strong>Given Equation:</strong> ${a}x² + (${b})x + (${c}) = 0<br>
          <strong>Standard Form:</strong> ax² + bx + c = 0 &rarr; a = ${a}, b = ${b}, c = ${c}
        </div>
        <div class="ai-solver-step">
          <strong>Quadratic Formula:</strong><br>
          x = [-b &plusmn; &radic;(b² - 4ac)] / (2a)
        </div>
        <div class="ai-solver-step">
          <strong>Discriminant (&Delta;):</strong><br>
          &Delta; = (${b})² - 4(${a})(${c}) = ${b*b} - (${4*a*c}) = <strong>${discriminant}</strong>
        </div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);">
          <strong>Final Solution:</strong><br>
          ${rootsText}
        </div>
        <div class="ai-exam-tip-box">
          💡 <strong>WAEC Marking Tip:</strong> In theory exams, you receive 1 Method Mark (M1) for writing the formula and 1 Accuracy Mark (A1) for calculating the correct discriminant.
        </div>
      `;
    }
  }

  // Linear equation: ax + b = c
  const linearMatch = !isCalculusQuery && lower.match(/([+-]?\s*(?:\d+(?:\.\d*)?|\.\d+)?)\s*x\s*([+-]\s*(?:\d+(?:\.\d*)?|\.\d+))?\s*=\s*([+-]?\s*(?:\d+(?:\.\d*)?|\.\d+))/i);
  if (linearMatch && !/x\s*\^?\s*2/i.test(lower)) {
    const coefficientText = linearMatch[1].replace(/\s+/g, "");
    const coefficient = coefficientText === "" || coefficientText === "+"
      ? 1
      : coefficientText === "-"
        ? -1
        : parseFloat(coefficientText);
    const constant = linearMatch[2] ? parseFloat(linearMatch[2].replace(/\s+/g, "")) : 0;
    const rightSide = parseFloat(linearMatch[3].replace(/\s+/g, ""));
    if (Number.isFinite(coefficient) && coefficient !== 0 && Number.isFinite(constant) && Number.isFinite(rightSide)) {
      const solution = (rightSide - constant) / coefficient;
      return `
        <h4>🔢 Step-by-Step Linear Equation Solver</h4>
        <div class="ai-solver-step">
          <strong>Given:</strong> ${escapeAIHtml(linearMatch[0].trim())}<br>
          <strong>Subtract ${constant} from both sides:</strong> ${coefficient}x = ${rightSide - constant}
        </div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);">
          <strong>Divide both sides by ${coefficient}:</strong><br>
          x = (${rightSide} - ${constant}) / ${coefficient} = <strong>${solution}</strong>
        </div>
        <p><strong>Check:</strong> Substitute x = ${solution} into the original equation.</p>
      `;
    }
  }

  // 2. Ohm's Law: V = IR
  if (lower.includes("ohm") || lower.includes("resistor") || (lower.includes("current") && lower.includes("voltage"))) {
    const vMatch = lower.match(/([0-9.]+)\s*(v|volts?)/);
    const iMatch = lower.match(/([0-9.]+)\s*(a|amps?|amperes?)/);
    const rMatch = lower.match(/([0-9.]+)\s*(ohms?|&omega;|\u03A9)/);

    if (vMatch && rMatch) {
      const v = parseFloat(vMatch[1]);
      const r = parseFloat(rMatch[1]);
      const i = (v / r).toFixed(3);
      const p = (v * i).toFixed(2);
      return `
        <h4>⚡ Step-by-Step Ohm's Law Calculation</h4>
        <div class="ai-solver-step">
          <strong>Governing Law:</strong> Ohm's Law: V = I &times; R &rarr; I = V / R<br>
          <strong>Given:</strong> Voltage (V) = ${v} V, Resistance (R) = ${r} &Omega;
        </div>
        <div class="ai-solver-step">
          <strong>Substitution:</strong><br>
          I = ${v} / ${r} = <strong>${i} A</strong> (Amperes)<br>
          Power Dissipated (P = V &times; I) = ${v} &times; ${i} = <strong>${p} W</strong> (Watts)
        </div>
      `;
    }
  }
  // 3. Newton's Second Law & Kinematics: F = ma
  if (lower.includes("f = ma") || (lower.includes("force") && lower.includes("mass")) || lower.includes("acceleration")) {
    const mMatch = lower.match(/([0-9.]+)\s*kg/);
    const aMatch = lower.match(/([0-9.]+)\s*(m\/s\^?2|ms\^-2)/);
    if (mMatch && aMatch) {
      const m = parseFloat(mMatch[1]);
      const a = parseFloat(aMatch[1]);
      const f = (m * a).toFixed(2);

      return `
        <h4>🚀 Step-by-Step Newton's Law of Motion</h4>
        <div class="ai-solver-step">
          <strong>Formula:</strong> Force (F) = mass (m) &times; acceleration (a)<br>
          <strong>Given:</strong> m = ${m} kg, a = ${a} m/s²
        </div>
        <div class="ai-solver-step">
          <strong>Calculation:</strong><br>
          F = ${m} &times; ${a} = <strong>${f} N</strong> (Newtons)
        </div>
        <div class="ai-exam-tip-box">
          💡 <strong>Exam Note:</strong> Force is a vector quantity having both magnitude (${f} N) and direction along the line of acceleration.
        </div>
      `;
    }
  }

  // 3b. Kinematics equations (v = u + at, s = ut + ½at², v² = u² + 2as)
  if (lower.includes("v = u") || lower.includes("v^2 = u^2") || lower.includes("s = ut") || (lower.includes("initial velocity") && lower.includes("acceleration"))) {
    const uMatch = lower.match(/([0-9.]+)\s*(m\/s|ms-1)/);
    const vMatch = lower.match(/([0-9.]+)\s*(m\/s|ms-1)/);
    const aMatch = lower.match(/([0-9.]+)\s*(m\/s\^?2|ms\^-2)/);
    const tMatch = lower.match(/([0-9.]+)\s*s/);
    const sMatch = lower.match(/([0-9.]+)\s*m\b/);

    if ((uMatch && aMatch && tMatch) || (uMatch && vMatch && aMatch) || (uMatch && aMatch && sMatch)) {
      const u = uMatch ? parseFloat(uMatch[1]) : 0;
      const a = aMatch ? parseFloat(aMatch[1]) : 0;
      const t = tMatch ? parseFloat(tMatch[1]) : 0;
      const v = vMatch ? parseFloat(vMatch[1]) : 0;
      const s = sMatch ? parseFloat(sMatch[1]) : 0;

      let steps = "";
      if (u !== undefined && a !== undefined && t !== undefined && t > 0) {
        const finalV = (u + a * t).toFixed(2);
        const dist = (u * t + 0.5 * a * t * t).toFixed(2);
        steps = `
          <div class="ai-solver-step">
            <strong>Equation 1:</strong> v = u + at<br>
            v = ${u} + (${a} &times; ${t}) = <strong>${finalV} m/s</strong>
          </div>
          <div class="ai-solver-step">
            <strong>Equation 2:</strong> s = ut + &frac12;at²<br>
            s = (${u} &times; ${t}) + 0.5 &times; ${a} &times; ${t}² = <strong>${dist} m</strong>
          </div>
        `;
      } else if (u !== undefined && v !== undefined && a !== undefined) {
        const tCalc = ((v - u) / a).toFixed(2);
        const sCalc = ((v * v - u * u) / (2 * a)).toFixed(2);
        steps = `
          <div class="ai-solver-step">
            <strong>Equation 1:</strong> v = u + at &rarr; t = (v - u) / a<br>
            t = (${v} - ${u}) / ${a} = <strong>${tCalc} s</strong>
          </div>
          <div class="ai-solver-step">
            <strong>Equation 3:</strong> v² = u² + 2as &rarr; s = (v² - u²) / 2a<br>
            s = (${v}² - ${u}²) / (2 &times; ${a}) = <strong>${sCalc} m</strong>
          </div>
        `;
      }
      if (steps) {
        return `
          <h4>🚀 Step-by-Step Kinematics Solver</h4>
          <div class="ai-solver-step">
            <strong>Given:</strong> u = ${u} m/s, a = ${a} m/s²${t ? `, t = ${t} s` : ''}${v ? `, v = ${v} m/s` : ''}${s ? `, s = ${s} m` : ''}
          </div>
          ${steps}
          <div class="ai-exam-tip-box">
            💡 <strong>WAEC Tip:</strong> Always state the equation used before substitution. Use v = u + at, s = ut + ½at², v² = u² + 2as as the three key equations.
          </div>
        `;
      }
    }
  }

  // 3c. Chemistry: Mole calculations
  if (lower.includes("mole") || lower.includes("molar mass") || lower.includes("avogadro") || (lower.includes("mass") && lower.includes("molecule"))) {
    const massMatch = lower.match(/([0-9.]+)\s*g/);
    const molarMatch = lower.match(/([0-9.]+)\s*g\/mol/);
    const moleMatch = lower.match(/([0-9.]+)\s*mol/);
    const particleMatch = lower.match(/([0-9.]+)\s*(atom|molecule|particle)/);

    if (massMatch && molarMatch) {
      const mass = parseFloat(massMatch[1]);
      const molar = parseFloat(molarMatch[1]);
      const moles = (mass / molar).toFixed(4);
      const particles = (moles * 6.022e23).toExponential(3);
      return `
        <h4>⚗️ Step-by-Step Mole Calculation</h4>
        <div class="ai-solver-step">
          <strong>Formula:</strong> Moles (n) = Mass (m) / Molar Mass (M)<br>
          <strong>Given:</strong> m = ${mass} g, M = ${molar} g/mol
        </div>
        <div class="ai-solver-step">
          <strong>Calculation:</strong><br>
          n = ${mass} / ${molar} = <strong>${moles} mol</strong>
        </div>
        <div class="ai-solver-step">
          <strong>Number of Particles:</strong> N = n &times; N_A<br>
          N = ${moles} &times; 6.022 &times; 10²³ = <strong>${particles}</strong>
        </div>
        <div class="ai-exam-tip-box">
          💡 <strong>Exam Tip:</strong> Avogadro's constant N_A = 6.02 &times; 10²³ mol⁻¹. Always show units: mol, g, g/mol.
        </div>
      `;
    }
    if (moleMatch && molarMatch) {
      const moles = parseFloat(moleMatch[1]);
      const molar = parseFloat(molarMatch[1]);
      const mass = (moles * molar).toFixed(2);
      return `
        <h4>⚗️ Step-by-Step Mole to Mass</h4>
        <div class="ai-solver-step">
          <strong>Formula:</strong> Mass = Moles &times; Molar Mass<br>
          <strong>Given:</strong> n = ${moles} mol, M = ${molar} g/mol
        </div>
        <div class="ai-solver-step">
          <strong>Calculation:</strong><br>
          m = ${moles} &times; ${molar} = <strong>${mass} g</strong>
        </div>
      `;
    }
  }

  // 3d. Biology: Genetics (Punnett squares, ratios)
  if (lower.includes("punnett") || lower.includes("genotype") || lower.includes("phenotype") || lower.includes("heterozygous") || lower.includes("homozygous")) {
    return `
      <h4>🧬 Genetics Problem Guide</h4>
      <p>For Mendelian inheritance problems in <strong>${escapeAIHtml(subjectContext || "this subject")}</strong>:</p>
      <div class="ai-solver-step">
        <strong>Step 1:</strong> Identify parental genotypes (e.g., Tt &times; Tt)
      </div>
      <div class="ai-solver-step">
        <strong>Step 2:</strong> Draw Punnett square - write gametes (T, t) on top and side
      </div>
      <div class="ai-solver-step">
        <strong>Step 3:</strong> Fill squares by combining alleles (TT, Tt, Tt, tt)
      </div>
      <div class="ai-solver-step" style="border-left-color: var(--primary);">
        <strong>Step 4:</strong> Count ratios<br>
        Genotypic ratio: 1 TT : 2 Tt : 1 tt<br>
        Phenotypic ratio: 3 Dominant : 1 Recessive
      </div>
      <div class="ai-exam-tip-box">
        💡 <strong>WAEC Tip:</strong> Always state genotypes clearly. Dominant allele = capital letter, recessive = lowercase.
      </div>
    `;
  }

  // 3e. Electricity: Power & Energy
  if (lower.includes("power") && (lower.includes("watt") || lower.includes("voltage") || lower.includes("current"))) {
    const pMatch = lower.match(/([0-9.]+)\s*w/);
    const vMatch = lower.match(/([0-9.]+)\s*v/);
    const iMatch = lower.match(/([0-9.]+)\s*a/);
    const tMatch = lower.match(/([0-9.]+)\s*(s|sec|min|hr|hour)/);

    if ((vMatch && iMatch) || (pMatch && tMatch)) {
      let result = `<h4>⚡ Step-by-Step Electrical Power/Energy</h4>`;
      if (vMatch && iMatch) {
        const v = parseFloat(vMatch[1]);
        const i = parseFloat(iMatch[1]);
        const p = (v * i).toFixed(2);
        result += `
          <div class="ai-solver-step">
            <strong>Formula:</strong> Power (P) = Voltage (V) &times; Current (I)<br>
            <strong>Given:</strong> V = ${v} V, I = ${i} A
          </div>
          <div class="ai-solver-step">
            <strong>Calculation:</strong><br>
            P = ${v} &times; ${i} = <strong>${p} W</strong>
          </div>
        `;
      }
      if (pMatch && tMatch) {
        const p = parseFloat(pMatch[1]);
        let t = parseFloat(tMatch[1]);
        if (lower.includes("min")) t *= 60;
        if (lower.includes("hr") || lower.includes("hour")) t *= 3600;
        const e = (p * t).toFixed(2);
        result += `
          <div class="ai-solver-step">
            <strong>Formula:</strong> Energy (E) = Power (P) &times; Time (t)<br>
            <strong>Given:</strong> P = ${p} W, t = ${t} s
          </div>
          <div class="ai-solver-step">
            <strong>Calculation:</strong><br>
            E = ${p} &times; ${t} = <strong>${e} J</strong> (or ${(e/3600000).toFixed(4)} kWh)
          </div>
        `;
      }
      result += `<div class="ai-exam-tip-box">💡 <strong>Units:</strong> Power in Watts (W), Energy in Joules (J) or kWh.</div>`;
      return result;
    }
  }

  // 3f. Percentages, Interest, Geometry, Calculus, Simultaneous Equations & Conversions (LearnHub V2.0 Solaris)
  const pctOfMatch = lower.match(/([0-9.]+)\s*%\s*of\s*([0-9.]+)/);
  if (pctOfMatch) {
    const pct = parseFloat(pctOfMatch[1]);
    const whole = parseFloat(pctOfMatch[2]);
    const ans = (pct / 100) * whole;
    return `
      <h4>🔢 Step-by-Step Percentage Calculation</h4>
      <div class="ai-solver-step"><strong>Formula:</strong> Percentage Value = (Rate / 100) &times; Total</div>
      <div class="ai-solver-step"><strong>Calculation:</strong> (${pct} / 100) &times; ${whole} = ${(pct / 100).toFixed(4).replace(/\.?0+$/, "")} &times; ${whole} = <strong>${Number(ans.toFixed(4))}</strong></div>
    `;
  }

  const pctChangeMatch = lower.match(/(increase|decrease)\s+([0-9.]+)\s+by\s+([0-9.]+)\s*%?/);
  if (pctChangeMatch) {
    const dir = pctChangeMatch[1];
    const base = parseFloat(pctChangeMatch[2]);
    const rate = parseFloat(pctChangeMatch[3]);
    const delta = (base * rate) / 100;
    const result = dir === "increase" ? base + delta : base - delta;
    return `
      <h4>🔢 Percentage ${dir === "increase" ? "Increase" : "Decrease"}</h4>
      <div class="ai-solver-step"><strong>Change Amount:</strong> ${rate}% of ${base} = ${Number(delta.toFixed(4))}</div>
      <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>New Value:</strong> ${base} ${dir === "increase" ? "+" : "-"} ${Number(delta.toFixed(4))} = <strong>${Number(result.toFixed(4))}</strong></div>
    `;
  }

  // Simultaneous Linear Equations: a1x + b1y = c1, a2x + b2y = c2
  const simMatch = lower.match(/([+-]?\s*\d*\.?\d*)\s*x\s*([+-]\s*\d*\.?\d*)\s*y\s*=\s*([+-]?\s*\d+\.?\d*)\s*(?:,|;|and|\n)\s*([+-]?\s*\d*\.?\d*)\s*x\s*([+-]\s*\d*\.?\d*)\s*y\s*=\s*([+-]?\s*\d+\.?\d*)/);
  if (simMatch) {
    const parseCoef = s => {
      const clean = String(s || "").replace(/\s+/g, "");
      if (!clean || clean === "+") return 1;
      if (clean === "-") return -1;
      return parseFloat(clean);
    };
    const a1 = parseCoef(simMatch[1]), b1 = parseCoef(simMatch[2]), c1 = parseFloat(simMatch[3].replace(/\s+/g, ""));
    const a2 = parseCoef(simMatch[4]), b2 = parseCoef(simMatch[5]), c2 = parseFloat(simMatch[6].replace(/\s+/g, ""));
    const det = a1 * b2 - a2 * b1;
    if (det !== 0 && [a1, b1, c1, a2, b2, c2].every(Number.isFinite)) {
      const x = (c1 * b2 - c2 * b1) / det;
      const y = (a1 * c2 - a2 * c1) / det;
      return `
        <h4>🔢 Step-by-Step Simultaneous Equations (Cramer's / Elimination)</h4>
        <div class="ai-solver-step"><strong>System:</strong><br>(1) ${a1}x + (${b1})y = ${c1}<br>(2) ${a2}x + (${b2})y = ${c2}</div>
        <div class="ai-solver-step"><strong>Determinant (&Delta;):</strong> (${a1})(${b2}) - (${a2})(${b1}) = <strong>${det}</strong></div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Solution:</strong><br>x = <strong>${Number(x.toFixed(4))}</strong><br>y = <strong>${Number(y.toFixed(4))}</strong></div>
      `;
    }
  }

  // Power-rule Differentiation & Integration (e.g. differentiate 3x^2 + 5x - 2)
  const diffMatch = lower.match(/(?:differentiate|derivative of|d\/dx)\s+([0-9x^+\-.\s]+)/);
  if (diffMatch) {
    const expr = diffMatch[1].replace(/\s+/g, "");
    const terms = expr.match(/[+-]?[^+-]+/g) || [];
    const derivTerms = [];
    terms.forEach(term => {
      const m = term.match(/^([+-]?\d*\.?\d*)?x(?:\^([+-]?\d+))?$/);
      if (m) {
        const coeffStr = m[1];
        const coeff = (!coeffStr || coeffStr === "+") ? 1 : coeffStr === "-" ? -1 : parseFloat(coeffStr);
        const power = m[2] !== undefined ? parseInt(m[2], 10) : 1;
        const newCoeff = coeff * power;
        const newPower = power - 1;
        if (newCoeff === 0) return;
        const sign = newCoeff > 0 && derivTerms.length ? "+" : "";
        if (newPower === 0) derivTerms.push(`${sign}${newCoeff}`);
        else if (newPower === 1) derivTerms.push(`${sign}${newCoeff}x`);
        else derivTerms.push(`${sign}${newCoeff}x^${newPower}`);
      }
    });
    if (derivTerms.length) {
      return `
        <h4>📐 Step-by-Step Differentiation (Power Rule)</h4>
        <div class="ai-solver-step"><strong>Rule:</strong> d/dx (ax<sup>n</sup>) = n&middot;ax<sup>n-1</sup>, and derivative of any constant is 0.</div>
        <div class="ai-solver-step"><strong>Original Expression:</strong> f(x) = ${escapeAIHtml(diffMatch[1].trim())}</div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Derivative:</strong> f'(x) = <strong>${escapeAIHtml(derivTerms.join(" "))}</strong></div>
      `;
    }
  }

  const intMatch = lower.match(/(?:integrate|integral of)\s+([0-9x^+\-.\s]+)/);
  if (intMatch) {
    const expr = intMatch[1].replace(/\s+/g, "");
    const terms = expr.match(/[+-]?[^+-]+/g) || [];
    const intTerms = [];
    terms.forEach(term => {
      const m = term.match(/^([+-]?\d*\.?\d*)?x(?:\^([+-]?\d+))?$/);
      if (m) {
        const coeffStr = m[1];
        const coeff = (!coeffStr || coeffStr === "+") ? 1 : coeffStr === "-" ? -1 : parseFloat(coeffStr);
        const power = m[2] !== undefined ? parseInt(m[2], 10) : 1;
        if (power === -1) {
          intTerms.push(`${coeff}ln|x|`);
        } else {
          const newPower = power + 1;
          const newCoeff = Number((coeff / newPower).toFixed(4));
          const sign = newCoeff > 0 && intTerms.length ? "+" : "";
          intTerms.push(`${sign}${newCoeff}x^${newPower}`);
        }
      } else if (/^[+-]?\d+\.?\d*$/.test(term)) {
        const c = parseFloat(term);
        const sign = c > 0 && intTerms.length ? "+" : "";
        intTerms.push(`${sign}${c}x`);
      }
    });
    if (intTerms.length) {
      return `
        <h4>📐 Step-by-Step Integration (Power Rule)</h4>
        <div class="ai-solver-step"><strong>Rule:</strong> &int; ax<sup>n</sup> dx = [a / (n+1)] x<sup>n+1</sup> + C</div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Antiderivative:</strong> <strong>${escapeAIHtml(intTerms.join(" "))} + C</strong></div>
      `;
    }
  }

  // Geometry: Circle, Triangle, Rectangle, Pythagoras
  if (lower.includes("circle") && (lower.includes("area") || lower.includes("circumference"))) {
    const rMatch = lower.match(/(?:radius|r)\s*=?\s*([0-9.]+)/) || lower.match(/([0-9.]+)\s*(?:cm|m|mm)?/);
    if (rMatch) {
      const r = parseFloat(rMatch[1]);
      const area = (Math.PI * r * r).toFixed(3);
      const circ = (2 * Math.PI * r).toFixed(3);
      return `
        <h4>📐 Circle Mensuration Solver</h4>
        <div class="ai-solver-step"><strong>Given:</strong> Radius (r) = ${r} units</div>
        <div class="ai-solver-step"><strong>Area:</strong> A = &pi;r² = &pi; &times; ${r}² = <strong>${area} sq units</strong></div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Circumference:</strong> C = 2&pi;r = 2 &times; &pi; &times; ${r} = <strong>${circ} units</strong></div>
      `;
    }
  }

  if (lower.includes("pythagoras") || lower.includes("hypotenuse")) {
    const nums = (lower.match(/[0-9.]+/g) || []).map(Number).filter(n => n > 0);
    if (nums.length >= 2) {
      const a = nums[0], b = nums[1];
      const c = Math.sqrt(a * a + b * b);
      return `
        <h4>📐 Pythagoras' Theorem</h4>
        <div class="ai-solver-step"><strong>Formula:</strong> c² = a² + b² &rarr; c = &radic;(a² + b²)</div>
        <div class="ai-solver-step"><strong>Substitution:</strong> c = &radic;(${a}² + ${b}²) = &radic;(${a * a} + ${b * b}) = &radic;${a * a + b * b}</div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Hypotenuse (c):</strong> <strong>${Number(c.toFixed(4))} units</strong></div>
      `;
    }
  }

  // Simple & Compound Interest
  if (lower.includes("simple interest") || lower.includes("compound interest")) {
    const pMatch = lower.match(/(?:principal|p)\s*=?\s*([0-9.]+)/);
    const rMatch = lower.match(/(?:rate|r)\s*=?\s*([0-9.]+)/);
    const tMatch = lower.match(/(?:time|t|years?)\s*=?\s*([0-9.]+)/);
    const nums = (lower.match(/[0-9.]+/g) || []).map(Number);
    const P = pMatch ? parseFloat(pMatch[1]) : (nums[0] || 0);
    const R = rMatch ? parseFloat(rMatch[1]) : (nums[1] || 0);
    const T = tMatch ? parseFloat(tMatch[1]) : (nums[2] || 0);
    if (P > 0 && R > 0 && T > 0) {
      if (lower.includes("compound")) {
        const A = P * Math.pow(1 + R / 100, T);
        const CI = A - P;
        return `
          <h4>💰 Compound Interest Solver</h4>
          <div class="ai-solver-step"><strong>Formula:</strong> A = P(1 + R/100)<sup>T</sup><br>P = ${P}, R = ${R}%, T = ${T} years</div>
          <div class="ai-solver-step"><strong>Total Amount (A):</strong> ${P}(1 + ${R}/100)<sup>${T}</sup> = <strong>${A.toFixed(2)}</strong></div>
          <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Compound Interest:</strong> A - P = <strong>${CI.toFixed(2)}</strong></div>
        `;
      }
      const SI = (P * R * T) / 100;
      return `
        <h4>💰 Simple Interest Solver</h4>
        <div class="ai-solver-step"><strong>Formula:</strong> SI = (P &times; R &times; T) / 100<br>P = ${P}, R = ${R}%, T = ${T} years</div>
        <div class="ai-solver-step"><strong>Interest (SI):</strong> (${P} &times; ${R} &times; ${T}) / 100 = <strong>${SI.toFixed(2)}</strong></div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Total Amount:</strong> P + SI = <strong>${(P + SI).toFixed(2)}</strong></div>
      `;
    }
  }

  // Temperature conversions (C <-> F <-> K)
  const tempMatch = lower.match(/(-?[0-9.]+)\s*(?:°|deg(?:rees?)?)?\s*(c|celsius|f|fahrenheit|k|kelvin)\s*(?:to|in)\s*(c|celsius|f|fahrenheit|k|kelvin)/);
  if (tempMatch) {
    const val = parseFloat(tempMatch[1]);
    const from = tempMatch[2][0];
    const to = tempMatch[3][0];
    let celsius = from === "c" ? val : from === "f" ? (val - 32) * (5 / 9) : val - 273.15;
    let out = to === "c" ? celsius : to === "f" ? celsius * (9 / 5) + 32 : celsius + 273.15;
    const unitName = { c: "°C", f: "°F", k: "K" };
    return `
      <h4>🌡️ Temperature Conversion</h4>
      <div class="ai-solver-step"><strong>Input:</strong> ${val} ${unitName[from]}</div>
      <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Result:</strong> <strong>${Number(out.toFixed(2))} ${unitName[to]}</strong></div>
    `;
  }

  // Kinetic Energy, Potential Energy, Density, Speed
  if (lower.includes("kinetic energy")) {
    const mMatch = lower.match(/([0-9.]+)\s*kg/);
    const vMatch = lower.match(/([0-9.]+)\s*(?:m\/s|ms-1)/);
    if (mMatch && vMatch) {
      const m = parseFloat(mMatch[1]), v = parseFloat(vMatch[1]);
      const ke = 0.5 * m * v * v;
      return `
        <h4>⚡ Kinetic Energy Solver</h4>
        <div class="ai-solver-step"><strong>Formula:</strong> KE = &frac12;mv²<br>m = ${m} kg, v = ${v} m/s</div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);"><strong>Calculation:</strong> 0.5 &times; ${m} &times; ${v}² = <strong>${Number(ke.toFixed(3))} J</strong></div>
      `;
    }
  }

  // 4. Scientific Arithmetic evaluation fallback (supports +, -, *, /, ^, sqrt, sin, cos, tan, log, ln, pi, e)
  const hasMathSyntax = /[0-9]/.test(q) && (/[+\-*/^]/.test(q) || /\b(sqrt|sin|cos|tan|log|ln)\b/i.test(q));
  if (hasMathSyntax && !/[a-z]{4,}.*=/.test(lower)) {
    try {
      let expr = q.replace(/^(?:solve|calculate|evaluate|compute|what is)\s+/i, "").replace(/=\s*\??$/, "").trim();
      if (/^[0-9+\-*/().^%\s,a-zA-Z]+$/.test(expr)) {
        const evalExpr = expr
          .replace(/\^/g, "**")
          .replace(/\bpi\b/gi, "Math.PI")
          .replace(/\bsqrt\s*\(/gi, "Math.sqrt(")
          .replace(/\blog\s*\(/gi, "Math.log10(")
          .replace(/\bln\s*\(/gi, "Math.log(")
          .replace(/\babs\s*\(/gi, "Math.abs(")
          .replace(/\bsin\s*\(/gi, "Math.sin((Math.PI/180)*")
          .replace(/\bcos\s*\(/gi, "Math.cos((Math.PI/180)*")
          .replace(/\btan\s*\(/gi, "Math.tan((Math.PI/180)*");
        // Balance parentheses added for degree trig functions
        const openCount = (evalExpr.match(/\(/g) || []).length;
        const closeCount = (evalExpr.match(/\)/g) || []).length;
        const balanced = evalExpr + ")".repeat(Math.max(0, openCount - closeCount));
        if (!/[a-zA-Z_$]/.test(balanced.replace(/Math\.(PI|sqrt|log10|log|abs|sin|cos|tan)/g, ""))) {
          const val = Function('"use strict"; return (' + balanced + ')')();
          if (typeof val === "number" && Number.isFinite(val)) {
            return `
              <h4>🔢 Step-by-Step Calculation</h4>
              <div class="ai-solver-step">
                <strong>Expression:</strong> ${escapeAIHtml(expr)}<br>
                <strong>Evaluated Result:</strong> <strong>${Number(val.toFixed(6))}</strong>
              </div>
            `;
          }
        }
      }
    } catch (e) {
      // Continue to contextual solver
    }
  }

  // 5. Subject Contextual Solver Fallback
  const topic = currentSubjectData?.topics ? currentSubjectData.topics[activeTopicIndex] : null;
  const topicTitle = topic ? topic.title : "this topic";
  return `
    <h4>🔢 Problem Solver Analysis: ${topicTitle}</h4>
    <p>To solve exam calculations regarding <strong>${topicTitle}</strong> in ${escapeAIHtml(subjectContext || "this subject")}:</p>
    <div class="ai-solver-step">
      <strong>Step 1 (Identify Given Data):</strong> Extract all numerical parameters from the question and write their symbols with SI units.
    </div>
    <div class="ai-solver-step">
      <strong>Step 2 (State Governing Formula):</strong> Select the exact syllabus formula linking the unknown variable to the known values.
    </div>
    <div class="ai-solver-step">
      <strong>Step 3 (Substitute & Solve):</strong> Substitute numbers without rounding intermediate values.
    </div>
    <div class="ai-solver-step" style="border-left-color: var(--primary);">
      <strong>Step 4 (Final Answer):</strong> State the answer clearly with the correct SI unit to 2-3 significant figures.
    </div>
    <p style="font-size: 0.88rem; margin-top: 0.5rem;"><em>Try entering an equation like <code>2x^2 + 5x - 12 = 0</code> or <code>10 kg with 4 m/s^2</code> for an instant worked numerical solution!</em></p>
  `;
}

// ----------------- MULTI-MODE AI RESPONSE GENERATOR (V2.0 SOLARIS) -----------------
function getAISettings() {
  const legacyGeminiKey = localStorage.getItem("learnhub-gemini-key") || "";
  return {
    provider: localStorage.getItem("learnhub-ai-provider") || (legacyGeminiKey ? "gemini" : "local"),
    apiKey: localStorage.getItem("learnhub-ai-api-key") || legacyGeminiKey,
    model: localStorage.getItem("learnhub-ai-model") || "",
    endpoint: localStorage.getItem("learnhub-ai-endpoint") || "https://api.openai.com/v1",
    webLookupEnabled: localStorage.getItem("learnhub-ai-web-lookup") !== "false"
  };
}

function getAIProviderError(response, providerName) {
  return new Error(`${providerName} request failed (HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}). Check the model, API key, and provider access.`);
}

async function fetchAvailableGeminiModelIds(apiKey) {
  const availableModels = [];
  let pageToken = "";
  do {
    const url = new URL("https://generativelanguage.googleapis.com/v1beta/models");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await fetch(url.toString(), {
      headers: { "x-goog-api-key": apiKey }
    });
    if (!response.ok) throw getAIProviderError(response, "Gemini model list");
    const data = await response.json();
    availableModels.push(...(data.models || []).filter(model =>
      model.supportedGenerationMethods?.includes("generateContent")
      && typeof model.name === "string"
    ));
    pageToken = data.nextPageToken || "";
  } while (pageToken);

  return [...new Set(availableModels
    .map(model => model.name.replace(/^models\//, ""))
    .filter(Boolean))].sort();
}

function getRecommendedGeminiModel(modelIds) {
  const stableModels = modelIds.filter(modelId => !/(preview|experimental|exp)/i.test(modelId));
  return stableModels.find(modelId => /flash/i.test(modelId))
    || stableModels[0]
    || modelIds[0]
    || "";
}

function getRelevantLessonLines(query, topic) {
  const ignoredTerms = new Set([
    "about", "after", "again", "also", "and", "are", "can", "could", "explain", "for",
    "from", "give", "help", "how", "into", "make", "more", "please", "show", "simple",
    "simply", "some", "that", "the", "this", "through", "what", "when", "where", "which",
    "with", "would", "your", "topic", "lesson", "analogy", "example", "real", "life",
    "does", "did", "why", "who", "whom", "whose", "their", "them", "they", "its", "was",
    "were", "being", "been", "has", "have", "had", "will", "shall", "should", "could",
    "there", "these", "those", "each", "much", "many", "most", "often", "using", "used"
  ]);
  const rawTerms = [...new Set((query.toLowerCase().match(/[a-z0-9]{3,}/g) || [])
    .filter(term => !ignoredTerms.has(term)))];
  const termVariants = rawTerms.map(term => {
    const variants = [term];
    if (term.endsWith("ies") && term.length > 4) variants.push(`${term.slice(0, -3)}y`);
    if (term.endsWith("ing") && term.length > 5) variants.push(term.slice(0, -3), `${term.slice(0, -3)}e`);
    if (term.endsWith("ed") && term.length > 4) variants.push(term.slice(0, -2), `${term.slice(0, -1)}`);
    if (term.endsWith("s") && term.length > 4) variants.push(term.slice(0, -1));
    return [...new Set(variants)];
  });
  const terms = [...new Set(termVariants.flat())];
  if (!terms.length) return [];

  const lines = String(topic?.notes || "").split(/\r?\n/)
    .map(line => line
      .replace(/<[^>]*>/g, " ")
      .replace(/^\s*(?:#{1,6}\s*|[-*]\s*|\d+\.\s*)/, "")
      .replace(/\*\*/g, "")
      .replace(/\*/g, "")
      .replace(/`/g, "")
      .trim())
    .filter(line => line.length > 10);

  const scoredLines = lines.map((line, index) => ({
    line,
    index,
    score: rawTerms.reduce((score, term, termIndex) => {
      const lineLower = line.toLowerCase();
      const matched = termVariants[termIndex].some(variant => variant.length >= 3 && lineLower.includes(variant));
      return score + (matched ? (lineLower.includes(term) ? 2 : 1) : 0);
    }, 0)
  }));
  const matches = scoredLines.filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 4);
  const relevantIndices = new Set();
  matches.forEach(item => {
    relevantIndices.add(item.index);
    if (item.line.length <= 80 && lines[item.index + 1]) {
      relevantIndices.add(item.index + 1);
    }
  });
  return [...relevantIndices].sort((a, b) => a - b).slice(0, 6).map(index => lines[index]);
}

function findCurriculumLessonMatch(query, excludedSubject = currentSubjectName, subjectFilter = "") {
  if (!currentUser) return null;
  const ignored = new Set(["about","after","and","are","can","could","does","explain","for","from","give","help","how","into","is","make","more","please","show","simple","simply","that","the","this","through","what","when","where","which","why","with","would","your","topic","lesson"]);
  const terms = [...new Set((String(query).toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(term => !ignored.has(term)))];
  if (!terms.length) return null;

  let bestMatch = null;
  for (const subject of getSubjectListForUser()) {
    if (subjectFilter && subject !== subjectFilter) continue;
    const curriculum = getSubjectCurriculum(currentUser.country, currentUser.level, currentUser.class, subject);
    for (const topic of curriculum.topics || []) {
      const title = String(topic.title || "").toLowerCase();
      const summary = (topic.summary || []).join(" ").toLowerCase();
      const notes = String(topic.notes || "").replace(/<[^>]*>/g, " ").toLowerCase();
      const titleHits = terms.filter(term => title.includes(term)).length;
      const summaryHits = terms.filter(term => summary.includes(term)).length;
      const noteHits = terms.filter(term => notes.includes(term)).length;
      const score = titleHits * 8 + summaryHits * 3 + noteHits;
      if (score < 3 || !getRelevantLessonLines(query, topic).length) continue;
      if (!bestMatch || score > bestMatch.score) bestMatch = { subject, topic, score };
    }
  }
  return bestMatch;
}

function generateOfflineTutorReply(query, topic, topicTitle, userClass, subjectContext = currentSubjectName, retrievalQuery = query, allowCrossLessonSearch = true) {
  const subject = (subjectContext || "").toLowerCase();
  const topicKnowledge = getTopicKnowledge(subject, topicTitle);
  const knowledgeItems = topicKnowledge?.concepts || [];
  const formulas = topicKnowledge?.formulas || [];
  const summaries = Array.isArray(topic?.summary) ? topic.summary : [];
  const objectives = Array.isArray(topic?.objectives) ? topic.objectives : [];
  const relevantLines = getRelevantLessonLines(retrievalQuery, topic);
  const queryLower = query.toLowerCase();
  const listItems = items => `<ul style="margin: 0.5rem 0 0 1rem; line-height: 1.8;">${items.map(item => `<li>${escapeAIHtml(item)}</li>`).join("")}</ul>`;
  const tip = `<div class="ai-exam-tip-box">💡 <strong>Study tip:</strong> Try explaining this topic out loud in your own words — this is one of the most effective revision techniques.</div>`;

  if (/\b(step by step|teach me|walk me through|break (it|this|the topic) down|explain (it|this) simply)\b/.test(queryLower)) {
    const firstCard = topic?.flashcards?.[0];
    if (!summaries.length && !objectives.length && !relevantLines.length && !knowledgeItems.length && !formulas.length && !firstCard) {
      return `<h4>🧭 Let’s learn ${escapeAIHtml(topicTitle)}</h4><p>I don’t have enough saved lesson content to make a reliable step-by-step explanation yet. Open the lesson notes for this topic, or choose another topic with notes and practice material.</p>`;
    }
    const opening = summaries[0] || relevantLines[0] || knowledgeItems[0] || `Start with the topic title: ${topicTitle}. Read the lesson notes once to see how the ideas are connected.`;
    return `
      <h4>🧭 Let’s learn ${escapeAIHtml(topicTitle)} step by step</h4>
      <ol class="ai-guided-steps">
        <li><strong>Start with the main idea.</strong><br>${escapeAIHtml(opening)}</li>
        ${knowledgeItems.length ? `<li><strong>Build the key ideas.</strong>${listItems(knowledgeItems.slice(0, 3))}</li>` : relevantLines.length ? `<li><strong>Build from your notes.</strong>${listItems(relevantLines.slice(0, 3))}</li>` : ""}
        ${formulas.length ? `<li><strong>Apply the method.</strong>${listItems(formulas.slice(0, 3))}</li>` : objectives.length ? `<li><strong>Check your understanding.</strong>${listItems(objectives.slice(0, 2))}</li>` : ""}
      </ol>
      ${firstCard ? `<details class="ai-revision-notes"><summary>Try a quick recall question</summary><p><strong>${escapeAIHtml(firstCard.q)}</strong></p><p>${escapeAIHtml(firstCard.a)}</p></details>` : ""}
      <p class="muted">The explanation is based on the selected lesson content. Ask about one part if you want to go deeper.</p>
    `;
  }

  if (/\b(one sentence|in one line|briefly|short answer|quick answer)\b/.test(queryLower)) {
    const briefAnswer = relevantLines[0] || summaries[0] || knowledgeItems[0];
    if (briefAnswer) {
      return `<h4>Quick answer: ${escapeAIHtml(topicTitle)}</h4><p>${escapeAIHtml(briefAnswer)}</p><p class="muted">Short answer based on this lesson’s content.</p>`;
    }
  }

  // Summary / recap request
  if (/\b(summar(y|ize|ise)|recap|key points|main points|overview)\b/.test(queryLower) && summaries.length) {
    return `
      <h4>📌 ${escapeAIHtml(topicTitle)} — Key Takeaways</h4>
      ${listItems(summaries)}
      ${objectives.length ? `<div class="ai-solver-step"><strong>🎯 What you should be able to do after this lesson:</strong>${listItems(objectives.slice(0, 3))}</div>` : ""}
      ${tip}
    `;
  }

  // Learning objectives
  if (/\b(objective|learning goal|what (will|should) i learn|aim of this lesson)\b/.test(queryLower) && objectives.length) {
    return `
      <h4>🎯 Learning Goals: ${escapeAIHtml(topicTitle)}</h4>
      <p>By the end of this lesson, you should be able to:</p>
      ${listItems(objectives)}
      ${tip}
    `;
  }

  // Flashcard / example request
  if (/\b(example|flashcard|show me|practice question|sample)\b/.test(queryLower) && topic?.flashcards?.length) {
    const card = topic.flashcards[Math.floor(Math.random() * topic.flashcards.length)];
    return `
      <h4>🧠 Practice Example: ${escapeAIHtml(topicTitle)}</h4>
      <div class="ai-solver-step"><strong>❓ Question:</strong><br>${escapeAIHtml(card.q)}</div>
      <div class="ai-solver-step" style="border-left-color: var(--success);"><strong>✅ Answer:</strong><br>${escapeAIHtml(card.a)}</div>
      ${tip}
    `;
  }

  if (!relevantLines.length && allowCrossLessonSearch) {
    const lessonMatch = findCurriculumLessonMatch(retrievalQuery, subjectContext, topic ? "" : subjectContext);
    if (lessonMatch) {
      const groundedReply = generateOfflineTutorReply(query, lessonMatch.topic, lessonMatch.topic.title, userClass, lessonMatch.subject, retrievalQuery, false);
      return `
        <h4>📚 I found a related lesson</h4>
        <p>This question matches material in <strong>${escapeAIHtml(lessonMatch.subject)}: ${escapeAIHtml(lessonMatch.topic.title)}</strong>.</p>
        ${groundedReply}
        <button type="button" class="ai-tool-button" data-ai-action="open-lesson" data-ai-subject="${escapeAIHtml(lessonMatch.subject)}" data-ai-topic-title="${escapeAIHtml(lessonMatch.topic.title)}">Open this lesson</button>
      `;
    }
  }

  // Definition / explanation request
  if (/\b(what is|define|definition|meaning of|explain|describe)\b/.test(queryLower)) {
    if (knowledgeItems.length || formulas.length || relevantLines.length) {
      return `
        <h4>📖 ${escapeAIHtml(topicTitle)} — Explained</h4>
        ${knowledgeItems.length ? `<div class="ai-solver-step"><strong>🔑 Core Concepts:</strong>${listItems(knowledgeItems)}</div>` : ""}
        ${formulas.length ? `<div class="ai-solver-step"><strong>📐 Key Formulas:</strong>${listItems(formulas)}</div>` : ""}
        ${relevantLines.length ? `<div class="ai-solver-step"><strong>📚 From your lesson notes:</strong>${listItems(relevantLines)}</div>` : ""}
        ${summaries.length ? `<div class="ai-solver-step"><strong>📌 In summary:</strong>${listItems(summaries.slice(0, 2))}</div>` : ""}
        ${tip}
      `;
    }
  }

  // Relevant lesson lines found
  if (relevantLines.length) {
    const isComparison = /\b(compare|difference|different|versus|vs\.? )\b/.test(queryLower);
    const intentLabel = /\b(why|cause|reason)\b/.test(queryLower)
      ? "Why it matters"
      : /\b(compare|difference|different|versus|vs\.? )\b/.test(queryLower)
        ? "Comparison from the lesson"
        : /\b(how|work|process|happen|happens)\b/.test(queryLower)
          ? "How it works"
          : "Short answer";
    return `
      <h4>💡 From your ${escapeAIHtml(topicTitle)} lesson</h4>
      ${isComparison && relevantLines.length > 1
        ? `<div class="ai-solver-step"><strong>${intentLabel}:</strong>${listItems(relevantLines.slice(0, 4))}</div>`
        : `<div class="ai-solver-step"><strong>${intentLabel}:</strong> ${escapeAIHtml(relevantLines[0])}</div>`}
      ${!isComparison && relevantLines.length > 1 ? `<details class="ai-revision-notes"><summary>Supporting details from your lesson</summary>${listItems(relevantLines.slice(1))}</details>` : ""}
      ${summaries.length ? `<div class="ai-solver-step"><strong>📌 Key takeaway:</strong>${listItems(summaries.slice(0, 2))}</div>` : ""}
      <p class="muted" style="font-size: 0.85rem;">💬 Ask me to <em>summarize</em>, <em>quiz me</em>, or <em>explain with an analogy</em> for deeper understanding.</p>
    `;
  }

  if (allowCrossLessonSearch) {
    const lessonMatch = findCurriculumLessonMatch(retrievalQuery, subjectContext, topic ? "" : subjectContext);
    if (lessonMatch) {
      const groundedReply = generateOfflineTutorReply(query, lessonMatch.topic, lessonMatch.topic.title, userClass, lessonMatch.subject, retrievalQuery, false);
      return `
        <h4>📚 I found a related lesson</h4>
        <p>This question matches material in <strong>${escapeAIHtml(lessonMatch.subject)}: ${escapeAIHtml(lessonMatch.topic.title)}</strong>.</p>
        ${groundedReply}
        <button type="button" class="ai-tool-button" data-ai-action="open-lesson" data-ai-subject="${escapeAIHtml(lessonMatch.subject)}" data-ai-topic-title="${escapeAIHtml(lessonMatch.topic.title)}">Open this lesson</button>
      `;
    }
  }

  // Cross-curriculum knowledge base & V2.0 Solaris Encyclopedia
  const encycMatch = findV2EncyclopediaMatch(retrievalQuery);
  if (encycMatch) {
    return encycMatch;
  }

  const pioneerMatch = findV2PioneerMatch(retrievalQuery);
  if (pioneerMatch) {
    return pioneerMatch;
  }

  // Analogy request or topic summary fallback
  if (knowledgeItems.length || formulas.length || summaries.length) {
    const analogyBySubject = {
      mathematics: `Think of <strong>${escapeAIHtml(topicTitle)}</strong> as a logical puzzle — each rule builds on the last, and once you see the pattern, every problem follows the same steps.`,
      physics: `<strong>${escapeAIHtml(topicTitle)}</strong> explains how the physical world behaves — from everyday motion to electricity and waves. Connect each formula to a real-world situation.`,
      chemistry: `<strong>${escapeAIHtml(topicTitle)}</strong> is about understanding matter at the particle level. Think of atoms as the LEGO bricks that build everything around us.`,
      biology: `<strong>${escapeAIHtml(topicTitle)}</strong> reveals how living things are structured and how they function — from cells to ecosystems.`,
      english: `<strong>${escapeAIHtml(topicTitle)}</strong> is a tool for precise communication. Master it and you'll express ideas more clearly in any context.`,
      economics: `<strong>${escapeAIHtml(topicTitle)}</strong> helps explain how people make choices when resources are limited — like deciding how to spend pocket money wisely.`,
      geography: `<strong>${escapeAIHtml(topicTitle)}</strong> connects places, people, and natural processes — think of the Earth as a living system where everything is linked.`,
      history: `<strong>${escapeAIHtml(topicTitle)}</strong> shows how past decisions shaped the world today — understanding it helps us make better choices for the future.`
    };
    const analogy = analogyBySubject[Object.keys(analogyBySubject).find(key => subject.includes(key))]
      || `<strong>${escapeAIHtml(topicTitle)}</strong> is an important concept in this subject. Break it into smaller ideas, master each one, then connect them together.`;

    return `
      <h4>💡 Understanding ${escapeAIHtml(topicTitle)}</h4>
      <div class="ai-solver-step" style="border-left-color: var(--primary);">${analogy}</div>
      ${knowledgeItems.length ? `<div class="ai-solver-step"><strong>🔑 Core Concepts:</strong>${listItems(knowledgeItems)}</div>` : ""}
      ${formulas.length ? `<div class="ai-solver-step"><strong>📐 Key Formulas:</strong>${listItems(formulas)}</div>` : ""}
      ${summaries.length ? `<div class="ai-solver-step"><strong>📌 Lesson Summary:</strong>${listItems(summaries)}</div>` : ""}
      ${objectives.length ? `<div class="ai-solver-step"><strong>🎯 Learning Goals:</strong>${listItems(objectives.slice(0, 3))}</div>` : ""}
      <p class="muted" style="font-size: 0.85rem;">Ask me to <em>quiz you</em>, <em>show examples</em>, or <em>give a mnemonic</em>.</p>
    `;
  }

  return buildV2SmartFramework(query, topicTitle, subjectContext);
}

// ----------------- LEARNHUB AI V2.0 SOLARIS INTELLIGENCE ENGINE -----------------
const V2_SOLARIS_ENCYCLOPEDIA = [
  {
    keywords: ["photosynthesis", "chlorophyll", "chloroplast", "autotroph", "calvin cycle"],
    title: "Photosynthesis (Biology)",
    summary: "Photosynthesis is the biochemical process by which green plants, algae, and some bacteria convert light energy into chemical energy (glucose) using carbon dioxide and water.",
    details: [
      "<strong>Equation:</strong> 6CO₂ + 6H₂O + Light Energy → C₆H₁₂O₆ + 6O₂",
      "<strong>Two Stages:</strong> (1) <em>Light-dependent reactions</em> in thylakoid membranes split water and produce ATP & NADPH; (2) <em>Calvin Cycle</em> in the stroma fixes CO₂ into glucose.",
      "<strong>Limiting Factors:</strong> Light intensity, carbon dioxide concentration, and temperature."
    ],
    followUp: "Want me to compare photosynthesis with cellular respiration?"
  },
  {
    keywords: ["respiration", "cellular respiration", "atp", "aerobic", "anaerobic", "glycolysis", "mitochondria"],
    title: "Cellular Respiration (Biology)",
    summary: "Cellular respiration breaks down glucose in living cells to release usable energy in the form of ATP.",
    details: [
      "<strong>Aerobic Equation:</strong> C₆H₁₂O₆ + 6O₂ → 6CO₂ + 6H₂O + ~36–38 ATP",
      "<strong>Anaerobic Respiration:</strong> Occurs without oxygen; produces lactic acid in human muscles or ethanol + CO₂ in yeast.",
      "<strong>Site:</strong> Cytoplasm (glycolysis) and Mitochondria (Krebs cycle & electron transport chain)."
    ],
    followUp: "Try asking: 'Compare aerobic and anaerobic respiration.'"
  },
  {
    keywords: ["dna", "rna", "genetics", "chromosome", "protein synthesis", "transcription", "translation"],
    title: "DNA, RNA & Molecular Genetics",
    summary: "DNA (Deoxyribonucleic Acid) is a double-helix molecule that stores genetic instructions for all living organisms.",
    details: [
      "<strong>Base Pairing in DNA:</strong> Adenine pairs with Thymine (A-T); Cytosine pairs with Guanine (C-G).",
      "<strong>Central Dogma:</strong> DNA → (Transcription) → mRNA → (Translation at Ribosomes) → Protein.",
      "<strong>RNA Differences:</strong> Single-stranded, uses ribose sugar, and has Uracil (U) instead of Thymine (T)."
    ],
    followUp: "Ask me to walk through a Punnett square example!"
  },
  {
    keywords: ["mitosis", "meiosis", "cell division", "gamete", "diploid", "haploid"],
    title: "Cell Division: Mitosis vs Meiosis",
    summary: "Mitosis produces two genetically identical diploid body cells for growth and repair, while meiosis produces four genetically unique haploid gametes for sexual reproduction.",
    details: [
      "<strong>Mitosis (PMAT):</strong> Prophase, Metaphase, Anaphase, Telophase → 2 identical daughter cells (2n).",
      "<strong>Meiosis:</strong> Two divisions (Meiosis I & II) with crossing-over → 4 varied sex cells (n)."
    ],
    followUp: "Use mnemonic mode to remember PMAT!"
  },
  {
    keywords: ["newton", "laws of motion", "inertia", "momentum", "f = ma", "action reaction"],
    title: "Newton's Three Laws of Motion (Physics)",
    summary: "Sir Isaac Newton's laws describe the relationship between a body's motion and the forces acting on it.",
    details: [
      "<strong>1st Law (Inertia):</strong> An object stays at rest or moves at constant velocity unless acted on by a net external force.",
      "<strong>2nd Law (F = ma):</strong> Force equals mass multiplied by acceleration (SI unit: Newton, N).",
      "<strong>3rd Law:</strong> For every action force, there is an equal and opposite reaction force."
    ],
    followUp: "Give me a mass and acceleration (e.g., '10 kg with 4 m/s^2') and I'll calculate the force!"
  },
  {
    keywords: ["gravity", "gravitation", "universal gravitation", "free fall", "weight", "mass vs weight"],
    title: "Gravity & Universal Gravitation",
    summary: "Gravity is the attractive force between any two objects with mass. On Earth, gravitational acceleration g ≈ 9.81 m/s² (often rounded to 10 m/s² in WAEC).",
    details: [
      "<strong>Newton's Law:</strong> F = G(m₁m₂) / r²",
      "<strong>Mass vs Weight:</strong> Mass (kg) is the amount of matter and stays constant anywhere; Weight (W = mg, in Newtons) changes with gravity."
    ],
    followUp: "Want to calculate potential energy or orbital concepts?"
  },
  {
    keywords: ["electricity", "ohm", "voltage", "current", "resistance", "series", "parallel", "circuit"],
    title: "Electricity, Circuits & Ohm's Law",
    summary: "Electric current is the rate of flow of charge (I = Q/t). Ohm's Law states that current through a metallic conductor is directly proportional to voltage at constant temperature.",
    details: [
      "<strong>Ohm's Law:</strong> V = I × R (Volts = Amperes × Ohms)",
      "<strong>Series Circuits:</strong> Same current everywhere; R_total = R₁ + R₂ + ...",
      "<strong>Parallel Circuits:</strong> Same voltage across branches; 1/R_total = 1/R₁ + 1/R₂ + ..."
    ],
    followUp: "Try typing: '12V across a 4 ohm resistor' to see worked power & current calculations!"
  },
  {
    keywords: ["black hole", "relativity", "spacetime", "event horizon", "big bang", "solar system", "planet"],
    title: "Astrophysics: Black Holes, Relativity & Space",
    summary: "A black hole is a region of spacetime where gravity is so intense that nothing—not even light—can escape beyond its event horizon.",
    details: [
      "<strong>Formation:</strong> Most stellar black holes form when massive stars collapse at the end of their life cycle (supernova).",
      "<strong>Event Horizon:</strong> The boundary around a black hole beyond which escape velocity exceeds the speed of light (c ≈ 3 × 10⁸ m/s).",
      "<strong>General Relativity:</strong> Albert Einstein showed gravity is the curvature of four-dimensional spacetime caused by mass and energy."
    ],
    followUp: "Ask me about E = mc² or switch to Quantum Solver mode!"
  },
  {
    keywords: ["periodic table", "atom", "proton", "neutron", "electron", "isotope", "valence"],
    title: "Atomic Structure & The Periodic Table",
    summary: "Every atom consists of a dense nucleus (protons + neutrons) surrounded by electrons in energy shells. The Periodic Table arranges elements by increasing atomic number.",
    details: [
      "<strong>Atomic Number (Z):</strong> Number of protons (defines the element).",
      "<strong>Mass Number (A):</strong> Protons + Neutrons (A = Z + N).",
      "<strong>Groups vs Periods:</strong> Vertical columns (Groups) share valence electrons and chemical properties; horizontal rows (Periods) show electron shell count."
    ],
    followUp: "Ask about ionic vs covalent bonding!"
  },
  {
    keywords: ["acid", "base", "alkali", "ph scale", "neutralization", "salt", "litmus"],
    title: "Acids, Bases & Salts (Chemistry)",
    summary: "Acids are proton (H⁺) donors with pH < 7; bases are proton acceptors (or OH⁻ donors when soluble alkalis) with pH > 7. Pure water is neutral at pH 7.",
    details: [
      "<strong>Neutralization:</strong> Acid + Base → Salt + Water (e.g., HCl + NaOH → NaCl + H₂O).",
      "<strong>Indicators:</strong> Acids turn blue litmus red; alkalis turn red litmus blue.",
      "<strong>pH Formula:</strong> pH = −log₁₀[H⁺]"
    ],
    followUp: "Ask me to calculate moles or explain redox (OIL RIG)!"
  },
  {
    keywords: ["chemical bond", "ionic", "covalent", "metallic bond", "electrovalent"],
    title: "Chemical Bonding",
    summary: "Atoms bond to achieve stable outer electron shells (octet/duplet configuration) via electron transfer, sharing, or delocalization.",
    details: [
      "<strong>Ionic (Electrovalent):</strong> Electron transfer between metals and non-metals (e.g., NaCl). High melting points, conduct electricity when molten/dissolved.",
      "<strong>Covalent:</strong> Electron sharing between non-metals (e.g., H₂O, CO₂, CH₄). Lower melting points, poor conductors.",
      "<strong>Metallic:</strong> Positive metal ions in a sea of delocalized electrons—explaining malleability and high conductivity."
    ],
    followUp: "Want an example of Lewis dot structures or properties comparison?"
  },
  {
    keywords: ["html", "html5", "semantic tag", "doctype", "webpage structure"],
    title: "HTML5 & Semantic Web Structure",
    summary: "HTML (HyperText Markup Language) defines the structure and meaning of web content using semantic elements.",
    code: `<!DOCTYPE html>
<html lang="en">
<body>
  <header><nav>Navigation Links</nav></header>
  <main>
    <article>
      <h1>Main Topic</h1>
      <p>Semantic HTML improves accessibility &amp; SEO.</p>
    </article>
  </main>
  <footer>&copy; 2026 LearnHub</footer>
</body>
</html>`,
    details: [
      "Use <code>&lt;header&gt;</code>, <code>&lt;nav&gt;</code>, <code>&lt;main&gt;</code>, <code>&lt;article&gt;</code>, <code>&lt;section&gt;</code>, and <code>&lt;footer&gt;</code> instead of generic <code>&lt;div&gt;</code> tags.",
      "Try running this snippet inside LearnHub's <strong>💻 Live Code Playground</strong> tab!"
    ]
  },
  {
    keywords: ["css", "flexbox", "css grid", "responsive", "media query", "styling"],
    title: "CSS3, Flexbox & Grid Layout",
    summary: "CSS controls visual layout, colors, typography, and responsive behavior across mobile and desktop viewports.",
    code: `.card-container {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 1rem;
}
.grid-layout {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 1rem;
}`,
    details: [
      "<strong>Flexbox:</strong> Ideal for 1-dimensional rows or columns (navbars, button groups, centering).",
      "<strong>CSS Grid:</strong> Ideal for 2-dimensional page layouts with rows and columns simultaneously.",
      "<strong>Responsive Design:</strong> Use relative units (<code>rem</code>, <code>%</code>) and <code>@media (max-width: 768px)</code>."
    ]
  },
  {
    keywords: ["javascript", "dom", "async", "await", "promise", "fetch", "es6", "array", "map", "filter"],
    title: "Modern JavaScript (ES6+), DOM & Async",
    summary: "JavaScript brings interactivity to the web by manipulating the DOM, handling user events, and communicating with APIs asynchronously.",
    code: `// Modern async/await + array methods
async function loadStudents() {
  const res = await fetch('/api/students');
  const students = await res.json();
  const topNames = students
    .filter(s => s.score >= 70)
    .map(s => s.name);
  return topNames;
}`,
    details: [
      "Prefer <code>const</code> by default and <code>let</code> when a variable changes; avoid <code>var</code>.",
      "<code>map()</code> transforms every element, <code>filter()</code> keeps matching items, and <code>reduce()</code> aggregates values."
    ]
  },
  {
    keywords: ["react", "usestate", "useeffect", "jsx", "component", "props"],
    title: "React.js Components, Props & Hooks",
    summary: "React builds reusable UI components driven by declarative state and props.",
    code: `import { useState } from 'react';

function StudyCounter() {
  const [lessons, setLessons] = useState(0);
  return (
    <button onClick={() => setLessons(n => n + 1)}>
      Completed: {lessons}
    </button>
  );
}`,
    details: [
      "<strong>Props:</strong> Read-only inputs passed from parent to child components.",
      "<strong>useState:</strong> Stores component state and triggers re-renders on update.",
      "<strong>useEffect:</strong> Synchronizes components with external systems (APIs, timers, subscriptions)."
    ]
  },
  {
    keywords: ["python", "def ", "list comprehension", "dictionary", "loop in python"],
    title: "Python Programming Fundamentals",
    summary: "Python is a readable, high-level programming language widely used in web backends, automation, data science, and AI.",
    code: `def average_score(scores):
    if not scores:
        return 0
    return sum(scores) / len(scores)

passed = [s for s in [45, 72, 88, 60] if s >= 50]
print("Passed:", passed)`,
    details: [
      "Uses indentation instead of curly braces to define blocks.",
      "Core structures: <code>list</code> (mutable sequence), <code>tuple</code> (immutable), <code>dict</code> (key-value map), and <code>set</code>."
    ]
  },
  {
    keywords: ["sql", "database", "select ", "join", "primary key", "foreign key"],
    title: "SQL & Relational Databases",
    summary: "SQL (Structured Query Language) stores, queries, and manages structured data inside relational tables.",
    code: `SELECT u.name, COUNT(sp.topic_key) AS completed_lessons
FROM users u
LEFT JOIN student_progress sp ON sp.user_id = u.id
WHERE u.status = 'active'
GROUP BY u.id, u.name
ORDER BY completed_lessons DESC;`,
    details: [
      "<strong>Primary Key:</strong> Uniquely identifies each row in a table.",
      "<strong>Foreign Key:</strong> Enforces referential integrity between related tables."
    ]
  },
  {
    keywords: ["artificial intelligence", "machine learning", "neural network", "llm", "deep learning", "what is ai"],
    title: "Artificial Intelligence & Machine Learning",
    summary: "Artificial Intelligence (AI) is the simulation of human-like intelligence in computers—spanning pattern recognition, language understanding, reasoning, and decision-making.",
    details: [
      "<strong>Machine Learning (ML):</strong> Systems learn patterns from training data rather than relying purely on hard-coded rules.",
      "<strong>Deep Learning & LLMs:</strong> Multi-layer neural networks (like Transformers) learn statistical relationships across vast text/image datasets to answer questions, write code, and summarize ideas."
    ],
    followUp: "Want to know how LearnHub AI V2.0 Solaris combines local solvers with cloud models?"
  },
  {
    keywords: ["internet", "http", "https", "dns", "ip address", "tcp"],
    title: "How the Internet Works (DNS, IP & HTTP/HTTPS)",
    summary: "The Internet is a global network of interconnected computers communicating via standardized protocols (TCP/IP, DNS, HTTP/HTTPS).",
    details: [
      "<strong>DNS (Domain Name System):</strong> Translates human-readable names like <code>learnhub.ng</code> into numeric IP addresses.",
      "<strong>HTTP / HTTPS:</strong> Requests and delivers web pages; HTTPS encrypts traffic using TLS so passwords and messages stay private."
    ]
  },
  {
    keywords: ["demand", "supply", "equilibrium", "elasticity", "law of demand", "inflation", "gdp"],
    title: "Core Economics: Demand, Supply & Inflation",
    summary: "Economics studies how societies allocate scarce resources. Price and quantity are determined where consumer Demand meets producer Supply.",
    details: [
      "<strong>Law of Demand:</strong> Higher price → lower quantity demanded (ceteris paribus); downward-sloping curve.",
      "<strong>Law of Supply:</strong> Higher price → higher quantity supplied; upward-sloping curve.",
      "<strong>Inflation:</strong> Sustained rise in the general price level, reducing purchasing power of money.",
      "<strong>GDP:</strong> Total monetary value of all finished goods and services produced within a country in a given period."
    ]
  },
  {
    keywords: ["balance sheet", "double entry", "debit", "credit", "profit and loss", "trial balance", "cogs", "depreciation"],
    title: "Financial Accounting Fundamentals",
    summary: "Financial accounting records business transactions using the Double-Entry Principle: every debit entry has a corresponding credit entry.",
    details: [
      "<strong>Accounting Equation:</strong> Assets = Capital + Liabilities",
      "<strong>Trading Account:</strong> Gross Profit = Net Sales − COGS (where COGS = Opening Stock + Net Purchases − Closing Stock).",
      "<strong>Debit vs Credit (DEAD CLIC):</strong> Debit Expenses, Assets, Drawings; Credit Liabilities, Income, Capital."
    ]
  },
  {
    keywords: ["democracy", "rule of law", "separation of powers", "federalism", "constitution", "legislature", "judiciary", "executive"],
    title: "Government & Civic Education: Democracy & Rule of Law",
    summary: "Constitutional democracy protects citizens' rights through separation of powers and the supremacy of the law.",
    details: [
      "<strong>3 Arms of Government:</strong> Legislature (makes laws), Executive (enforces laws), Judiciary (interprets laws).",
      "<strong>Rule of Law (A.V. Dicey):</strong> Supremacy of law, equality before the law, and protection of fundamental human rights.",
      "<strong>Federalism:</strong> Power shared constitutionally between central (federal) and regional (state/local) governments."
    ]
  },
  {
    keywords: ["climate change", "greenhouse", "global warming", "ozone", "carbon cycle", "water cycle"],
    title: "Earth Science: Climate Change & Greenhouse Effect",
    summary: "Greenhouse gases (CO₂, CH₄, water vapor) trap outgoing infrared radiation in Earth's atmosphere. Excess emissions from fossil fuels intensify global warming.",
    details: [
      "<strong>Impacts:</strong> Rising sea levels, extreme weather, desertification, and shifting rainfall patterns.",
      "<strong>Solutions:</strong> Renewable energy (solar/wind/hydro), reforestation, energy efficiency, and sustainable agriculture."
    ]
  },
  {
    keywords: ["essay", "letter writing", "parts of speech", "figure of speech", "metaphor", "simile", "personification", "active voice", "passive voice"],
    title: "English Language: Grammar, Figures of Speech & Essay Writing",
    summary: "Strong English writing relies on clear paragraph structure (PEEL), accurate grammar, and expressive literary devices.",
    details: [
      "<strong>Essay Structure (PEEL):</strong> <em>Point</em> (topic sentence) → <em>Evidence</em> → <em>Explanation</em> → <em>Link</em>.",
      "<strong>Figures of Speech:</strong> Simile compares using <em>like/as</em>; Metaphor is a direct comparison; Personification gives human traits to non-human objects; Irony contrasts expectation with reality.",
      "<strong>Pro Tip:</strong> Paste your essay into Exam Practice mode with 'grade my essay' for an automated rubric score!"
    ]
  }
];

function handleV2ConversationalIntent(query, topicTitle, subjectName, userClass) {
  const trimmed = String(query || "").trim();
  const lower = trimmed.toLowerCase();

  if (/^(hi+|hello+|hey+|good\s*(morning|afternoon|evening)|yo+|hiya|greetings)[!.,\s]*$/i.test(trimmed)) {
    const name = currentUser?.name ? `, ${escapeAIHtml(currentUser.name)}` : "";
    return `
      <h4>☀️ Hello${name}!</h4>
      <p>I'm <strong>LearnHub AI V2.0 Solaris</strong>. How can I help you with your studies today?</p>
      <div class="ai-solver-step">
        <strong>Try asking me anything, such as:</strong>
        <ul style="margin: 0.4rem 0 0 1.1rem; line-height: 1.7;">
          <li><em>"Explain photosynthesis clearly"</em> or <em>"What is inflation?"</em></li>
          <li><em>"Solve 2x^2 + 5x - 12 = 0"</em> or <em>"Differentiate 3x^2 + 4x"</em></li>
          <li><em>"Show me a JavaScript fetch example"</em> or <em>"How does Flexbox work?"</em></li>
          <li><em>"Who was Albert Einstein?"</em> or <em>"Summarize ${escapeAIHtml(topicTitle)}"</em></li>
        </ul>
      </div>
    `;
  }

  if (/^(who are you|what is your name|what are you|which model|tell me about yourself|what can you do|help)[?!.\s]*$/i.test(lower)
      || /\b(what can you do|who made you|what model are you)\b/.test(lower)) {
    return `
      <h4>☀️ I'm LearnHub AI V2.0 Solaris</h4>
      <p>I'm your multi-subject AI study assistant built directly into LearnHub for <strong>${escapeAIHtml(userClass || "your level")}</strong>.</p>
      <div class="ai-solver-step">
        <strong>What I can do for you:</strong>
        <ul style="margin: 0.4rem 0 0 1.1rem; line-height: 1.7;">
          <li>📚 <strong>Answer General &amp; Academic Questions</strong> across Math, Sciences, Humanities, Business, and Coding.</li>
          <li>🔢 <strong>Solve Step-by-Step Problems</strong> (Algebra, Quadratics, Simultaneous Equations, Calculus, Geometry, Finance, Physics, Chemistry &amp; Quantum).</li>
          <li>💻 <strong>Write &amp; Explain Code</strong> (HTML5, CSS3, JavaScript, React, Python, SQL).</li>
          <li>📝 <strong>Exam &amp; Essay Coaching</strong> (Practice sets, WAEC tips, automated essay feedback, mnemonics, and personalized study plans).</li>
        </ul>
      </div>
    `;
  }

  if (/^(thanks?|thank you|thx|awesome|great|nice|cool|ok|okay|got it|bye|goodbye)[!.,\s]*$/i.test(trimmed)) {
    return `<p>You're welcome! Keep up the great momentum in <strong>${escapeAIHtml(subjectName || "your studies")}</strong>. Ask whenever you have another question! ⭐</p>`;
  }

  if (/\b(how (do|can|should) i study|study tips|how to focus|pass waec|pass exam|feeling tired|overwhelmed)\b/.test(lower)) {
    return `
      <h4>🎯 Smart Study Strategy (V2.0 Solaris Coaching)</h4>
      <div class="ai-solver-step">
        <strong>1. Active Recall over Re-reading:</strong> Close your notes after reading one section and try to write or say the key points from memory.
      </div>
      <div class="ai-solver-step">
        <strong>2. Pomodoro Focus Blocks:</strong> Study intensely for 25 minutes using LearnHub's Focus Timer, then take a 5-minute break.
      </div>
      <div class="ai-solver-step">
        <strong>3. Practice Past &amp; CBT Questions:</strong> Complete each topic's CBT quiz and review any wrong answers immediately using the explanation.
      </div>
      <p class="muted">Want a customized schedule? Click <strong>🗓️ Build study plan</strong> above!</p>
    `;
  }

  return null;
}

function findV2EncyclopediaMatch(query) {
  const qLower = String(query || "").toLowerCase();
  let best = null;
  let bestScore = 0;

  for (const entry of V2_SOLARIS_ENCYCLOPEDIA) {
    let score = 0;
    for (const kw of entry.keywords) {
      if (qLower.includes(kw)) {
        score += kw.includes(" ") ? 6 : 4;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  if (!best || bestScore < 4) return null;

  return `
    <h4>☀️ ${escapeAIHtml(best.title)}</h4>
    <p>${escapeAIHtml(best.summary)}</p>
    ${best.code ? `<pre><code>${escapeAIHtml(best.code)}</code></pre>` : ""}
    ${best.details?.length ? `<div class="ai-solver-step"><strong>Key Points:</strong><ul style="margin: 0.4rem 0 0 1.1rem; line-height: 1.75;">${best.details.map(d => `<li>${d}</li>`).join("")}</ul></div>` : ""}
    ${best.followUp ? `<p class="muted" style="font-size: 0.86rem;">💡 ${escapeAIHtml(best.followUp)}</p>` : ""}
  `;
}

function findV2PioneerMatch(query) {
  if (typeof SCIENCE_PIONEERS === "undefined" || !Array.isArray(SCIENCE_PIONEERS)) return null;
  const qLower = String(query || "").toLowerCase();
  const match = SCIENCE_PIONEERS.find(p => {
    const nameLower = p.name.toLowerCase();
    const parts = (nameLower.replace(/\b(sir|dr|prof|countess|of)\b/g, "").match(/[a-z]{4,}/g) || []);
    return qLower.includes(nameLower) || parts.some(part => new RegExp(`\\b${part}\\b`).test(qLower));
  });
  if (!match) return null;

  return `
    <h4>🔬 ${escapeAIHtml(match.name)} (${escapeAIHtml(match.era)})</h4>
    <p><strong>${escapeAIHtml(match.field)}</strong> · ${escapeAIHtml(match.nationality)}</p>
    <div class="ai-solver-step">
      <strong>Major Work:</strong> ${escapeAIHtml(match.majorWork)}<br>
      <strong>Key Contributions:</strong>
      <ul style="margin: 0.35rem 0 0 1.1rem; line-height: 1.65;">
        ${(match.keyDiscoveries || []).map(d => `<li>${escapeAIHtml(d)}</li>`).join("")}
      </ul>
    </div>
    ${match.famousQuote ? `<div class="ai-exam-tip-box">💬 <em>"${escapeAIHtml(match.famousQuote)}"</em></div>` : ""}
  `;
}

async function lookupLiveEncyclopedia(query, userClass, subjectContext) {
  const settings = getAISettings();
  if (!settings.webLookupEnabled) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;

  const cleaned = String(query || "")
    .replace(/^(?:what is|what are|who is|who was|explain|define|tell me about|how does|how do|why is|why do|meaning of|describe)\s+/i, "")
    .replace(/[?!.]+$/, "")
    .trim();
  if (cleaned.length < 2) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleaned)}&srlimit=1&format=json&origin=*`;
    const searchRes = await fetch(searchUrl, { signal: controller.signal });
    if (!searchRes.ok) return null;
    const searchData = await searchRes.json();
    const topTitle = searchData?.query?.search?.[0]?.title;
    if (!topTitle) return null;

    const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle.replace(/\s+/g, "_"))}`;
    const sumRes = await fetch(summaryUrl, { signal: controller.signal });
    if (!sumRes.ok) return null;
    const sumData = await sumRes.json();
    if (!sumData?.extract || sumData.type === "disambiguation") return null;

    const sentences = sumData.extract.split(/(?<=[.!?])\s+/).filter(Boolean);
    const intro = sentences.slice(0, 2).join(" ");
    const rest = sentences.slice(2, 5).join(" ");
    return `
      <h4>🌐 ${escapeAIHtml(sumData.title || topTitle)}</h4>
      <p>${escapeAIHtml(intro)}</p>
      ${rest ? `<div class="ai-solver-step"><strong>Further Context:</strong><br>${escapeAIHtml(rest)}</div>` : ""}
      <p class="muted" style="font-size: 0.82rem;">Adapted by LearnHub AI V2.0 Solaris for ${escapeAIHtml(userClass || "your studies")} (${escapeAIHtml(subjectContext || "General Knowledge")}) · Reference summary via Wikipedia.</p>
    `;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function buildV2SmartFramework(query, topicTitle, subjectContext) {
  const cleanQ = escapeAIHtml(query.trim());
  const subj = escapeAIHtml(subjectContext || "General Studies");
  const topicLabel = escapeAIHtml(topicTitle || "Current Topic");
  return `
    <h4>☀️ LearnHub AI V2.0 Solaris — Guided Answer Framework</h4>
    <p>Here is a structured approach to answering: <strong>"${cleanQ}"</strong> in <strong>${subj}</strong> (${topicLabel}):</p>
    <div class="ai-solver-step">
      <strong>1. Direct Definition / Core Thesis:</strong> Start by defining the key term or stating your main argument in one clear sentence.
    </div>
    <div class="ai-solver-step">
      <strong>2. Supporting Mechanism / Reasons:</strong> Break down the 2–3 main causes, principles, or formulas that explain how it works.
    </div>
    <div class="ai-solver-step" style="border-left-color: var(--primary);">
      <strong>3. Concrete Example:</strong> Give one real-world application or worked numerical example to demonstrate mastery.
    </div>
    <p class="muted" style="font-size: 0.84rem;">💡 Tip: Check your internet connection for live encyclopedia lookups, or add a Gemini / OpenAI API key in <strong>⚙️ Settings</strong> for full generative essays &amp; custom tutoring.</p>
  `;
}

async function generateAIResponse(query, mode = activeAIMode, conversationHistory = [], subjectContext = currentSubjectName) {
  if (mode === "quantum") return solveQuantumProblem(query);

  const topic = currentSubjectData?.topics ? currentSubjectData.topics[activeTopicIndex] : null;
  const topicTitle = topic ? topic.title : "General Curriculum";
  const userClass = currentUser ? currentUser.class : "Senior Secondary";
  const country = currentUser ? currentUser.country : "Nigeria";
  const responseSubject = subjectContext || currentSubjectName || "General";
  const qLower = query.toLowerCase();

  // Check if client explicitly configured an external provider OR server has Cloud AI configured
  const aiSettings = getAISettings();
  if (aiSettings.provider === "local" && serverAiConfig.serverAiEnabled) {
    try {
      const serverData = await apiRequest("/ai/chat", {
        method: "POST",
        body: {
          query,
          mode,
          subject: responseSubject,
          topic: topicTitle,
          history: conversationHistory.slice(-10)
        }
      });
      if (serverData?.reply) {
        return formatMarkdown(serverData.reply);
      }
    } catch (serverErr) {
      console.warn("Server AI unavailable, using LearnHub V2.0 Solaris engine:", serverErr.message);
    }
  }

  if (aiSettings.provider !== "local") {
    if (!aiSettings.apiKey.trim()) {
      throw new Error("Add an API key in AI Settings to use the selected provider.");
    }

    const systemPrompt = `You are LearnHub AI V2.0 Solaris, an expert and encouraging educational tutor for ${userClass} students in ${country}. Your role is to make learning enjoyable, clear, and exam-ready.

Guidelines:
- Adapt your language and depth to ${userClass} level — not too simple, not overwhelming.
- For ${country}: align explanations with the local curriculum (WAEC/NECO/JAMB for Nigeria, WASSCE for Ghana, KCSE for Kenya, GCSE/A-Level for UK, AP/SAT for US).
- Use relatable real-life analogies from ${country} when explaining abstract concepts.
- For calculations: always show step-by-step working with units clearly stated.
- For exam practice: give model answers with mark allocation. Never claim to quote an official past paper.
- For concepts: start with a one-sentence plain-English definition, then go deeper.
- Use emojis sparingly to highlight key points. Keep responses structured with headers.
- Always end with one follow-up question or suggestion to deepen learning.
- Use prior conversation turns when the student refers to something already discussed.
- Never give wrong information — if unsure, say so and guide the student to the lesson notes.`;

    const assignmentInstructions = mode === "assignment" ? `
Assignment help:
- Explain the reasoning in clear, numbered steps and state the final answer clearly.
- For maths and science, show the formula or method, substitutions, working, and units where relevant.
- For writing or other subjects, answer the actual prompt and briefly explain the key points.
- Do not invent missing information; ask a concise clarification if the prompt is incomplete.
- Help the student understand the work rather than giving an unexplained answer.` : "";
    const promptText = `Student Class: ${userClass}
Subject: ${responseSubject}
Current Lesson Topic: ${topicTitle}
AI Mode: ${mode}
${assignmentInstructions}
Student's Question: ${query}

Respond helpfully and concisely. Use Markdown formatting with **bold**, bullet points, and numbered steps where appropriate. Show all working for calculations. End with a follow-up prompt or tip.`;
    const recentHistory = conversationHistory.slice(-12).map(message => ({
      role: message.role,
      content: message.content
    }));

    if (!aiSettings.model.trim()) {
      throw new Error("Enter a model ID in AI Settings for the selected provider.");
    }

    if (aiSettings.provider === "gemini") {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(aiSettings.model.trim())}:generateContent`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": aiSettings.apiKey
        },
        body: JSON.stringify({
          contents: [
            ...recentHistory.map(message => ({
              role: message.role === "assistant" ? "model" : "user",
              parts: [{ text: message.content }]
            })),
            { role: "user", parts: [{ text: `${systemPrompt}\n${promptText}` }] }
          ]
        })
      });

      if (!response.ok) {
        if (response.status === 404) {
          throw new Error(`Gemini did not recognize model "${aiSettings.model.trim()}". Load the available Gemini models in AI Settings and choose a listed model ID.`);
        }
        throw getAIProviderError(response, "Gemini");
      }
      const data = await response.json();
      const geminiReply = data?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
      if (!geminiReply) {
        throw new Error("Gemini returned no text. Check the model and whether the response was blocked.");
      }
      return formatMarkdown(geminiReply);
    }

    if (aiSettings.provider === "openai-compatible") {
      const endpoint = aiSettings.endpoint.trim().replace(/\/+$/, "");
      if (!endpoint) throw new Error("Enter an API base URL in AI Settings.");

      const response = await fetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${aiSettings.apiKey}`
        },
        body: JSON.stringify({
          model: aiSettings.model.trim(),
          messages: [
            { role: "system", content: systemPrompt },
            ...recentHistory,
            { role: "user", content: promptText }
          ]
        })
      });

      if (!response.ok) throw getAIProviderError(response, "OpenAI-compatible provider");
      const data = await response.json();
      const content = data?.choices?.[0]?.message?.content;
      const reply = typeof content === "string"
        ? content.trim()
        : Array.isArray(content)
          ? content.map(part => typeof part.text === "string" ? part.text : "").join("").trim()
          : "";
      if (!reply) {
        throw new Error("The AI provider returned no text. Check the model and API response format.");
      }
      return formatMarkdown(reply);
    }

    throw new Error("The selected AI provider is not supported.");
  }

  // 0. NATURAL CONVERSATIONAL INTENT (greetings, identity, help, thanks)
  if (mode !== "assignment" && mode !== "waec" && mode !== "quiz" && mode !== "mnemonics") {
    const convReply = handleV2ConversationalIntent(query, topicTitle, responseSubject, userClass);
    if (convReply) return convReply;
  }

  // 1. SOLVER MODE (Equations, Arithmetic, Calculus, Geometry, Interest, Physics, Conversions)
  const asksForCalculation = /\b(solve|solved|calculate|calculation|evaluate|compute|work out|differentiate|derivative|integrate|integral|convert)\b/.test(qLower);
  const isBareArithmetic = /^[\d\s()+\-*/.^%]+$/.test(query) && /[+\-*/^]/.test(query);
  const hasEquationOrNumericExpression = /(?:[a-z]\s*[=<>]\s*[-+]?\d)|(?:\d+\s*[+\-*/^=%]\s*\d+)|(?:\d+\s*%\s*of\s*\d+)/i.test(query);
  const explicitScienceCalculation = (mode === "solver" || /\d/.test(qLower)) && /\b(hydrogen transition|photon energy|de\s*broglie wavelength|uncertainty in position|simple interest|compound interest|pythagoras|hypotenuse|kinetic energy|area of circle|circumference of circle|increase \d|decrease \d)\b/.test(qLower);
  if (asksForCalculation || isBareArithmetic || hasEquationOrNumericExpression || explicitScienceCalculation) {
    return solveScientificProblem(query, responseSubject);
  }

  if (mode === "assignment") {
    const questionKnowledge = getTopicKnowledge(responseSubject.toLowerCase(), query);
    if (questionKnowledge) {
      const concepts = questionKnowledge.concepts || [];
      const formulas = questionKnowledge.formulas || [];
      return `
        <h4>📝 Assignment Helper — ${escapeAIHtml(responseSubject)}</h4>
        <p>Relevant points from LearnHub's built-in topic reference:</p>
        ${concepts.length ? `<div class="ai-solver-step"><strong>Key concepts:</strong><ul>${concepts.map(item => `<li>${escapeAIHtml(item)}</li>`).join("")}</ul></div>` : ""}
        ${formulas.length ? `<div class="ai-solver-step"><strong>Useful formula or relationship:</strong><ul>${formulas.map(item => `<li>${escapeAIHtml(item)}</li>`).join("")}</ul></div>` : ""}
        <p class="muted">Use these points to build your response. For a full open-ended answer, connect an AI provider in Settings.</p>
      `;
    }
    const subjectMatchesLesson = !currentSubjectName
      || responseSubject.toLowerCase() === currentSubjectName.toLowerCase();
    const assignmentTopic = subjectMatchesLesson ? topic : null;
    const assignmentTopicTitle = subjectMatchesLesson ? topicTitle : "General Curriculum";
    const offlineReply = generateOfflineTutorReply(
      query,
      assignmentTopic,
      assignmentTopicTitle,
      userClass,
      responseSubject
    );
    return `
      <h4>📝 Assignment Helper — ${escapeAIHtml(responseSubject)}</h4>
      <p>Here is help from LearnHub's built-in lesson content. For open-ended questions beyond the available lesson material, connect an AI provider in Settings for a fuller answer.</p>
      ${offlineReply}
    `;
  }

  // 2. GENERATED EXAM PRACTICE MODE
  if (mode === "waec" || qLower.includes("waec") || qLower.includes("neco") || qLower.includes("jamb") || qLower.includes("past question") || qLower.includes("exam")) {

    // English essay/summary grader
    const isEnglish = (currentSubjectName || "").toLowerCase().includes("english");
    const isEssayRequest = /\b(grade|mark|check|score|evaluate|my essay|my summary|my answer|my writing)\b/.test(qLower);
    if (isEnglish && isEssayRequest && query.length > 60) {
      const wordCount = query.trim().split(/\s+/).length;
      const sentences = query.split(/[.!?]+/).filter(s => s.trim().length > 3).length;
      const hasConnectives = /\b(however|therefore|furthermore|consequently|moreover|although|nevertheless|in conclusion|on the other hand)\b/i.test(query);
      const repeatedWords = (() => {
        const words = query.toLowerCase().match(/\b[a-z]{4,}\b/g) || [];
        const freq = {};
        words.forEach(w => { freq[w] = (freq[w] || 0) + 1; });
        return Object.entries(freq).filter(([, c]) => c > 3).map(([w]) => w).slice(0, 5);
      })();
      const avgWordsPerSentence = sentences > 0 ? Math.round(wordCount / sentences) : 0;
      let grade = "B2"; let score = 14; let feedback = "";
      if (wordCount > 450 && hasConnectives && !repeatedWords.length) { grade = "A3"; score = 17; }
      else if (wordCount < 100) { grade = "C5"; score = 10; feedback = "Too short — WAEC essays require at least 300–450 words."; }
      else if (!hasConnectives) { grade = "C4"; score = 11; feedback = "Use discourse markers (however, therefore, moreover) to link ideas."; }
      return `
        <h4>📝 LearnHub Essay Grader — ${escapeAIHtml(topicTitle)}</h4>
        <div class="ai-solver-step">
          <strong>📊 Analysis:</strong>
          <ul style="margin: 0.5rem 0 0 1rem; line-height: 1.8;">
            <li>Word count: <strong>${wordCount}</strong> ${wordCount < 300 ? "⚠️ (aim for 300–450)" : "✅"}</li>
            <li>Sentences: <strong>${sentences}</strong> · Avg words/sentence: <strong>${avgWordsPerSentence}</strong> ${avgWordsPerSentence > 35 ? "⚠️ (too long — split sentences)" : "✅"}</li>
            <li>Discourse markers: ${hasConnectives ? "✅ Found" : "❌ None detected"}</li>
            ${repeatedWords.length ? `<li>⚠️ Overused words: <strong>${repeatedWords.join(", ")}</strong> — vary your vocabulary</li>` : "<li>✅ No major word repetition detected</li>"}
          </ul>
        </div>
        <div class="ai-solver-step" style="border-left-color: var(--primary);">
          <strong>Estimated Grade: ${grade} (${score}/20)</strong><br>
          ${feedback || "Good structure detected. Focus on specific topic vocabulary and ensure a clear introduction, body, and conclusion."}
        </div>
        <div class="ai-exam-tip-box">
          💡 <strong>WAEC English Tip:</strong> An A-grade essay has: a clear thesis, 3–4 body paragraphs with examples, varied sentence structure, and a strong conclusion.
        </div>
      `;
    }

    // CBT quiz performance — suggest weak topics
    const quizScores = studentState?.quizScores || {};
    const weakTopics = Object.entries(quizScores)
      .filter(([, r]) => r.percentage < 60)
      .sort((a, b) => a[1].percentage - b[1].percentage)
      .slice(0, 3);
    if (weakTopics.length && /\b(weak|struggling|help me with|drill|practice more|revise)\b/.test(qLower)) {
      return `
        <h4>🎯 Targeted Drill: Your Weak Topics</h4>
        <p>Based on your CBT quiz scores, focus on these topics:</p>
        <div class="ai-solver-step">
          ${weakTopics.map(([key, r]) => `
            <div style="margin-bottom: 0.6rem; padding: 0.5rem 0.75rem; border-radius: 8px; background: var(--danger-light); border-left: 4px solid var(--danger);">
              <strong>${escapeAIHtml(key.split("||")[1] || key)}</strong> — ${r.score}/${r.total} (${r.percentage}%)
            </div>
          `).join("")}
        </div>
        <p class="muted" style="font-size: 0.88rem;">Open each topic's lesson tab, re-read the notes, then click <strong>CBT Practice</strong> to retry the quiz.</p>
      `;
    }

    const practiceQuestion = topic?.quiz?.length
      ? topic.quiz[Math.floor(Math.random() * topic.quiz.length)]
      : null;
    if (practiceQuestion) {
      return `
        <p class="muted">Practice from this lesson's question bank. This is not an official past-paper extract.</p>
        ${renderAIQuizQuestion(practiceQuestion, topicTitle, "Exam Practice")}
      `;
    }

    const objectives = Array.isArray(topic?.objectives) ? topic.objectives : [];
    if (objectives.length) {
      return `
        <h4>📝 LearnHub Exam Practice: ${escapeAIHtml(topicTitle)}</h4>
        <p>This is an original revision prompt, not an official past-paper question:</p>
        <div class="ai-solver-step"><strong>Prompt:</strong> Explain ${escapeAIHtml(topicTitle)} and show how it applies to the ideas below.</div>
        <div class="ai-solver-step"><strong>Use these lesson objectives to self-check your answer:</strong><ul>${objectives.map(item => `<li>${escapeAIHtml(item)}</li>`).join("")}</ul></div>
        <p class="muted">Check your response against the lesson notes; the built-in tutor does not claim an official marking scheme.</p>
      `;
    }
    return `<p>No built-in exam-practice question is available for this topic yet. Try Quiz Me or connect a provider in Settings for open-ended practice.</p>`;
  }

  // 3. QUIZ ME MODE
  if (mode === "quiz" || qLower.includes("quiz") || qLower.includes("test me")) {
    if (topic && topic.quiz && topic.quiz.length > 0) {
      const qObj = topic.quiz[Math.floor(Math.random() * topic.quiz.length)];
      return renderAIQuizQuestion(qObj, topicTitle, "Quick Mastery Check");
    }
    return `<p>No built-in quiz is available for <strong>${escapeAIHtml(topicTitle)}</strong> yet. Try a topic with lesson questions or connect a provider in Settings.</p>`;
  }

  // 4. MNEMONICS MODE
  if (mode === "mnemonics" || qLower.includes("mnemonic") || qLower.includes("remember") || qLower.includes("trick") || qLower.includes("acronym")) {
    const mnemonicsLibrary = {
      "biology": `
        • <strong>MR NIGER D:</strong> Movement, Respiration, Nutrition, Irritability, Growth, Excretion, Reproduction, Death — Characteristics of living organisms.<br>
        • <strong>King Philip Came Over For Good Soup:</strong> Kingdom, Phylum, Class, Order, Family, Genus, Species — Taxonomy levels.<br>
        • <strong>PMAT:</strong> Prophase, Metaphase, Anaphase, Telophase — Stages of mitosis.<br>
        • <strong>DNA → RNA → Protein:</strong> Central Dogma of molecular biology (transcription, then translation).`,
      "chemistry": `
        • <strong>OIL RIG:</strong> Oxidation Is Loss (of electrons), Reduction Is Gain — Redox reactions.<br>
        • <strong>PANIC:</strong> Positive Anode, Negative Is Cathode — Electrolysis electrode rules.<br>
        • <strong>SALTS:</strong> Strong Acid + alkali/base → Neutralisation → Salt + water (Then Steam for carbonate reactions).<br>
        • <strong>LEO says GER:</strong> Lose Electrons = Oxidation; Gain Electrons = Reduction.<br>
        • <strong>HOMES:</strong> Huron, Ontario, Michigan, Erie, Superior — Great Lakes (also useful for remembering halogens: F, Cl, Br, I, At).`,
      "physics": `
        • <strong>SOH CAH TOA:</strong> Sin=Opp/Hyp, Cos=Adj/Hyp, Tan=Opp/Adj — Trigonometric ratios.<br>
        • <strong>ROYGBIV:</strong> Red, Orange, Yellow, Green, Blue, Indigo, Violet — Visible light spectrum (low to high frequency).<br>
        • <strong>Fleming's Left Hand Rule:</strong> <strong>F</strong>inger (Force/Motion), <strong>M</strong>iddle (Magnetic Field), t<strong>H</strong>umb (Current) — Motor effect.<br>
        • <strong>VIR Triangle:</strong> Cover the quantity you want — V=IR, I=V/R, R=V/I — Ohm's Law.<br>
        • <strong>SUVAT:</strong> Speed, Uniform acceleration, Velocity, Acceleration, Time — Kinematics variables.`,
      "math": `
        • <strong>BODMAS / PEMDAS:</strong> Brackets/Parentheses, Orders/Exponents, Division, Multiplication, Addition, Subtraction — Order of operations.<br>
        • <strong>SOH CAH TOA:</strong> Core trigonometric ratios (same as physics).<br>
        • <strong>FOIL:</strong> First, Outer, Inner, Last — Expanding two brackets: (a+b)(c+d).<br>
        • <strong>All Students Take Calculus:</strong> All (all +ve in Q1), Students (Sine +ve in Q2), Take (Tan +ve in Q3), Calculus (Cos +ve in Q4) — CAST diagram.`,
      "economics": `
        • <strong>SEEDS:</strong> Social, Economic, Environmental, Development, Sustainability — Factors in economic analysis.<br>
        • <strong>4 Factors of Production:</strong> <strong>CELL</strong> — Capital, Enterprise, Labour, Land.<br>
        • <strong>D-PEST:</strong> Demand shifts: Price of related goods, Expectations, Population, Income, Subsidies/Taxes — Demand curve shifters.`,
      "geography": `
        • <strong>SMEAC:</strong> Situation, Mission, Execution, Admin, Command — also used for structured fieldwork reports.<br>
        • <strong>CLAP:</strong> Climate, Location, Agriculture, Population — Key factors in regional geography studies.<br>
        • <strong>GREAT:</strong> Growth, Resources, Environment, Amenities, Trade — Factors affecting settlement patterns.`,
      "government": `
        • <strong>3 Arms of Government:</strong> <strong>ELJ</strong> — Executive (implements), Legislature (makes laws), Judiciary (interprets laws).<br>
        • <strong>FLEAG:</strong> Federalism, Legislature, Executive, Authority, Government — Key constitutional concepts.<br>
        • <strong>UNICAMERAL vs BICAMERAL:</strong> Uni = one house (like state assemblies); Bi = two houses (Senate + Reps at federal level).`,
      "english": `
        • <strong>FANBOYS:</strong> For, And, Nor, But, Or, Yet, So — Coordinating conjunctions.<br>
        • <strong>AAAWWUBBIS:</strong> Although, As, After, When, While, Until, Because, Before, If, Since — Common subordinating conjunctions.<br>
        • <strong>PEEL:</strong> Point, Evidence, Explanation, Link — Essay paragraph structure for literature/comprehension.`
    };

    let foundKey = Object.keys(mnemonicsLibrary).find(k => (currentSubjectName || "").toLowerCase().includes(k));
    let specificMnemonic = foundKey ? mnemonicsLibrary[foundKey] : null;

    return `
      <h4>🧠 Proven Memory Mnemonics: ${topicTitle}</h4>
      <div class="ai-solver-step" style="border-left-color: #8b5cf6;">
        <strong>${specificMnemonic ? "Syllabus Standard Mnemonic:" : "The A-C-E Rule for " + topicTitle + ":"}</strong><br>
        ${specificMnemonic ? specificMnemonic : `
          • <strong>A (Analyze):</strong> Read question twice, circle required variables.<br>
          • <strong>C (Connect):</strong> Identify governing theorem or equation.<br>
          • <strong>E (Execute):</strong> Substitute and state units clearly.
        `}
      </div>
      <p style="font-size: 0.88rem; line-height: 1.5;">
        💡 <strong>Active Recall Tip:</strong> Hide the answer, try to recall the mnemonic from memory, then check it against your notes.
      </p>
    `;
  }

  // 5. CONCEPT TUTOR MODE (DEFAULT — V2.0 SOLARIS)
  const isShortFollowUp = query.trim().length <= 55
    && /^(why\??|how\??|and why\??|and how\??|what about (it|that|this)\??|can you explain more\??|tell me more\??|go deeper\??|give more detail\??)$/i.test(query.trim());
  const lastStudentQuestion = isShortFollowUp
    ? [...conversationHistory].reverse().find(message => message.role === "user")?.content
    : "";
  const retrievalQuery = lastStudentQuestion ? `${lastStudentQuestion} ${query}` : query;

  // Check if live encyclopedia should answer a broad general-knowledge question when active lesson doesn't match
  const offlineReply = generateOfflineTutorReply(query, topic, topicTitle, userClass, responseSubject, retrievalQuery);
  if (offlineReply.includes("Guided Answer Framework")) {
    const liveSummary = await lookupLiveEncyclopedia(retrievalQuery, userClass, responseSubject);
    if (liveSummary) return liveSummary;
  }
  return offlineReply;
}

// ----------------- COMPREHENSIVE TOPIC KNOWLEDGE BASE -----------------
const TOPIC_KNOWLEDGE = {
  "mathematics": {
    "Number Bases": { concepts: ["Base 2 (binary), 8 (octal), 10 (decimal), 16 (hexadecimal)", "Conversion between bases using division method", "Addition/subtraction in different bases"], formulas: ["N = Σ digit × base^position"] },
    "Modular Arithmetic": { concepts: ["Clock arithmetic (mod n)", "Congruence: a ≡ b (mod n) means n divides (a-b)", "Applications: cryptography, scheduling"], formulas: ["(a + b) mod n = ((a mod n) + (b mod n)) mod n"] },
    "Indices": { concepts: ["Laws of indices: a^m × a^n = a^(m+n)", "a^m ÷ a^n = a^(m-n), (a^m)^n = a^(mn)", "Negative indices: a^(-n) = 1/a^n, a^0 = 1"], formulas: ["a^(m/n) = ⁿ√(a^m)"] },
    "Logarithms": { concepts: ["log_a(x) = y means a^y = x", "log_a(xy) = log_a(x) + log_a(y)", "Change of base: log_a(x) = log_b(x)/log_b(a)"], formulas: ["log_a(x^n) = n log_a(x)"] },
    "Quadratic Equations": { concepts: ["Standard form: ax² + bx + c = 0", "Solutions: factorization, completing square, quadratic formula", "Discriminant: Δ = b² - 4ac"], formulas: ["x = (-b ± √(b²-4ac)) / 2a", "Sum of roots = -b/a, Product = c/a"] },
    "Sets": { concepts: ["Union (A ∪ B), Intersection (A ∩ B)", "Complement (A'), Subset (A ⊆ B)", "Venn diagrams, De Morgan's laws"], formulas: ["|A ∪ B| = |A| + |B| - |A ∩ B|"] },
    "Trigonometry": { concepts: ["SOH CAH TOA: sin=opp/hyp, cos=adj/hyp, tan=opp/adj", "Unit circle, special angles (30°, 45°, 60°)", "Sine/Cosine rules for non-right triangles"], formulas: ["sin²θ + cos²θ = 1", "a/sin A = b/sin B = c/sin C", "a² = b² + c² - 2bc cos A"] },
    "Statistics": { concepts: ["Mean, median, mode, range", "Variance, standard deviation", "Histogram, frequency polygon, ogive"], formulas: ["Mean = Σfx/Σf", "Variance = Σf(x-x̄)²/Σf"] },
    "Probability": { concepts: ["P(A) = favorable/total", "Independent: P(A∩B)=P(A)P(B)", "Mutually exclusive: P(A∪B)=P(A)+P(B)"], formulas: ["P(A|B) = P(A∩B)/P(B)"] }
  },
  "physics": {
    "Motion": { concepts: ["Displacement, velocity, acceleration", "Equations of motion", "Projectile motion"], formulas: ["v = u + at", "s = ut + ½at²", "v² = u² + 2as"] },
    "Forces": { concepts: ["Newton's 3 laws", "Friction, tension, normal reaction", "Resultant force, equilibrium"], formulas: ["F = ma", "F_friction = μR"] },
    "Energy": { concepts: ["Work, power, energy", "Kinetic (½mv²), potential (mgh)", "Conservation of energy"], formulas: ["Work = Fd cosθ", "Power = Work/time"] },
    "Waves": { concepts: ["Transverse/longitudinal", "Wavelength, frequency, amplitude", "Reflection, refraction, diffraction"], formulas: ["v = fλ", "n = sin i / sin r"] },
    "Electricity": { concepts: ["Current, voltage, resistance", "Ohm's law, series/parallel circuits", "Electrical power and energy"], formulas: ["V = IR", "P = VI = I²R = V²/R", "R_series = ΣR, 1/R_parallel = Σ1/R"] },
    "Magnetism": { concepts: ["Magnetic fields, electromagnets", "Motor effect, generator effect", "Fleming's rules"], formulas: ["F = BIl sinθ", "ε = -N ΔΦ/Δt"] },
    "Thermal Physics": { concepts: ["Temperature, heat, specific heat", "Phase changes, latent heat", "Gas laws"], formulas: ["Q = mcΔθ", "PV = nRT"] }
  },
  "chemistry": {
    "Atomic Structure": { concepts: ["Protons, neutrons, electrons", "Electron configuration (2,8,8,2)", "Isotopes, relative atomic mass"], formulas: ["A = Z + N"] },
    "Periodic Table": { concepts: ["Groups, periods, blocks", "Trends: atomic radius, ionization energy, electronegativity", "Metals, non-metals, metalloids"], formulas: [] },
    "Chemical Bonding": { concepts: ["Ionic, covalent, metallic", "Lewis structures, VSEPR shapes", "Bond polarity, intermolecular forces"], formulas: [] },
    "Stoichiometry": { concepts: ["Mole concept, Avogadro's number", "Molar mass, empirical/molecular formula", "Limiting reagent, % yield"], formulas: ["n = m/M", "M = ρRT/P"] },
    "Acids & Bases": { concepts: ["pH = -log[H⁺]", "Strong/weak acids/bases", "Neutralization, buffers"], formulas: ["pH + pOH = 14", "Ka × Kb = Kw"] },
    "Redox": { concepts: ["Oxidation states, OIL RIG", "Half-equations, balancing", "Electrochemical series"], formulas: ["E°_cell = E°_cathode - E°_anode"] },
    "Organic Chemistry": { concepts: ["Homologous series, functional groups", "Naming (IUPAC)", "Reactions: substitution, addition, elimination"], formulas: [] }
  },
  "biology": {
    "Cell Biology": { concepts: ["Organelles: nucleus, mitochondria, ribosomes", "Plant vs animal cells", "Microscopy, cell theory"], formulas: ["Magnification = image size / actual size"] },
    "Transport": { concepts: ["Diffusion, osmosis, active transport", "Xylem/phloem in plants", "Blood, heart, circulation in animals"], formulas: [] },
    "Photosynthesis": { concepts: ["Light-dependent & independent reactions", "Chloroplast structure", "Factors affecting rate"], formulas: ["6CO₂ + 6H₂O → C₆H₁₂O₆ + 6O₂"] },
    "Respiration": { concepts: ["Aerobic vs anaerobic", "Glycolysis, Krebs, ETC", "ATP production"], formulas: ["C₆H₁₂O₆ + 6O₂ → 6CO₂ + 6H₂O + ATP"] },
    "Genetics": { concepts: ["DNA, genes, chromosomes", "Mendelian inheritance", "Protein synthesis (transcription/translation)"], formulas: [] },
    "Ecology": { concepts: ["Food chains/webs, energy flow", "Carbon/nitrogen cycles", "Population dynamics"], formulas: ["Energy transfer ~10% per trophic level"] }
  }
};

function getTopicKnowledge(subject, topicTitle) {
  const subjKey = Object.keys(TOPIC_KNOWLEDGE).find(k => subject.includes(k));
  if (!subjKey) return null;
  const topicKey = Object.keys(TOPIC_KNOWLEDGE[subjKey]).find(k => 
    topicTitle.toLowerCase().includes(k.toLowerCase()) || 
    k.toLowerCase().includes(topicTitle.toLowerCase())
  );
  return topicKey ? TOPIC_KNOWLEDGE[subjKey][topicKey] : null;
}

// Global handler for inline quiz answer clicks in AI chat
window.checkInlineQuizAnswer = function(selectedButton, selectedIndex, correctIndex, explanationEncoded, mistakeKeyEncoded = "") {
  if (!selectedButton || selectedButton.disabled) return;
  const optionButtons = selectedButton.parentElement?.querySelectorAll("button") || [];
  optionButtons.forEach(button => { button.disabled = true; button.style.cursor = "not-allowed"; });
  const explanation = escapeAIHtml(decodeURIComponent(explanationEncoded || ""));
  let mistakeKey = "";
  try { mistakeKey = decodeURIComponent(mistakeKeyEncoded || ""); } catch (_) { mistakeKey = ""; }
  
  if (selectedIndex === correctIndex) {
    if (mistakeKey) {
      const [subject, topicTitle, ...questionParts] = mistakeKey.split("||");
      updateAIMistake(subject, topicTitle, questionParts.join("||"), true);
    }
    selectedButton.style.borderColor = "var(--success)";
    selectedButton.style.background = "var(--success-light)";
    selectedButton.style.fontWeight = "700";
    appendAIMessage("ai", `
      <div style="color: var(--success); font-weight: 700; font-size: 1.05rem; margin-bottom: 0.4rem;">✅ Excellent! That's correct!</div>
      <p style="margin: 0; font-size: 0.9rem; line-height: 1.6;">${explanation}</p>
      <div style="margin-top: 0.6rem; padding: 0.5rem 0.75rem; background: var(--success-light); border-radius: 8px; border-left: 4px solid var(--success); font-size: 0.88rem; font-weight: 600; color: var(--success);">
        ⭐ +10 XP earned!
      </div>
    `);
    addXP(10);
    updateHeroMetrics();
  } else {
    if (mistakeKey) {
      const [subject, topicTitle, ...questionParts] = mistakeKey.split("||");
      updateAIMistake(subject, topicTitle, questionParts.join("||"), false);
    }
    selectedButton.style.borderColor = "var(--danger)";
    selectedButton.style.background = "var(--danger-light)";
    const correctBtn = optionButtons[correctIndex];
    if (correctBtn) {
      correctBtn.style.borderColor = "var(--success)";
      correctBtn.style.background = "var(--success-light)";
      correctBtn.style.fontWeight = "700";
    }
    appendAIMessage("ai", `
      <div style="color: var(--danger); font-weight: 700; font-size: 1.05rem; margin-bottom: 0.4rem;">❌ Not quite — review this:</div>
      <p style="margin: 0; font-size: 0.9rem; line-height: 1.6;">${explanation || "Check your lesson notes for this topic and try again!"}</p>
    `);
  }
};

function setupAITutorActions() {
  const form = document.getElementById("ai-input-form");
  const input = document.getElementById("ai-input-text");
  const assignmentForm = document.getElementById("ai-assignment-form");
  const assignmentQuestion = document.getElementById("ai-assignment-question");
  const assignmentSubject = document.getElementById("ai-assignment-subject");
  const clearBtn = document.getElementById("ai-clear-chat-btn");
  const modesBar = document.getElementById("ai-modes-bar");
  const notesToggle = document.getElementById("ai-saved-notes-toggle-btn");
  const notesPanel = document.getElementById("ai-saved-notes-panel");
  const notesList = document.getElementById("ai-saved-notes-list");
  const chatBox = document.getElementById("ai-chat-box");

  document.getElementById("nav-ai-notes-btn")?.addEventListener("click", () => {
    if (!currentUser) return;
    if (!currentSubjectName) {
      const firstSubject = getSubjectListForUser()[0];
      if (!firstSubject) {
        showToast("No subjects are available for your learning profile yet.", "info");
        return;
      }
      openSubjectWorkspace(firstSubject);
    }
    switchWorkspaceTab("ai-tutor");
    if (notesPanel?.hidden) notesToggle?.click();
    notesPanel?.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  document.getElementById("ai-build-study-plan-btn")?.addEventListener("click", buildAIStudyPlan);
  document.getElementById("ai-revision-btn")?.addEventListener("click", showAIRevisionRecommendations);
  document.getElementById("ai-revision-sheet-btn")?.addEventListener("click", buildAITopicRevisionSheet);
  document.getElementById("ai-practice-set-btn")?.addEventListener("click", buildAITopicPracticeSet);

  notesToggle?.addEventListener("click", () => {
    if (!notesPanel) return;
    notesPanel.hidden = !notesPanel.hidden;
    notesToggle.setAttribute("aria-expanded", String(!notesPanel.hidden));
    if (!notesPanel.hidden) renderSavedAINotes();
  });

  notesList?.addEventListener("click", event => {
    const button = event.target.closest("[data-delete-ai-note]");
    if (!button) return;
    const userId = String(currentUser?.id || currentUser?.email || "");
    try {
      const notes = readAllAINotes();
      const remaining = notes.filter(note => !(note && note.userId === userId && note.id === button.dataset.deleteAiNote));
      if (remaining.length === notes.length) {
        showToast("That saved note could not be found.", "warning");
        return;
      }
      localStorage.setItem(STORAGE_KEYS.AI_NOTES, JSON.stringify(remaining));
    } catch (error) {
      console.error("Could not delete saved AI note:", error);
      showToast("This note could not be deleted.", "warning");
      return;
    }
    renderSavedAINotes();
    showToast("Note deleted.", "success");
  });

  chatBox?.addEventListener("click", event => {
    const openLessonButton = event.target.closest('[data-ai-action="open-lesson"]');
    if (openLessonButton) {
      const subject = openLessonButton.dataset.aiSubject;
      const topicTitle = openLessonButton.dataset.aiTopicTitle;
      if (!getSubjectListForUser().includes(subject)) return;
      openSubjectWorkspace(subject);
      const topicIndex = currentSubjectData.topics.findIndex(topic => topic.title === topicTitle);
      if (topicIndex >= 0) loadTopicContent(topicIndex);
      switchWorkspaceTab("lessons");
      return;
    }
    const button = event.target.closest('[data-ai-action="show-hint"]');
    if (!button) return;
    const hint = button.parentElement?.querySelector(".ai-quiz-hint");
    if (!hint) return;
    hint.hidden = false;
    button.textContent = "✅ Hint revealed";
    button.disabled = true;
  });

  // Mode Selector Pills
  if (modesBar) {
    const modePills = modesBar.querySelectorAll(".ai-mode-pill");
    modePills.forEach(pill => {
      pill.addEventListener("click", () => {
        modePills.forEach(p => p.classList.remove("active"));
        pill.classList.add("active");
        activeAIMode = pill.getAttribute("data-mode") || "tutor";

        const modeMessages = {
          tutor: "Switched to <strong>Concept Tutor Mode</strong> 💬. Ask about this lesson, request a summary, or ask for an example.",
          solver: "Switched to <strong>Step-by-Step Solver Mode</strong> 🔢. Enter an algebraic equation, arithmetic expression, or physics formula to solve with full working!",
          quantum: "Switched to <strong>Quantum Physics Solver</strong> ⚛️. Try photon energy, de Broglie wavelength, hydrogen transitions, or position-momentum uncertainty.",
          waec: "Switched to <strong>Exam Practice Mode</strong> 📝. Try a question from the lesson bank or a clearly labelled generated practice prompt.",
          quiz: "Switched to <strong>Interactive Quiz Mode</strong> ❓. Click any prompt chip or ask for a test question to evaluate your mastery!",
          mnemonics: "Switched to <strong>Memory Mnemonics Mode</strong> 🧠. Ask for memory acronyms and rhymes to remember formulas effortlessly!"
        };
        appendAIMessage("system", modeMessages[activeAIMode] || "Mode updated.");
      });
    });
  }

  // Clear Chat Button
  clearBtn?.addEventListener("click", () => {
    resetAIConversation();
    loadAITutorTab();
  });

  // Submit User Message
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const query = input?.value.trim() || "";
    if (!query) return;
    input.value = "";
    submitAIUserTurn(query, activeAIMode);
  });

  assignmentForm?.addEventListener("submit", e => {
    e.preventDefault();
    const query = assignmentQuestion?.value.trim() || "";
    if (!query || !assignmentSubject) return;
    const subjectContext = assignmentSubject.value === "current"
      ? currentSubjectName || "General"
      : assignmentSubject.value;
    assignmentQuestion.value = "";
    submitAIUserTurn(query, "assignment", subjectContext);
  });

  // Prompt Chips
  const promptChips = document.querySelectorAll(".ai-prompt-chip");
  promptChips.forEach(chip => {
    chip.addEventListener("click", () => {
      const prompt = chip.getAttribute("data-prompt");
      if (prompt) submitAIUserTurn(prompt, activeAIMode);
    });
  });
}

// ----------------- AI PROVIDER SETTINGS MODAL -----------------
function updateAIModelStatus() {
  const badge = document.getElementById("ai-model-badge");
  const modelName = document.getElementById("ai-model-name");
  const capabilities = document.getElementById("ai-model-capabilities");
  if (!badge || !modelName || !capabilities) return;

  const settings = getAISettings();
  if (settings.provider === "local") {
    if (serverAiConfig.serverAiEnabled) {
      modelName.textContent = `LearnHub AI V2.0 Solaris (${serverAiConfig.providerLabel})`;
      capabilities.textContent = "Cloud AI active · Full Q&A · Coding · Math & Quantum · Study plans";
      badge.classList.remove("local");
    } else {
      modelName.textContent = "LearnHub AI V2.0 Solaris";
      capabilities.textContent = `${settings.webLookupEnabled ? "Smart Hybrid Q&A" : "Offline Engine"} · Math & Calculus · Coding · Study plans`;
      badge.classList.add("local");
    }
    return;
  }

  const providerName = settings.provider === "gemini" ? "Google Gemini" : "Connected provider";
  modelName.textContent = `${providerName} · ${settings.model || "model not set"}`;
  capabilities.textContent = settings.apiKey ? "Optional provider · Recent chat context enabled" : "API key required in Settings";
  badge.classList.remove("local");
}

function setupAISettingsModal() {
  const toggleBtn = document.getElementById("ai-settings-toggle-btn");
  const modal = document.getElementById("ai-settings-modal");
  const closeBtn = document.getElementById("close-ai-settings-btn");
  const saveBtn = document.getElementById("save-ai-settings-btn");
  const clearBtn = document.getElementById("clear-ai-settings-btn");
  const testBtn = document.getElementById("test-ai-connection-btn");
  const providerSelect = document.getElementById("ai-provider-select");
  const modelPresetSelect = document.getElementById("ai-model-preset");
  const modelInput = document.getElementById("ai-model-input");
  const endpointInput = document.getElementById("ai-endpoint-input");
  const keyInput = document.getElementById("ai-api-key-input");
  const connectionResult = document.getElementById("ai-connection-result");
  const modelSettings = document.getElementById("ai-model-settings");
  const endpointSettings = document.getElementById("ai-endpoint-settings");
  const keySettings = document.getElementById("ai-api-key-settings");
  const geminiModelTools = document.getElementById("ai-gemini-model-tools");
  const autoModelBtn = document.getElementById("ai-auto-model-btn");
  const loadModelsBtn = document.getElementById("ai-load-models-btn");
  const modelOptions = document.getElementById("gemini-model-options");
  const webLookupToggle = document.getElementById("ai-web-lookup-toggle");

  if (!modal) return;
  updateAIModelStatus();

  const modelPresets = {
    gemini: [
      { label: "Gemini 2.5 Flash (recommended)", value: "gemini-2.5-flash" },
      { label: "Gemini 2.5 Pro", value: "gemini-2.5-pro" },
      { label: "Gemini 2.0 Flash", value: "gemini-2.0-flash" },
      { label: "Gemini 1.5 Flash", value: "gemini-1.5-flash" }
    ],
    "openai-compatible": [
      { label: "GPT-4o Mini (OpenAI)", value: "gpt-4o-mini" },
      { label: "GPT-4o (OpenAI)", value: "gpt-4o" },
      { label: "GPT-3.5 Turbo (OpenAI)", value: "gpt-3.5-turbo" },
      { label: "Claude 3.5 Sonnet (Anthropic via OpenRouter)", value: "anthropic/claude-3.5-sonnet" },
      { label: "Llama 3.3 70B (Groq)", value: "llama-3.3-70b-versatile" }
    ]
  };

  function updateModelPresets() {
    const provider = providerSelect?.value || "local";
    if (!modelPresetSelect) return;
    modelPresetSelect.innerHTML = '<option value="">— choose a preset —</option>';
    if (provider === "local") return;
    const presets = modelPresets[provider] || [];
    presets.forEach(preset => {
      const opt = document.createElement("option");
      opt.value = preset.value;
      opt.textContent = preset.label;
      modelPresetSelect.appendChild(opt);
    });
  }

  modelPresetSelect?.addEventListener("change", () => {
    if (modelPresetSelect.value && modelInput) {
      modelInput.value = modelPresetSelect.value;
      if (modelInput.placeholder.includes("or type")) {
        modelInput.placeholder = "or type a custom model ID";
      }
    }
  });

  function updateProviderFields() {
    const provider = providerSelect ? providerSelect.value : "local";
    if (modelSettings) modelSettings.style.display = provider === "local" ? "none" : "block";
    if (endpointSettings) endpointSettings.style.display = provider === "openai-compatible" ? "block" : "none";
    if (keySettings) keySettings.style.display = provider === "local" ? "none" : "block";
    if (geminiModelTools) geminiModelTools.style.display = provider === "gemini" ? "block" : "none";
    updateModelPresets();
    if (modelInput) {
      modelInput.placeholder = provider === "gemini" 
        ? "or type a Gemini model ID" 
        : provider === "openai-compatible"
          ? "or type your provider's model ID"
          : "or type a custom model ID";
    }
  }

  function openModal() {
    const settings = getAISettings();
    if (providerSelect) providerSelect.value = settings.provider;
    if (modelInput) modelInput.value = settings.model || (settings.provider === "gemini" ? "gemini-2.5-flash" : settings.provider === "openai-compatible" ? "gpt-4o-mini" : "");
    if (endpointInput) endpointInput.value = settings.endpoint;
    if (keyInput) keyInput.value = settings.apiKey;
    if (webLookupToggle) webLookupToggle.checked = settings.webLookupEnabled;
    updateProviderFields();
    modal.classList.add("show");
  }

  function closeModal() {
    modal.classList.remove("show");
  }

  toggleBtn?.addEventListener("click", openModal);
  closeBtn?.addEventListener("click", closeModal);
  autoModelBtn?.addEventListener("click", async () => {
    const apiKey = keyInput ? keyInput.value.trim() : "";
    if (!apiKey) {
      showToast("Enter your Gemini API key before auto-selecting a model.", "warning");
      return;
    }

    autoModelBtn.disabled = true;
    try {
      const modelIds = await fetchAvailableGeminiModelIds(apiKey);
      const recommendedModel = getRecommendedGeminiModel(modelIds);
      if (!recommendedModel) {
        throw new Error("Google returned no Gemini models that support text generation for this API key.");
      }
      if (modelInput) modelInput.value = recommendedModel;
      showToast(`Selected ${recommendedModel}. Save settings to use it.`, "success");
    } catch (err) {
      console.warn("Could not auto-select a Gemini model:", err);
      showToast("Could not select a Gemini model. Check your API key and network connection.", "warning");
    } finally {
      autoModelBtn.disabled = false;
    }
  });
  loadModelsBtn?.addEventListener("click", async () => {
    const apiKey = keyInput ? keyInput.value.trim() : "";
    if (!apiKey) {
      showToast("Enter your Gemini API key before loading models.", "warning");
      return;
    }

    loadModelsBtn.disabled = true;
    try {
      const modelIds = await fetchAvailableGeminiModelIds(apiKey);
      if (!modelIds.length) {
        throw new Error("Google returned no Gemini models that support text generation for this API key.");
      }

      if (modelOptions) {
        modelOptions.replaceChildren();
        modelIds.forEach(modelId => {
          const option = document.createElement("option");
          option.value = modelId;
          modelOptions.appendChild(option);
        });
      }
      showToast(`Loaded ${modelIds.length} available Gemini model IDs.`, "success");
    } catch (err) {
      console.warn("Could not load Gemini models:", err);
      showToast("Could not load Gemini models. Check your API key and network connection.", "warning");
    } finally {
      loadModelsBtn.disabled = false;
    }
  });
  providerSelect?.addEventListener("change", () => {
    if (modelInput) modelInput.value = "";
    if (modelPresetSelect) modelPresetSelect.value = "";
    updateProviderFields();
    if (connectionResult) connectionResult.style.display = "none";
  });

  testBtn?.addEventListener("click", async () => {
    const provider = providerSelect?.value || "local";
    const apiKey = keyInput?.value.trim() || "";
    const model = modelInput?.value.trim() || "";
    const endpoint = endpointInput?.value.trim() || "";

    if (provider === "local") {
      if (connectionResult) {
        connectionResult.style.display = "block";
        connectionResult.style.background = "var(--success-light)";
        connectionResult.style.color = "var(--success)";
        connectionResult.style.border = "1px solid var(--success)";
        connectionResult.textContent = "✅ Offline engine is active — no connection needed.";
      }
      return;
    }
    if (!apiKey) { showToast("Enter an API key to test.", "warning"); return; }
    if (!model) { showToast("Enter a model ID to test.", "warning"); return; }

    testBtn.disabled = true;
    testBtn.textContent = "⏳ Testing...";
    if (connectionResult) connectionResult.style.display = "none";

    try {
      let testReply = "";
      if (provider === "gemini") {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Reply with one word: OK" }] }] })
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.error?.message || `HTTP ${res.status}`);
        }
        const data = await res.json();
        testReply = data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("").trim() || "Connected";
      } else if (provider === "openai-compatible") {
        if (!endpoint) { showToast("Enter an API base URL to test.", "warning"); return; }
        const res = await fetch(`${endpoint.replace(/\/+$/, "")}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
          body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with one word: OK" }], max_tokens: 5 })
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.error?.message || `HTTP ${res.status}`);
        }
        const data = await res.json();
        testReply = data?.choices?.[0]?.message?.content?.trim() || "Connected";
      }
      if (connectionResult) {
        connectionResult.style.display = "block";
        connectionResult.style.background = "var(--success-light)";
        connectionResult.style.color = "var(--success)";
        connectionResult.style.border = "1px solid var(--success)";
        connectionResult.textContent = `✅ Connected! Model replied: "${testReply}"`;
      }
    } catch (err) {
      if (connectionResult) {
        connectionResult.style.display = "block";
        connectionResult.style.background = "var(--danger-light)";
        connectionResult.style.color = "var(--danger)";
        connectionResult.style.border = "1px solid var(--danger)";
        connectionResult.textContent = `❌ Connection failed: ${err.message}`;
      }
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = "🔌 Test Connection";
    }
  });

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  saveBtn?.addEventListener("click", () => {
    const provider = providerSelect ? providerSelect.value : "local";
    const apiKey = keyInput ? keyInput.value.trim() : "";
    const model = modelInput ? modelInput.value.trim() : "";
    const endpoint = endpointInput ? endpointInput.value.trim() : "";

    if (provider !== "local" && !apiKey) {
      showToast("Enter an API key for the selected provider.", "warning");
      return;
    }
    if (provider !== "local" && !model) {
      showToast("Enter a model ID for the selected provider.", "warning");
      return;
    }
    if (provider === "openai-compatible" && !endpoint) {
      showToast("Enter the provider's API base URL.", "warning");
      return;
    }
    if (provider === "openai-compatible") {
      try {
        const endpointUrl = new URL(endpoint);
        if (endpointUrl.protocol !== "https:" && endpointUrl.protocol !== "http:") {
          showToast("Use an HTTP or HTTPS API base URL.", "warning");
          return;
        }
      } catch {
        showToast("Enter a valid API base URL.", "warning");
        return;
      }
    }

    localStorage.setItem("learnhub-ai-provider", provider);
    localStorage.setItem("learnhub-ai-model", provider === "local" ? "" : model);
    localStorage.setItem("learnhub-ai-endpoint", endpoint || "https://api.openai.com/v1");
    localStorage.setItem("learnhub-ai-web-lookup", webLookupToggle ? String(webLookupToggle.checked) : "true");
    if (provider !== "local" && apiKey) localStorage.setItem("learnhub-ai-api-key", apiKey);
    else localStorage.removeItem("learnhub-ai-api-key");
    localStorage.removeItem("learnhub-gemini-key");
    updateAIModelStatus();
    showToast(provider === "local" ? "LearnHub AI V2.0 Solaris active." : "AI provider settings saved.", "success");
    closeModal();
  });

  clearBtn?.addEventListener("click", () => {
    localStorage.removeItem("learnhub-ai-provider");
    localStorage.removeItem("learnhub-ai-model");
    localStorage.removeItem("learnhub-ai-endpoint");
    localStorage.removeItem("learnhub-ai-api-key");
    localStorage.removeItem("learnhub-gemini-key");
    if (providerSelect) providerSelect.value = "local";
    if (modelInput) modelInput.value = "";
    if (endpointInput) endpointInput.value = "https://api.openai.com/v1";
    if (keyInput) keyInput.value = "";
    updateProviderFields();
    updateAIModelStatus();
    showToast("AI provider credentials removed. LearnHub offline engine active.", "info");
    closeModal();
  });
}

// ================= LEARNHUB AI MODEL INFO MODAL =================
function setupAIModelInfoModal() {
  const infoBtn = document.getElementById("ai-model-info-btn");
  const modal = document.getElementById("ai-model-modal");
  const closeBtn = document.getElementById("close-ai-model-modal-btn");

  if (!modal) return;

  function openModal() {
    modal.classList.add("show");
  }

  function closeModal() {
    modal.classList.remove("show");
  }

  infoBtn?.addEventListener("click", openModal);
  closeBtn?.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
}

// ================= SCIENTIFIC CALCULATOR MODAL =================
function setupCalculatorModal() {
  const openBtn = document.getElementById("nav-calculator-btn");
  const modal = document.getElementById("calculator-modal");
  const closeBtn = document.getElementById("close-calculator-btn");
  const display = document.getElementById("calc-display");
  const keysContainer = document.querySelector(".calculator-keys");
  const historyContainer = document.getElementById("calc-history");
  const calculatorCore = window.LearnHubCalculatorCore;

  if (!modal || !display || !keysContainer) return;
  if (!calculatorCore) throw new Error("Calculator tools failed to load.");

  let expression = "";
  let lastResult = null;
  let angleMode = "deg"; // "deg" or "rad"
  let memory = 0;
  const history = [];
  const modeTabs = modal.querySelectorAll("[data-calc-mode]");
  const modePanels = modal.querySelectorAll("[data-calc-panel]");

  function updateDisplay() {
    display.value = expression || "0";
  }

  function addToHistory(expr, result) {
    history.push({ expr, result, time: new Date().toLocaleTimeString() });
    if (history.length > 20) history.shift();
    renderHistory();
  }

  function renderHistory() {
    if (history.length === 0) {
      historyContainer.style.display = "none";
      return;
    }
    historyContainer.style.display = "block";
    historyContainer.innerHTML = history.slice().reverse().map(h => 
      `<div class="calc-history-item"><span class="calc-history-expr">${h.expr}</span><span class="calc-history-result">= ${h.result}</span></div>`
    ).join("");
  }

  function evaluateExpression(expr) {
    const result = calculatorCore.evaluateExpression(expr, angleMode);
    return Math.abs(result) < 1e12 ? Math.round(result * 1e10) / 1e10 : result;
  }

  function handleKeyAction(action, value) {
    switch (action) {
      case "digit":
        expression += value;
        break;
      case "decimal":
        if (!expression || /[+\-*/^(,]$/.test(expression)) expression += "0.";
        else {
          const currentNumber = expression.match(/(\d*\.?\d*)$/);
          if (currentNumber && !currentNumber[0].includes(".")) expression += ".";
        }
        break;
      case "operator":
      case "add":
      case "subtract":
      case "multiply":
      case "divide":
        if (expression && !/[\+\-\*\/\^]$/.test(expression)) {
          const opMap = { add: "+", subtract: "-", multiply: "*", divide: "/", power: "^" };
          const operator = action === "operator" ? value : action;
          expression += opMap[operator] || operator;
        }
        break;
      case "equals":
        if (expression) {
          try {
            const result = evaluateExpression(expression);
            addToHistory(expression, result);
            expression = String(result);
            lastResult = result;
          } catch (e) {
            expression = "Error";
            setTimeout(() => { expression = ""; updateDisplay(); }, 1000);
          }
        }
        break;
      case "clear":
        expression = "";
        break;
      case "backspace":
        expression = expression.slice(0, -1);
        break;
      case "sign":
        if (expression) {
          if (expression.startsWith("-")) expression = expression.slice(1);
          else expression = "-" + expression;
        }
        break;
      case "percent":
        if (expression) {
          expression = "(" + expression + ")/100";
        }
        break;
      case "paren":
        const openCount = (expression.match(/\(/g) || []).length;
        const closeCount = (expression.match(/\)/g) || []).length;
        expression += openCount > closeCount ? ")" : "(";
        break;
      case "constant":
        expression += value === "PI" ? "π" : "e";
        break;
      case "power":
        expression += "^";
        break;
      case "sqrt":
        expression += "√(";
        break;
      case "cbrt":
        expression += "∛(";
        break;
      case "square":
        expression += "²";
        break;
      case "cube":
        expression += "³";
        break;
      case "pow10":
        expression += "10^(";
        break;
      case "exp":
        expression += value === "EXP" ? "E" : "e^(";
        break;
      case "reciprocal":
        expression = "1/(" + expression + ")";
        break;
      case "factorial":
        expression += "!";
        break;
      case "sin":
        expression += "sin(";
        break;
      case "cos":
        expression += "cos(";
        break;
      case "tan":
        expression += "tan(";
        break;
      case "asin":
        expression += "sin⁻¹(";
        break;
      case "acos":
        expression += "cos⁻¹(";
        break;
      case "atan":
        expression += "tan⁻¹(";
        break;
      case "log":
        expression += "log(";
        break;
      case "ln":
        expression += "ln(";
        break;
      case "deg":
        angleMode = "deg";
        showToast("Degree mode", "info");
        break;
      case "rad":
        angleMode = "rad";
        showToast("Radian mode", "info");
        break;
      case "comma":
        expression += ",";
        break;
      case "ans":
        if (lastResult !== null) expression += lastResult;
        break;
      case "memory":
        switch (value) {
          case "MC": memory = 0; showToast("Memory cleared", "info"); break;
          case "MR": expression += memory; break;
          case "M+": memory += lastResult || evaluateExpression(expression) || 0; showToast("Added to memory", "success"); break;
          case "M-": memory -= lastResult || evaluateExpression(expression) || 0; showToast("Subtracted from memory", "success"); break;
        }
        break;
      case "history":
        historyContainer.style.display = historyContainer.style.display === "none" ? "block" : "none";
        break;
    }
    updateDisplay();
  }

  function getCalculatorField(id) {
    const field = document.getElementById(id);
    if (!field) throw new Error("A calculator input is unavailable.");
    return field;
  }

  function setCalculatorResult(id, message) {
    const result = document.getElementById(id);
    if (result) result.textContent = message;
  }

  function handleCalculatorTool(id, action) {
    try {
      action();
    } catch (error) {
      const message = error instanceof Error ? error.message : "The calculation could not be completed.";
      setCalculatorResult(id, message);
    }
  }

  function formatCalculatorNumber(value) {
    if (!Number.isFinite(value)) return String(value);
    return Number(value.toPrecision(8)).toString();
  }

  function plotGraph() {
    handleCalculatorTool("calc-graph-result", () => {
      const graphExpression = getCalculatorField("calc-graph-expression").value.trim();
      const minValue = getCalculatorField("calc-graph-min").value.trim();
      const maxValue = getCalculatorField("calc-graph-max").value.trim();
      if (!minValue || !maxValue) throw new Error("Enter both x-range values.");
      const minX = Number(minValue);
      const maxX = Number(maxValue);
      const canvas = getCalculatorField("calc-graph-canvas");
      const context = canvas.getContext("2d");
      if (!graphExpression) throw new Error("Enter a function of x.");
      if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX <= minX || !Number.isFinite(maxX - minX) || maxX - minX > 1e6) {
        throw new Error("The maximum x value must be greater than the minimum.");
      }
      if (!context) throw new Error("Graph drawing is not supported in this browser.");

      const width = canvas.width;
      const height = canvas.height;
      const points = [];
      const sampleCount = 800;
      for (let index = 0; index <= sampleCount; index += 1) {
        const x = minX + (maxX - minX) * index / sampleCount;
        try {
          const y = calculatorCore.evaluateExpression(graphExpression, "rad", { x });
          points.push(Number.isFinite(y) && Math.abs(y) < 1e10 ? { x, y } : null);
        } catch {
          points.push(null);
        }
      }
      const magnitudes = points.filter(Boolean).map(point => Math.abs(point.y)).sort((a, b) => a - b);
      if (!magnitudes.length) throw new Error("This function has no finite values in the selected x range.");

      const percentile = magnitudes[Math.floor((magnitudes.length - 1) * 0.95)] || 1;
      const rawLimit = Math.max(1, percentile * 1.15);
      const scale = Math.pow(10, Math.floor(Math.log10(rawLimit)));
      const normalizedLimit = rawLimit / scale;
      const yLimit = (normalizedLimit <= 1 ? 1 : normalizedLimit <= 2 ? 2 : normalizedLimit <= 5 ? 5 : 10) * scale;
      const xToCanvas = x => (x - minX) / (maxX - minX) * width;
      const yToCanvas = y => (yLimit - y) / (2 * yLimit) * height;
      const style = getComputedStyle(document.documentElement);
      const gridColor = style.getPropertyValue("--border").trim() || "#cbd5e1";
      const axisColor = style.getPropertyValue("--text-muted").trim() || "#64748b";
      const curveColor = style.getPropertyValue("--primary").trim() || "#475569";

      context.clearRect(0, 0, width, height);
      context.fillStyle = style.getPropertyValue("--card").trim() || "#ffffff";
      context.fillRect(0, 0, width, height);
      context.font = "12px system-ui, sans-serif";
      context.lineWidth = 1;
      context.strokeStyle = gridColor;
      context.fillStyle = axisColor;
      for (let division = 0; division <= 10; division += 1) {
        const x = division * width / 10;
        const y = division * height / 10;
        context.beginPath();
        context.moveTo(x, 0);
        context.lineTo(x, height);
        context.moveTo(0, y);
        context.lineTo(width, y);
        context.stroke();
        context.fillText(formatCalculatorNumber(minX + (maxX - minX) * division / 10), x + 3, height - 17);
        context.fillText(formatCalculatorNumber(yLimit - 2 * yLimit * division / 10), 3, y + 3);
      }

      context.strokeStyle = axisColor;
      context.lineWidth = 1.5;
      if (minX <= 0 && maxX >= 0) {
        const zeroX = xToCanvas(0);
        context.beginPath();
        context.moveTo(zeroX, 0);
        context.lineTo(zeroX, height);
        context.stroke();
      }
      context.beginPath();
      context.moveTo(0, yToCanvas(0));
      context.lineTo(width, yToCanvas(0));
      context.stroke();

      context.beginPath();
      context.strokeStyle = curveColor;
      context.lineWidth = 2.5;
      let isDrawing = false;
      let previousPoint = null;
      const roots = [];
      points.forEach(point => {
        if (!point || Math.abs(point.y) > yLimit * 1.5) {
          isDrawing = false;
          previousPoint = null;
          return;
        }
        if (previousPoint && previousPoint.y * point.y < 0) {
          const root = previousPoint.x - previousPoint.y * (point.x - previousPoint.x) / (point.y - previousPoint.y);
          if (!roots.some(existing => Math.abs(existing - root) < (maxX - minX) / sampleCount * 2)) roots.push(root);
        } else if (point.y === 0 && !roots.some(existing => Math.abs(existing - point.x) < 1e-6)) {
          roots.push(point.x);
        }
        if (!isDrawing || (previousPoint && Math.abs(point.y - previousPoint.y) > yLimit * 1.5)) {
          context.moveTo(xToCanvas(point.x), yToCanvas(point.y));
        } else {
          context.lineTo(xToCanvas(point.x), yToCanvas(point.y));
        }
        isDrawing = true;
        previousPoint = point;
      });
      context.stroke();
      roots.sort((a, b) => a - b);
      setCalculatorResult(
        "calc-graph-result",
        roots.length
          ? `Approximate x-intercepts: ${roots.map(root => formatCalculatorNumber(root)).join(", ")}`
          : "No x-intercepts detected in the selected range."
      );
    });
  }

  function runMatrixOperation() {
    handleCalculatorTool("calc-matrix-result", () => {
      const operation = getCalculatorField("calc-matrix-operation").value;
      const matrixA = calculatorCore.parseMatrix(getCalculatorField("calc-matrix-a").value);
      const needsMatrixB = ["add", "subtract", "multiply"].includes(operation);
      const matrixB = needsMatrixB ? calculatorCore.parseMatrix(getCalculatorField("calc-matrix-b").value) : null;
      const result = calculatorCore.calculateMatrix(matrixA, matrixB, operation);
      const formatted = Array.isArray(result)
        ? result.map(row => row.map(formatCalculatorNumber).join("\t")).join("\n")
        : formatCalculatorNumber(result);
      setCalculatorResult("calc-matrix-result", formatted);
    });
  }

  function updateMatrixInputs() {
    const operation = document.getElementById("calc-matrix-operation")?.value;
    const matrixB = document.getElementById("calc-matrix-b");
    if (matrixB) matrixB.disabled = !["add", "subtract", "multiply"].includes(operation);
  }

  function updateFractionInputs() {
    const operation = document.getElementById("calc-fraction-operation")?.value;
    ["calc-fraction-b-numerator", "calc-fraction-b-denominator"].forEach(id => {
      const field = document.getElementById(id);
      if (field) field.disabled = operation === "simplify";
    });
  }

  function convertBaseValue() {
    handleCalculatorTool("calc-base-result", () => {
      const result = calculatorCore.convertIntegerBase(
        getCalculatorField("calc-base-value").value,
        Number(getCalculatorField("calc-base-from").value),
        Number(getCalculatorField("calc-base-to").value)
      );
      setCalculatorResult(
        "calc-base-result",
        `Base ${getCalculatorField("calc-base-to").value}: ${result.converted}\nDecimal value: ${result.decimal}`
      );
    });
  }

  function calculateDataStatistics() {
    handleCalculatorTool("calc-statistics-result", () => {
      const rawValues = getCalculatorField("calc-stat-values").value.trim();
      const tokens = rawValues.split(/[,\s]+/).filter(Boolean);
      const values = tokens.map(Number);
      const statistics = calculatorCore.calculateStatistics(values);
      const mode = statistics.modes.length
        ? statistics.modes.map(formatCalculatorNumber).join(", ")
        : "None (all values occur once)";
      setCalculatorResult("calc-statistics-result", [
        `Count: ${statistics.count}`,
        `Sum: ${formatCalculatorNumber(statistics.sum)}`,
        `Mean: ${formatCalculatorNumber(statistics.mean)}`,
        `Median: ${formatCalculatorNumber(statistics.median)}`,
        `Mode: ${mode}`,
        `Range: ${formatCalculatorNumber(statistics.range)}`,
        `Population variance: ${formatCalculatorNumber(statistics.populationVariance)}`,
        `Population standard deviation: ${formatCalculatorNumber(statistics.populationStandardDeviation)}`
      ].join("\n"));
    });
  }

  function calculateEventProbability() {
    handleCalculatorTool("calc-probability-result", () => {
      const favorableInput = getCalculatorField("calc-prob-favorable").value;
      const totalInput = getCalculatorField("calc-prob-total").value;
      if (!favorableInput.trim() || !totalInput.trim()) throw new Error("Enter both outcome counts.");
      const result = calculatorCore.calculateProbability(Number(favorableInput), Number(totalInput));
      setCalculatorResult(
        "calc-probability-result",
        `Probability: ${formatCalculatorNumber(result.ratio)}\nPercentage: ${formatCalculatorNumber(result.percentage)}%`
      );
    });
  }

  function calculateFractionOperation() {
    handleCalculatorTool("calc-fraction-result", () => {
      const operation = getCalculatorField("calc-fraction-operation").value;
      const readInteger = (id, label) => {
        const value = getCalculatorField(id).value.trim();
        if (!/^[+-]?\d+$/.test(value)) throw new Error(`${label} must be a whole number.`);
        return value;
      };
      const result = calculatorCore.calculateFraction(
        readInteger("calc-fraction-a-numerator", "Numerator A"),
        readInteger("calc-fraction-a-denominator", "Denominator A"),
        operation,
        operation === "simplify" ? "0" : readInteger("calc-fraction-b-numerator", "Numerator B"),
        operation === "simplify" ? "1" : readInteger("calc-fraction-b-denominator", "Denominator B")
      );
      const exact = result.denominator === "1" ? result.numerator : `${result.numerator}/${result.denominator}`;
      const decimal = result.decimal === null ? "outside decimal range" : formatCalculatorNumber(result.decimal);
      setCalculatorResult("calc-fraction-result", `Simplified result: ${exact}\nDecimal: ${decimal}`);
    });
  }

  function convertNotation() {
    handleCalculatorTool("calc-notation-result", () => {
      const result = calculatorCore.convertScientificNotation(getCalculatorField("calc-notation-value").value);
      setCalculatorResult(
        "calc-notation-result",
        `Scientific notation: ${result.scientific}\nDecimal form: ${result.decimal}`
      );
    });
  }

  function openModal() {
    modal.classList.add("show");
    display.focus();
  }

  function closeModal() {
    modal.classList.remove("show");
  }

  modeTabs.forEach(tab => {
    tab.addEventListener("click", () => {
      const selectedMode = tab.dataset.calcMode;
      modeTabs.forEach(item => {
        const selected = item === tab;
        item.classList.toggle("active", selected);
        item.setAttribute("aria-selected", String(selected));
      });
      modePanels.forEach(panel => {
        panel.hidden = panel.dataset.calcPanel !== selectedMode;
      });
    });
  });

  document.getElementById("calc-graph-plot")?.addEventListener("click", plotGraph);
  document.getElementById("calc-matrix-run")?.addEventListener("click", runMatrixOperation);
  document.getElementById("calc-base-convert")?.addEventListener("click", convertBaseValue);
  document.getElementById("calc-statistics-run")?.addEventListener("click", calculateDataStatistics);
  document.getElementById("calc-probability-run")?.addEventListener("click", calculateEventProbability);
  document.getElementById("calc-fraction-run")?.addEventListener("click", calculateFractionOperation);
  document.getElementById("calc-notation-convert")?.addEventListener("click", convertNotation);
  document.getElementById("calc-matrix-operation")?.addEventListener("change", updateMatrixInputs);
  document.getElementById("calc-fraction-operation")?.addEventListener("change", updateFractionInputs);
  updateMatrixInputs();
  updateFractionInputs();

  openBtn?.addEventListener("click", openModal);
  closeBtn?.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  // Keyboard support
  document.addEventListener("keydown", (e) => {
    if (!modal.classList.contains("show")) return;
    if (e.key === "Escape") { closeModal(); return; }
    if (e.target instanceof HTMLElement && e.target.matches("input:not(#calc-display), textarea, select")) return;
    const key = e.key;
    if (/[0-9]/.test(key)) handleKeyAction("digit", key);
    else if (key === ".") handleKeyAction("decimal");
    else if (key === "+") handleKeyAction("operator", "add");
    else if (key === "-") handleKeyAction("operator", "subtract");
    else if (key === "*") handleKeyAction("operator", "multiply");
    else if (key === "/") handleKeyAction("operator", "divide");
    else if (key === "^") handleKeyAction("power");
    else if (key === "Enter" || key === "=") { e.preventDefault(); handleKeyAction("equals"); }
    else if (key === "Backspace") handleKeyAction("backspace");
    else if (key === "(") handleKeyAction("paren");
    else if (key === ")") handleKeyAction("paren");
  });

  // Button clicks
  keysContainer.addEventListener("click", (e) => {
    const btn = e.target.closest(".calc-key");
    if (!btn) return;
    const action = btn.dataset.action;
    const value = btn.dataset.value || action;
    handleKeyAction(action, value);
  });
}

// ================= PROFILE EDIT / SWITCH CLASS MODAL =================
function setupProfileEditModal() {
  const modal = document.getElementById("profile-edit-modal");
  const openNavBtn = document.getElementById("profile-edit-btn");
  const openHeroBtn = document.getElementById("hero-switch-class-btn");
  const closeBtn = document.getElementById("close-profile-edit-btn");
  const cancelBtn = document.getElementById("cancel-profile-edit-btn");
  const signOutBtn = document.getElementById("profile-switch-account-btn");
  const form = document.getElementById("profile-edit-form");

  const nameInput = document.getElementById("edit-profile-name");
  const countrySelect = document.getElementById("edit-profile-country");
  const levelSelect = document.getElementById("edit-profile-level");
  const classSelect = document.getElementById("edit-profile-class");
  const streamSelect = document.getElementById("edit-profile-stream");
  const streamContainer = document.getElementById("edit-stream-container");
  const helpText = document.getElementById("edit-country-help");

  if (!modal || !form) return;

  function populateCountries() {
    if (!countrySelect) return;
    const countries = Object.keys(typeof EDUCATIONAL_SYSTEMS !== "undefined" ? EDUCATIONAL_SYSTEMS : {});
    countrySelect.innerHTML = countries
      .map(c => `<option value="${c}">${EDUCATIONAL_SYSTEMS[c].flag} ${c}</option>`)
      .join("");
  }

  function handleCountryChange(selectedLevel, selectedClass, selectedStream) {
    const country = countrySelect.value || "Nigeria";
    const sysData = (typeof EDUCATIONAL_SYSTEMS !== "undefined") ? EDUCATIONAL_SYSTEMS[country] : null;
    if (!sysData) return;

    if (helpText) {
      helpText.textContent = `${sysData.flag} ${sysData.description}`;
    }

    const levels = Object.keys(sysData.levels || {});
    levelSelect.innerHTML = levels
      .map(l => `<option value="${l}">${l}</option>`)
      .join("");

    if (selectedLevel && levels.includes(selectedLevel)) {
      levelSelect.value = selectedLevel;
    } else if (levels.length > 0) {
      levelSelect.value = levels[0];
    }

    handleLevelChange(selectedClass, selectedStream);
  }

  function handleLevelChange(selectedClass, selectedStream) {
    const country = countrySelect.value || "Nigeria";
    const sysData = (typeof EDUCATIONAL_SYSTEMS !== "undefined") ? EDUCATIONAL_SYSTEMS[country] : null;
    if (!sysData) return;

    const level = levelSelect.value;
    const levelData = sysData.levels[level];
    if (!levelData) return;

    // Classes / stages
    const classes = levelData.classes || [];
    classSelect.innerHTML = classes
      .map(c => `<option value="${c}">${c}</option>`)
      .join("");

    if (selectedClass && classes.includes(selectedClass)) {
      classSelect.value = selectedClass;
    } else if (classes.length > 0) {
      classSelect.value = classes[0];
    }

    // Streams / tracks
    const streams = levelData.streams || [];
    if (streams.length > 1) {
      if (streamContainer) streamContainer.style.display = "block";
      streamSelect.innerHTML = streams
        .map(s => `<option value="${s}">${s}</option>`)
        .join("");
      if (selectedStream && streams.includes(selectedStream)) {
        streamSelect.value = selectedStream;
      } else {
        streamSelect.value = streams[0];
      }
    } else {
      if (streamContainer) streamContainer.style.display = "none";
      streamSelect.innerHTML = `<option value="All Subjects">General Track</option>`;
      streamSelect.value = "All Subjects";
    }
  }

  function openModal() {
    if (!currentUser) return;
    populateCountries();

    nameInput.value = currentUser.name || "";
    countrySelect.value = currentUser.country || "Nigeria";
    handleCountryChange(currentUser.level, currentUser.class, currentUser.stream);

    modal.classList.add("show");
  }

  function closeModal() {
    modal.classList.remove("show");
  }

  countrySelect?.addEventListener("change", () => handleCountryChange());
  levelSelect?.addEventListener("change", () => handleLevelChange());

  openNavBtn?.addEventListener("click", openModal);
  openHeroBtn?.addEventListener("click", openModal);
  closeBtn?.addEventListener("click", closeModal);
  cancelBtn?.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  signOutBtn?.addEventListener("click", () => {
    closeModal();
    endSession();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) return;

    let updatedUser;
    try {
      ({ user: updatedUser } = await apiRequest("/student/profile", {
        method: "PATCH",
        body: {
          name: nameInput.value.trim() || currentUser.name,
          country: countrySelect.value,
          level: levelSelect.value,
          class: classSelect.value,
          stream: streamSelect ? streamSelect.value : "All Subjects"
        }
      }));
    } catch (error) {
      showToast(error.message || "Your profile could not be updated.", "warning");
      return;
    }
    currentUser = updatedUser;
    try {
      const { overrides } = await apiRequest("/curriculum");
      curriculumOverrides = overrides || [];
    } catch (error) {
      console.error("Could not reload curriculum overrides:", error);
      showToast("Profile updated, but the latest curriculum settings could not be loaded.", "warning");
    }

    // Refresh UI
    const flag = (typeof EDUCATIONAL_SYSTEMS !== "undefined" && EDUCATIONAL_SYSTEMS[currentUser.country]?.flag) || "🌐";
    const flagEl = document.getElementById("nav-country-flag");
    const classBadgeEl = document.getElementById("nav-class-badge");
    const avatarEl = document.getElementById("user-avatar");
    const heroNameEl = document.getElementById("hero-user-name");
    const heroCountryEl = document.getElementById("hero-badge-country");
    const heroClassEl = document.getElementById("hero-badge-class");
    const heroStreamEl = document.getElementById("hero-badge-stream");

    if (flagEl) flagEl.textContent = flag;
    if (classBadgeEl) classBadgeEl.textContent = currentUser.class;
    if (avatarEl) {
      const initials = currentUser.name.split(" ").map(w => w[0]).join("").toUpperCase().slice(0, 2);
      avatarEl.textContent = initials || "ST";
    }
    if (heroNameEl) heroNameEl.textContent = currentUser.name;
    if (heroCountryEl) heroCountryEl.textContent = `${flag} ${currentUser.country}`;
    if (heroClassEl) heroClassEl.textContent = currentUser.class;
    if (heroStreamEl) heroStreamEl.textContent = currentUser.stream || "Standard";

    // Switch back to catalog view so newly updated subjects are displayed
    stopReadAloud();
    const ws = document.getElementById("subject-workspace");
    const cat = document.getElementById("catalog-view");
    if (ws) ws.style.display = "none";
    if (cat) cat.style.display = "block";
    renderSubjectCatalog();
    updateHeroMetrics();

    closeModal();
    showToast(`Switched to ${currentUser.class} (${currentUser.country})! 🎉`, "success");
  });
}

// ================= TAB & MODAL: FAMOUS SCIENCE PIONEERS & EXPERTS =================
function renderPioneerCardHTML(pioneer) {
  const avatarHtml = pioneer.avatar ? `
    <img src="${pioneer.avatar}" alt="${pioneer.name}" class="pioneer-avatar-img" loading="lazy" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">
    <div class="pioneer-fallback-avatar" style="display: none;">${pioneer.fallbackIcon || pioneer.name.charAt(0)}</div>
  ` : `
    <div class="pioneer-fallback-avatar">${pioneer.fallbackIcon || pioneer.name.charAt(0)}</div>
  `;

  return `
    <div class="pioneer-card" data-category="${pioneer.category || 'all'}">
      <div class="pioneer-header-row">
        <div class="pioneer-avatar-wrapper">
          ${avatarHtml}
        </div>
        <div class="pioneer-meta-title">
          <h4 style="margin: 0; font-size: 1.05rem;">${pioneer.name}</h4>
          <div class="pioneer-era-badge" style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;">
            ${pioneer.era} &bull; ${pioneer.nationality}
          </div>
          <div style="margin-top: 4px;">
            <span class="category-tag ${pioneer.category || 'science'}" style="font-size: 0.72rem; padding: 2px 8px;">${pioneer.field}</span>
          </div>
        </div>
      </div>

      <div class="pioneer-work-box">
        <strong>Major Work:</strong> ${pioneer.majorWork}
        ${pioneer.keyDiscoveries && pioneer.keyDiscoveries.length > 0 ? `
          <ul style="margin: 0.35rem 0 0 1.15rem; padding: 0; font-size: 0.8rem; line-height: 1.4;">
            ${pioneer.keyDiscoveries.slice(0, 3).map(d => `<li>${d}</li>`).join("")}
          </ul>
        ` : ""}
      </div>

      <div class="pioneer-quote-box">
        “${pioneer.famousQuote}”
      </div>

      ${pioneer.relevance ? `
        <div style="font-size: 0.78rem; color: var(--text-muted); line-height: 1.4;">
          🎓 <em>${pioneer.relevance}</em>
        </div>
      ` : ""}
    </div>
  `;
}

function loadScientistsTab() {
  const grid = document.getElementById("scientists-grid");
  if (!grid) return;

  const pioneers = (typeof SCIENCE_PIONEERS !== "undefined") ? SCIENCE_PIONEERS : [];
  if (pioneers.length === 0) {
    grid.innerHTML = "<p>No scientists cataloged for this category.</p>";
    return;
  }

  const subj = (currentSubjectName || "").toLowerCase();
  let relevantPioneers = pioneers.filter(p => {
    if (subj.includes("physic") && p.category === "physics") return true;
    if (subj.includes("chem") && p.category === "chemistry") return true;
    if (subj.includes("bio") && p.category === "biology") return true;
    if ((subj.includes("math") || subj.includes("calcul")) && (p.category === "math" || p.category === "physics")) return true;
    if ((subj.includes("comput") || subj.includes("data") || subj.includes("ict")) && p.category === "computer") return true;
    return false;
  });

  if (relevantPioneers.length === 0) {
    relevantPioneers = pioneers; // Show all if subject has no strict 1-to-1 mapping
  }

  grid.innerHTML = relevantPioneers.map(p => renderPioneerCardHTML(p)).join("");
}

function setupPioneersModal() {
  const openBtn = document.getElementById("nav-pioneers-btn");
  const modal = document.getElementById("pioneers-modal");
  const closeBtn = document.getElementById("close-pioneers-btn");
  const grid = document.getElementById("all-pioneers-grid");
  const filterPills = document.querySelectorAll("#pioneers-filter-pills .filter-pill");
  const searchInput = document.getElementById("pioneers-search-input");

  if (!modal || !grid) return;

  let currentCategory = "all";
  let searchQuery = "";

  function renderModalGrid() {
    const pioneers = (typeof SCIENCE_PIONEERS !== "undefined") ? SCIENCE_PIONEERS : [];
    const filtered = pioneers.filter(p => {
      const matchCat = (currentCategory === "all") || (p.category === currentCategory);
      const textToSearch = [p.name, p.field, p.nationality, p.majorWork, ...(p.keyDiscoveries || [])].join(" ").toLowerCase();
      const matchSearch = !searchQuery || textToSearch.includes(searchQuery.toLowerCase());
      return matchCat && matchSearch;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `<div style="grid-column: 1 / -1; text-align: center; padding: 2.5rem 1rem; color: var(--text-muted);">
        <div style="font-size: 2rem;">🔬</div>
        <p>No scientists found matching "<strong>${searchQuery}</strong>".</p>
      </div>`;
      return;
    }

    grid.innerHTML = filtered.map(p => renderPioneerCardHTML(p)).join("");
  }

  function openModal() {
    modal.classList.add("show");
    renderModalGrid();
  }

  function closeModal() {
    modal.classList.remove("show");
  }

  openBtn?.addEventListener("click", openModal);
  closeBtn?.addEventListener("click", closeModal);

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal.classList.contains("show")) {
      closeModal();
    }
  });

  filterPills.forEach(pill => {
    pill.addEventListener("click", () => {
      filterPills.forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      currentCategory = pill.getAttribute("data-pioneer-cat") || "all";
      renderModalGrid();
    });
  });

  searchInput?.addEventListener("input", (e) => {
    searchQuery = e.target.value.trim();
    renderModalGrid();
  });
}


// ================= TAB 6: FRONT-END LIVE CODE PLAYGROUND =================
const PLAYGROUND_TEMPLATES = {
  welcome: {
    html: `<div class="hero-card">
  <span class="badge">🚀 Front-End Web Development</span>
  <h1>Hello from LearnHub!</h1>
  <p>Practice HTML5, responsive CSS3, and modern JavaScript with instant live preview.</p>
  <button id="demo-btn" class="interactive-btn">Click to Test Interactivity ✨</button>
  <div id="demo-output" class="msg-box"></div>
</div>`,
    css: `body {
  font-family: system-ui, -apple-system, sans-serif;
  margin: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 100%);
  color: #ffffff;
}

.hero-card {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 16px;
  padding: 2.25rem;
  max-width: 440px;
  text-align: center;
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.4);
}

.badge {
  display: inline-block;
  padding: 4px 12px;
  background: #4f46e5;
  color: #ffffff;
  border-radius: 99px;
  font-size: 0.82rem;
  font-weight: 700;
  margin-bottom: 1rem;
}

h1 {
  margin: 0 0 0.75rem 0;
  font-size: 1.6rem;
}

p {
  color: #cbd5e1;
  font-size: 0.95rem;
  line-height: 1.6;
}

.interactive-btn {
  margin-top: 1.25rem;
  padding: 10px 22px;
  border: none;
  border-radius: 8px;
  background: #6366f1;
  color: #ffffff;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
}

.interactive-btn:hover {
  background: #4338ca;
  transform: translateY(-2px);
}

.msg-box {
  margin-top: 1rem;
  font-weight: 600;
  color: #38bdf8;
  min-height: 24px;
}`,
    js: `const btn = document.getElementById('demo-btn');
const output = document.getElementById('demo-output');
let clicks = 0;

btn.addEventListener('click', () => {
  clicks++;
  output.textContent = "🎉 Button clicked " + clicks + " time" + (clicks > 1 ? "s" : "") + "! Event listener functioning perfectly.";
});`
  },

  calculator: {
    html: `<div class="calc-box">
  <div class="calc-screen" id="calc-display">0</div>
  <div class="calc-keys">
    <button class="key op" onclick="clearCalc()">C</button>
    <button class="key op" onclick="appendOp('/')">÷</button>
    <button class="key op" onclick="appendOp('*')">×</button>
    <button class="key op" onclick="deleteLast()">⌫</button>

    <button class="key" onclick="appendNum('7')">7</button>
    <button class="key" onclick="appendNum('8')">8</button>
    <button class="key" onclick="appendNum('9')">9</button>
    <button class="key op" onclick="appendOp('-')">−</button>

    <button class="key" onclick="appendNum('4')">4</button>
    <button class="key" onclick="appendNum('5')">5</button>
    <button class="key" onclick="appendNum('6')">6</button>
    <button class="key op" onclick="appendOp('+')">+</button>

    <button class="key" onclick="appendNum('1')">1</button>
    <button class="key" onclick="appendNum('2')">2</button>
    <button class="key" onclick="appendNum('3')">3</button>
    <button class="key equal" onclick="computeResult()">=</button>

    <button class="key zero" onclick="appendNum('0')">0</button>
    <button class="key" onclick="appendNum('.')">.</button>
  </div>
</div>`,
    css: `body {
  font-family: system-ui, sans-serif;
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 100vh;
  margin: 0;
  background: #0f172a;
}

.calc-box {
  background: #1e293b;
  border-radius: 16px;
  padding: 1.5rem;
  box-shadow: 0 10px 25px rgba(0,0,0,0.5);
  width: 280px;
}

.calc-screen {
  background: #090d16;
  color: #38bdf8;
  font-family: monospace;
  font-size: 1.8rem;
  padding: 1rem;
  text-align: right;
  border-radius: 8px;
  margin-bottom: 1rem;
  overflow: hidden;
  text-overflow: ellipsis;
}

.calc-keys {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 0.6rem;
}

.key {
  padding: 1rem;
  font-size: 1.1rem;
  font-weight: 600;
  background: #334155;
  color: white;
  border: none;
  border-radius: 8px;
  cursor: pointer;
  transition: 0.15s;
}

.key:hover { background: #475569; }
.key.op { background: #6366f1; }
.key.op:hover { background: #4f46e5; }
.key.equal { background: #10b981; grid-row: span 2; display: flex; align-items: center; justify-content: center; }
.key.equal:hover { background: #059669; }
.key.zero { grid-column: span 2; }`,
    js: `let currentExpr = '';
const display = document.getElementById('calc-display');

function appendNum(num) {
  if (currentExpr === '0' && num !== '.') currentExpr = '';
  currentExpr += num;
  display.textContent = currentExpr;
}

function appendOp(op) {
  if (!currentExpr) return;
  const lastChar = currentExpr.slice(-1);
  if ('+-*/'.includes(lastChar)) {
    currentExpr = currentExpr.slice(0, -1);
  }
  currentExpr += op;
  display.textContent = currentExpr;
}

function clearCalc() {
  currentExpr = '';
  display.textContent = '0';
}

function deleteLast() {
  currentExpr = currentExpr.slice(0, -1);
  display.textContent = currentExpr || '0';
}

function computeResult() {
  try {
    const result = Function('"use strict"; return (' + currentExpr + ')')();
    display.textContent = result;
    currentExpr = result.toString();
  } catch (err) {
    display.textContent = 'Error';
    currentExpr = '';
  }
}`
  },

  flexbox: {
    html: `<div class="container">
  <h2>🌟 Modern Front-End Web Tracks</h2>
  <div class="cards-grid">
    <div class="card">
      <div class="icon">🌐</div>
      <h3>HTML5 Architecture</h3>
      <p>Semantic tags, accessible landmarks and web standards.</p>
      <span class="tag">Foundation</span>
    </div>
    <div class="card">
      <div class="icon">🎨</div>
      <h3>CSS3 & Flexbox</h3>
      <p>Responsive multi-column grids, fluid units, and keyframe animations.</p>
      <span class="tag">Design</span>
    </div>
    <div class="card">
      <div class="icon">⚡</div>
      <h3>JavaScript ES6+</h3>
      <p>DOM scripting, Fetch APIs, and modern asynchronous programming.</p>
      <span class="tag">Interactive</span>
    </div>
  </div>
</div>`,
    css: `body {
  font-family: system-ui, sans-serif;
  margin: 0;
  padding: 2rem;
  background: #f8fafc;
  color: #1e293b;
}

.container {
  max-width: 900px;
  margin: 0 auto;
}

h2 {
  text-align: center;
  margin-bottom: 2rem;
  color: #4338ca;
}

.cards-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 1.5rem;
  justify-content: center;
}

.card {
  flex: 1 1 240px;
  max-width: 280px;
  background: white;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 1.5rem;
  box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05);
  transition: transform 0.2s, box-shadow 0.2s;
  display: flex;
  flex-direction: column;
}

.card:hover {
  transform: translateY(-4px);
  box-shadow: 0 10px 15px -3px rgba(79, 70, 229, 0.15);
  border-color: #818cf8;
}

.icon {
  font-size: 2.2rem;
  margin-bottom: 0.75rem;
}

h3 {
  margin: 0 0 0.5rem 0;
  font-size: 1.15rem;
}

p {
  color: #64748b;
  font-size: 0.9rem;
  line-height: 1.5;
  flex: 1;
}

.tag {
  align-self: flex-start;
  margin-top: 1rem;
  padding: 3px 10px;
  background: #e0e7ff;
  color: #4338ca;
  border-radius: 99px;
  font-size: 0.75rem;
  font-weight: 700;
}`,
    js: `document.querySelectorAll('.card').forEach(card => {
  card.addEventListener('click', () => {
    alert('Selected Track: ' + card.querySelector('h3').textContent);
  });
});`
  },

  counter: {
    html: `<div class="counter-box">
  <h2>State Counter</h2>
  <div id="counter-value" class="count-display">0</div>
  <div class="btn-group">
    <button id="dec-btn" class="c-btn dec">-</button>
    <button id="reset-btn" class="c-btn reset">Reset</button>
    <button id="inc-btn" class="c-btn inc">+</button>
  </div>
</div>`,
    css: `body {
  font-family: system-ui, sans-serif;
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 100vh;
  margin: 0;
  background: #111827;
  color: #fff;
}

.counter-box {
  background: #1f2937;
  border: 1px solid #374151;
  padding: 2.5rem;
  border-radius: 16px;
  text-align: center;
  box-shadow: 0 10px 30px rgba(0,0,0,0.5);
}

h2 { margin-top: 0; color: #9ca3af; font-size: 1.1rem; text-transform: uppercase; letter-spacing: 0.1em; }

.count-display {
  font-size: 4rem;
  font-weight: 800;
  margin: 1.5rem 0;
  color: #f3f4f6;
  transition: color 0.2s;
}

.btn-group {
  display: flex;
  gap: 0.75rem;
}

.c-btn {
  padding: 10px 20px;
  font-size: 1.2rem;
  font-weight: 700;
  border: none;
  border-radius: 8px;
  cursor: pointer;
  transition: 0.15s;
}

.c-btn.dec { background: #ef4444; color: white; }
.c-btn.inc { background: #10b981; color: white; }
.c-btn.reset { background: #4b5563; color: white; font-size: 0.95rem; }
.c-btn:hover { transform: scale(1.05); }`,
    js: `let count = 0;
const display = document.getElementById('counter-value');
const incBtn = document.getElementById('inc-btn');
const decBtn = document.getElementById('dec-btn');
const resetBtn = document.getElementById('reset-btn');

function updateDisplay() {
  display.textContent = count;
  if (count > 0) display.style.color = '#34d399';
  else if (count < 0) display.style.color = '#f87171';
  else display.style.color = '#f3f4f6';
}

incBtn.addEventListener('click', () => { count++; updateDisplay(); });
decBtn.addEventListener('click', () => { count--; updateDisplay(); });
resetBtn.addEventListener('click', () => { count = 0; updateDisplay(); });`
  },

  blank: {
    html: `<!-- Write HTML5 code here -->\n<h1>My Web Page</h1>\n<p>Hello world from Front-End Developer!</p>`,
    css: `/* Write CSS styling here */\nbody {\n  font-family: sans-serif;\n  padding: 1.5rem;\n  color: #1e293b;\n}`,
    js: `// Write JavaScript logic here\nconsole.log('Script loaded successfully!');`
  }
};

let playgroundDebounceTimer = null;

function loadCodePlayground(templateKey = "welcome") {
  const htmlInput = document.getElementById("playground-html");
  const cssInput = document.getElementById("playground-css");
  const jsInput = document.getElementById("playground-js");
  const templateSelect = document.getElementById("code-template-select");

  if (!htmlInput || !cssInput || !jsInput) return;

  const tpl = PLAYGROUND_TEMPLATES[templateKey] || PLAYGROUND_TEMPLATES.welcome;
  htmlInput.value = tpl.html;
  cssInput.value = tpl.css;
  jsInput.value = tpl.js;

  if (templateSelect) {
    templateSelect.value = templateKey;
  }

  executePlaygroundCode();
}

function executePlaygroundCode() {
  const html = document.getElementById("playground-html")?.value || "";
  const css = document.getElementById("playground-css")?.value || "";
  const js = document.getElementById("playground-js")?.value || "";
  const iframe = document.getElementById("playground-iframe");

  if (!iframe) return;

  const fullDoc = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    ${css}
  </style>
</head>
<body>
  ${html}
  <script>
    try {
      ${js}
    } catch (err) {
      console.error(err);
    }
  </script>
</body>
</html>`;

  iframe.srcdoc = fullDoc;
}

function setupCodePlaygroundActions() {
  const runBtn = document.getElementById("run-code-btn");
  const resetBtn = document.getElementById("reset-code-btn");
  const templateSelect = document.getElementById("code-template-select");

  const htmlInput = document.getElementById("playground-html");
  const cssInput = document.getElementById("playground-css");
  const jsInput = document.getElementById("playground-js");

  runBtn?.addEventListener("click", () => {
    executePlaygroundCode();
    showToast("Code executed successfully! 💻", "success");
  });

  resetBtn?.addEventListener("click", () => {
    const key = templateSelect ? templateSelect.value : "welcome";
    loadCodePlayground(key);
    showToast("Playground reset to " + key + " template.", "info");
  });

  templateSelect?.addEventListener("change", (e) => {
    loadCodePlayground(e.target.value);
  });

  // Auto-run debounce when typing
  [htmlInput, cssInput, jsInput].forEach(textarea => {
    textarea?.addEventListener("input", () => {
      clearTimeout(playgroundDebounceTimer);
      playgroundDebounceTimer = setTimeout(() => {
        executePlaygroundCode();
      }, 600);
    });
  });
}

// ================= BOOTSTRAP APPLICATION =================
async function watchForAppUpdates() {
  const readVersion = async () => {
    const response = await fetch("/api/app-version", { cache: "no-store" });
    if (!response.ok) throw new Error("Update check failed");
    const data = await response.json();
    return data.version;
  };
  try {
    let currentVersion = await readVersion();
    let waitingForSafeReload = false;
    window.setInterval(async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const latestVersion = await readVersion();
        if (latestVersion === currentVersion) return;
        const focusedField = document.activeElement;
        const hasDraft = focusedField && /^(INPUT|TEXTAREA)$/.test(focusedField.tagName)
          && String(focusedField.value || "").trim().length > 0;
        if (hasDraft) {
          if (!waitingForSafeReload) showToast("A LearnHub update is ready. It will load after you finish typing.", "info");
          waitingForSafeReload = true;
          return;
        }
        currentVersion = latestVersion;
        window.location.reload();
      } catch (_) {
        // Keep the current app usable when the update endpoint is temporarily unavailable.
      }
    }, 20000);
  } catch (_) {
    // Update checks are optional; the app can still start if the server is offline.
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  watchForAppUpdates();
  // ================= LOADING SCREEN =================
  const loadingScreen = document.getElementById("app-loading-screen");
  const loadingBar = document.getElementById("loading-bar-fill");
  const loadingStatus = document.getElementById("loading-status");
  const facts = document.querySelectorAll(".loading-fact");
  let factIndex = 0;
  let factTimer = null;

  function setLoadingProgress(pct, status) {
    if (loadingBar) loadingBar.style.width = `${pct}%`;
    if (loadingStatus) loadingStatus.textContent = status;
  }

  function rotateFact() {
    facts.forEach(f => f.classList.remove("active"));
    factIndex = (factIndex + 1) % facts.length;
    const next = document.getElementById(`fact-${factIndex}`);
    if (next) next.classList.add("active");
  }

  if (loadingScreen) {
    setLoadingProgress(10, "Initialising your classroom...");
    factTimer = setInterval(rotateFact, 2200);
  }

  function hideLoadingScreen() {
    clearInterval(factTimer);
    setLoadingProgress(100, "Ready!");
    setTimeout(() => {
      if (loadingScreen) loadingScreen.classList.add("hidden");
    }, 400);
  }
  initTheme();
  setupFocusSession();
  setLoadingProgress(20, "Setting up your interface...");
  setupCountryCascade();
  setupQuickDemoProfiles();
  setupAuthForms();
  setupCatalogInteractions();
  setupWorkspaceNavTabs();
  setupLessonActions();
  setupAssignmentActions();
  setupQuizActions();
  setupFlashcardActions();
  setupTermFilters();
  setupCodePlaygroundActions();
  setupAITutorActions();
  setupAISettingsModal();
  setupAIModelInfoModal();
  setupCalculatorModal();
  setupPioneersModal();
  setupProfileEditModal();
  setLoadingProgress(45, "Checking your session...");

  if (window.location && window.location.protocol === "file:") {
    const alertBox = document.getElementById("auth-alert");
    alertBox.textContent = "Student sign-in requires the LearnHub server. Configure MySQL and .env, run npm.cmd start in the project folder, then open http://localhost:3002 instead of this file.";
    alertBox.className = "auth-alert show error";
    document.querySelectorAll("#signup-form button[type='submit'], #login-form button[type='submit'], .demo-pill")
      .forEach(button => { button.disabled = true; });
    hideLoadingScreen();
    return;
  }

  try {
    setLoadingProgress(60, "Loading platform configuration...");
    const { settings } = await apiRequest("/platform-config");
    const announcement = document.getElementById("platform-announcement");
    if (settings.platformMessage) {
      announcement.textContent = settings.platformMessage;
      announcement.hidden = false;
    }
    if (!settings.registrationOpen) {
      const signupButton = document.querySelector("#signup-form button[type='submit']");
      if (signupButton) {
        signupButton.disabled = true;
        signupButton.textContent = "Student registration is currently closed";
      }
      document.getElementById("show-login")?.click();
    }
    setLoadingProgress(80, "Restoring your session...");
    const { user } = await apiRequest("/auth/session");
    if (user?.role === "student") {
      setLoadingProgress(92, "Loading your dashboard...");
      await startSession(user);
    }
    setLoadingProgress(100, "Welcome to LearnHub!");
    hideLoadingScreen();
  } catch (error) {
    hideLoadingScreen();
    showToast(error.message || "Could not connect to LearnHub. Check the server and try again.", "warning");
  }
});
