require("dotenv").config();

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const helmet = require("helmet");
const mysql = require("mysql2/promise");

const app = express();
const port = Number(process.env.PORT || 3002);
const host = process.env.HOST || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
const cookieName = "learnhub_session";
const sessionLifetimeSeconds = 60 * 60 * 24 * 14;
const contactSubjects = new Set(["account", "curriculum", "technical", "partnership", "feedback", "other"]);
const pool = mysql.createPool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  database: process.env.DB_NAME || "learnhub",
  user: process.env.DB_USER || "learnhub_app",
  password: process.env.DB_PASSWORD || "",
  serverPublicKey: process.env.DB_SERVER_PUBLIC_KEY_PATH
    ? fs.readFileSync(process.env.DB_SERVER_PUBLIC_KEY_PATH)
    : undefined,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: "Z"
});

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function parseJson(value, fallback) {
  if (value && typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function requireString(value, field, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new ApiError(400, `${field} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function validateProfile(body) {
  const name = requireString(body.name, "Name", 120);
  const email = requireString(body.email, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, "Enter a valid email address.");
  }
  return {
    name,
    email,
    country: requireString(body.country, "Country", 80),
    level: requireString(body.level, "Education level", 120),
    className: requireString(body.class, "Class", 120),
    stream: typeof body.stream === "string" && body.stream.trim()
      ? body.stream.trim().slice(0, 160)
      : "All Subjects"
  };
}

function validateContactMessage(body) {
  const name = requireString(body.name, "Name", 120);
  const email = requireString(body.email, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, "Enter a valid email address.");
  }
  const subject = requireString(body.subject, "Subject", 32);
  if (!contactSubjects.has(subject)) {
    throw new ApiError(400, "Select a valid contact topic.");
  }
  const message = requireString(body.message, "Message", 5000);
  return { name, email, subject, message };
}

function validateStudentState(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ApiError(400, "Student data must be an object.");
  }

  if (!Array.isArray(input.progress)
      || !input.quizScores || typeof input.quizScores !== "object" || Array.isArray(input.quizScores)
      || !input.assignments || typeof input.assignments !== "object" || Array.isArray(input.assignments)) {
    throw new ApiError(400, "Student progress, quiz scores, and assignments must be provided in the expected format.");
  }
  const { progress, quizScores, assignments } = input;
  const xp = input.xp;

  if (progress.length > 5000 || Object.keys(quizScores).length > 2000 || Object.keys(assignments).length > 2000) {
    throw new ApiError(400, "Student data exceeds the allowed size.");
  }
  if (!Number.isInteger(xp) || xp < 0 || xp > 1000000) {
    throw new ApiError(400, "XP must be a whole number between 0 and 1,000,000.");
  }

  const checkedProgress = [...new Set(progress.map(key => requireString(key, "Progress topic", 512)))];
  const checkedQuizzes = {};
  for (const [topicKey, result] of Object.entries(quizScores)) {
    requireString(topicKey, "Quiz topic", 512);
    if (!result || typeof result !== "object") throw new ApiError(400, "Invalid quiz result.");
    const { score, total, percentage } = result;
    if (!Number.isInteger(score) || !Number.isInteger(total) || total < 1 || score < 0 || score > total
        || !Number.isInteger(percentage) || percentage < 0 || percentage > 100) {
      throw new ApiError(400, "Quiz results contain invalid scores.");
    }
    checkedQuizzes[topicKey] = { score, total, percentage };
  }

  const checkedAssignments = {};
  for (const [topicKey, assignment] of Object.entries(assignments)) {
    requireString(topicKey, "Assignment topic", 512);
    if (!assignment || typeof assignment !== "object") throw new ApiError(400, "Invalid assignment submission.");
    if (typeof assignment.text !== "string" || assignment.text.length > 100000
        || (typeof assignment.grade !== "string" && typeof assignment.grade !== "number")
        || String(assignment.grade).length > 32 || !String(assignment.grade).trim()
        || (assignment.feedback !== undefined && typeof assignment.feedback !== "string")) {
      throw new ApiError(400, "Assignment submissions contain invalid data.");
    }
    checkedAssignments[topicKey] = {
      text: assignment.text,
      grade: String(assignment.grade),
      feedback: typeof assignment.feedback === "string" ? assignment.feedback.slice(0, 20000) : ""
    };
  }

  return { progress: checkedProgress, quizScores: checkedQuizzes, assignments: checkedAssignments, xp };
}

function safeUser(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    email: row.email,
    country: row.country,
    level: row.education_level,
    class: row.class_name,
    stream: row.stream,
    role: row.role,
    status: row.status,
    createdAt: row.created_at
  };
}

function getCookie(req, name) {
  const entry = (req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : "";
}

function tokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionLifetimeSeconds}${secure}`);
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
}

async function issueSession(userId, req, res) {
  const previous = getCookie(req, cookieName);
  if (previous) await pool.execute("DELETE FROM sessions WHERE token_hash = ?", [tokenHash(previous)]);
  const token = crypto.randomBytes(32).toString("base64url");
  await pool.execute(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND))",
    [tokenHash(token), userId, sessionLifetimeSeconds]
  );
  setSessionCookie(res, token);
}

async function getSessionUser(req) {
  const token = getCookie(req, cookieName);
  if (!token) return null;
  const [rows] = await pool.execute(
    `SELECT u.id, u.name, u.email, u.country, u.education_level, u.class_name, u.stream,
            u.role, u.status, u.created_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP() AND u.status = 'active'
     LIMIT 1`,
    [tokenHash(token)]
  );
  return rows[0] || null;
}

async function requireAuth(req, res, next) {
  try {
    const user = await getSessionUser(req);
    if (!user) throw new ApiError(401, "Please sign in to continue.");
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") return next(new ApiError(403, "Administrator access is required."));
  next();
}

async function readStudentState(userId, connection = pool) {
  const [[userRows], [progressRows], [quizRows], [assignmentRows]] = await Promise.all([
    connection.execute("SELECT xp FROM users WHERE id = ?", [userId]),
    connection.execute("SELECT topic_key FROM student_progress WHERE user_id = ? ORDER BY completed_at", [userId]),
    connection.execute("SELECT topic_key, score, total, percentage, taken_at FROM quiz_scores WHERE user_id = ?", [userId]),
    connection.execute("SELECT topic_key, submission, grade, feedback, submitted_at FROM assignments WHERE user_id = ?", [userId])
  ]);
  const quizScores = {};
  quizRows.forEach(row => {
    quizScores[row.topic_key] = {
      score: row.score,
      total: row.total,
      percentage: row.percentage,
      date: new Date(row.taken_at).toLocaleDateString()
    };
  });
  const assignments = {};
  assignmentRows.forEach(row => {
    assignments[row.topic_key] = {
      text: row.submission,
      grade: row.grade,
      feedback: row.feedback,
      submittedAt: new Date(row.submitted_at).toLocaleString()
    };
  });
  return {
    progress: progressRows.map(row => row.topic_key),
    quizScores,
    assignments,
    xp: userRows[0]?.xp ?? 150
  };
}

async function replaceStudentState(userId, state) {
  const checked = validateStudentState(state);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute("DELETE FROM student_progress WHERE user_id = ?", [userId]);
    await connection.execute("DELETE FROM quiz_scores WHERE user_id = ?", [userId]);
    await connection.execute("DELETE FROM assignments WHERE user_id = ?", [userId]);

    for (const topicKey of checked.progress) {
      await connection.execute("INSERT INTO student_progress (user_id, topic_key) VALUES (?, ?)", [userId, topicKey]);
    }
    for (const [topicKey, result] of Object.entries(checked.quizScores)) {
      await connection.execute(
        "INSERT INTO quiz_scores (user_id, topic_key, score, total, percentage) VALUES (?, ?, ?, ?, ?)",
        [userId, topicKey, result.score, result.total, result.percentage]
      );
    }
    for (const [topicKey, assignment] of Object.entries(checked.assignments)) {
      await connection.execute(
        "INSERT INTO assignments (user_id, topic_key, submission, grade, feedback) VALUES (?, ?, ?, ?, ?)",
        [userId, topicKey, assignment.text, assignment.grade, assignment.feedback]
      );
    }
    await connection.execute("UPDATE users SET xp = ? WHERE id = ?", [checked.xp, userId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function listCurriculum(country, level, className) {
  const [rows] = await pool.execute(
    `SELECT id, country, education_level, class_name, subject_name, icon, category, description, topics, updated_at
     FROM curriculum_overrides
     WHERE country = ? AND education_level = ? AND class_name = ?
     ORDER BY subject_name`,
    [country, level, className]
  );
  return rows.map(row => ({
    ...row,
    id: Number(row.id),
    topics: parseJson(row.topics, [])
  }));
}

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many sign-in attempts. Please wait and try again." }
});
const contactRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many contact messages. Please try again later." }
});
const aiRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many AI requests. Please wait a few minutes and try again." }
});

function getServerAIConfig() {
  const providerEnv = (process.env.AI_PROVIDER || "").trim().toLowerCase();
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const openAiKey = (process.env.OPENAI_API_KEY || "").trim();
  const genericKey = (process.env.AI_API_KEY || "").trim();

  if (providerEnv === "openai-compatible" || (!geminiKey && (openAiKey || genericKey))) {
    const apiKey = openAiKey || genericKey;
    if (!apiKey) return { enabled: false, provider: "none", providerLabel: "Offline Engine" };
    return {
      enabled: true,
      provider: "openai-compatible",
      providerLabel: "LearnHub Cloud AI",
      apiKey,
      model: (process.env.AI_MODEL || "gpt-4o-mini").trim(),
      baseUrl: (process.env.AI_BASE_URL || "https://api.openai.com/v1").trim().replace(/\/+$/, "")
    };
  }

  const key = geminiKey || genericKey;
  if (!key) return { enabled: false, provider: "none", providerLabel: "Offline Engine" };
  return {
    enabled: true,
    provider: "gemini",
    providerLabel: "LearnHub Cloud AI (Gemini)",
    apiKey: key,
    model: (process.env.AI_MODEL || "gemini-2.5-flash").trim()
  };
}

function buildLearningAnalytics({
  days = 30,
  dailyRows = [],
  activityRows = [],
  cohorts = [],
  activeLearners7d = 0,
  totalStudents = 0,
  averageQuizScore = 0
} = {}) {
  const windowDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
  const byDay = new Map();
  dailyRows.forEach(row => {
    const key = typeof row.day === "string"
      ? row.day.slice(0, 10)
      : new Date(row.day).toISOString().slice(0, 10);
    byDay.set(key, {
      lessons: Number(row.lessons || 0),
      quizzes: Number(row.quizzes || 0),
      assignments: Number(row.assignments || 0),
      signups: Number(row.signups || 0),
      avgScore: row.avgScore !== null && row.avgScore !== undefined ? Number(row.avgScore) : null
    });
  });

  const activityBuckets = new Map();
  activityRows.forEach(row => {
    const key = typeof row.day === "string"
      ? row.day.slice(0, 10)
      : new Date(row.day).toISOString().slice(0, 10);
    const buckets = activityBuckets.get(key) || [0, 0, 0, 0];
    const bucket = Math.max(0, Math.min(3, Number(row.bucket) || 0));
    buckets[bucket] += Number(row.events || 0);
    activityBuckets.set(key, buckets);
  });

  const series = [];
  const now = new Date();
  now.setUTCHours(0, 0, 0, 0);

  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - offset);
    const iso = d.toISOString().slice(0, 10);
    const counts = byDay.get(iso) || { lessons: 0, quizzes: 0, assignments: 0, signups: 0, avgScore: null };
    const buckets = activityBuckets.get(iso) || [0, 0, 0, 0];
    series.push({
      date: iso,
      label: d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
      lessons: counts.lessons,
      quizzes: counts.quizzes,
      assignments: counts.assignments,
      signups: counts.signups,
      activities: counts.lessons + counts.quizzes + counts.assignments,
      open: buckets[0],
      high: Math.max(...buckets),
      low: Math.min(...buckets),
      close: buckets[3],
      volume: counts.lessons + counts.quizzes + counts.assignments,
      averageQuizScore: counts.avgScore
    });
  }

  const totals = series.reduce((sum, point) => ({
    lessons: sum.lessons + point.lessons,
    quizzes: sum.quizzes + point.quizzes,
    assignments: sum.assignments + point.assignments,
    signups: sum.signups + point.signups
  }), { lessons: 0, quizzes: 0, assignments: 0, signups: 0 });

  const cohortSummaries = cohorts.map(item => {
    const lessons = Number(item.lessons || 0);
    const students = Number(item.students || 0);
    return {
      name: item.label || "General",
      students,
      lessons,
      lessonsPerStudent: students > 0 ? Number((lessons / students).toFixed(1)) : 0,
      averageQuizScore: Number(item.quizAvg || 0)
    };
  });

  return {
    rangeDays: windowDays,
    totals: {
      ...totals,
      activities: totals.lessons + totals.quizzes + totals.assignments
    },
    activeLearners7d: Number(activeLearners7d || 0),
    activeLearnerRate: totalStudents > 0 ? Number(((activeLearners7d / totalStudents) * 100).toFixed(1)) : 0,
    averageQuizScore: Number(averageQuizScore || 0),
    series,
    cohorts: cohortSummaries
  };
}

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use((req, res, next) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  if (process.env.NODE_ENV !== "production") return next();
  const origin = req.get("origin");
  if (!origin) return next();
  const expectedOrigin = process.env.PUBLIC_ORIGIN || `${req.protocol}://${req.get("host")}`;
  if (origin !== expectedOrigin) return next(new ApiError(403, "Cross-origin request rejected."));
  next();
});

app.get("/", (req, res) => res.sendFile(path.join(__dirname, "asset", "index.html")));
app.get("/contact", (req, res) => res.sendFile(path.join(__dirname, "asset", "contact.html")));
app.get("/videos", (req, res) => res.sendFile(path.join(__dirname, "asset", "videos.html")));
app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "admin", "index.html")));
app.get("/api/app-version", (req, res, next) => {
  try {
    const files = ["index.html", "app.js", "style.css", "curriculum.js", "calculator-core.js"];
    const version = files.map(file => {
      const filePath = path.join(__dirname, "asset", file);
      const stats = fs.statSync(filePath);
      return `${file}:${stats.size}:${stats.mtimeMs}`;
    }).join("|");
    res.set("Cache-Control", "no-store").json({ version: crypto.createHash("sha256").update(version).digest("hex") });
  } catch (error) {
    next(error);
  }
});
app.use("/asset", express.static(path.join(__dirname, "asset"), { fallthrough: false, maxAge: 0 }));
app.use("/admin", express.static(path.join(__dirname, "admin"), { index: false, maxAge: 0 }));

app.get("/api/health", (req, res) => res.json({ ok: true }));

app.post("/api/contact", contactRateLimit, asyncRoute(async (req, res) => {
  const contact = validateContactMessage(req.body || {});
  const [result] = await pool.execute(
    "INSERT INTO contact_messages (name, email, subject, message) VALUES (?, ?, ?, ?)",
    [contact.name, contact.email, contact.subject, contact.message]
  );
  res.status(201).json({
    id: Number(result.insertId),
    message: "Your message was submitted to the LearnHub admin inbox."
  });
}));

app.get("/api/platform-config", asyncRoute(async (req, res) => {
  const [rows] = await pool.query("SELECT setting_key, setting_value FROM app_settings WHERE setting_key IN ('registration_open', 'platform_message')");
  const settings = Object.fromEntries(rows.map(row => [row.setting_key, parseJson(row.setting_value, null)]));
  res.json({
    settings: {
      registrationOpen: settings.registration_open !== false,
      platformMessage: typeof settings.platform_message === "string" ? settings.platform_message : ""
    }
  });
}));

app.get("/api/auth/session", asyncRoute(async (req, res) => {
  const row = await getSessionUser(req);
  res.json({ user: safeUser(row) });
}));

app.post("/api/auth/register", authRateLimit, asyncRoute(async (req, res) => {
  const [settings] = await pool.execute("SELECT setting_value FROM app_settings WHERE setting_key = 'registration_open'");
  if (settings[0] && parseJson(settings[0].setting_value, true) === false) {
    throw new ApiError(403, "New student registrations are currently closed.");
  }
  const profile = validateProfile(req.body || {});
  const password = requireString(req.body?.password, "Password", 128);
  if (password.length < 8) throw new ApiError(400, "Password must contain at least 8 characters.");
  const hash = await bcrypt.hash(password, 12);
  let result;
  try {
    [result] = await pool.execute(
      `INSERT INTO users (name, email, password_hash, country, education_level, class_name, stream)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [profile.name, profile.email, hash, profile.country, profile.level, profile.className, profile.stream]
    );
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") throw new ApiError(409, "An account with this email already exists. Please sign in.");
    throw error;
  }
  await issueSession(result.insertId, req, res);
  const [rows] = await pool.execute("SELECT * FROM users WHERE id = ?", [result.insertId]);
  res.status(201).json({ user: safeUser(rows[0]) });
}));

app.post("/api/auth/login", authRateLimit, asyncRoute(async (req, res) => {
  const email = requireString(req.body?.email, "Email", 254).toLowerCase();
  const password = requireString(req.body?.password, "Password", 128);
  const [rows] = await pool.execute("SELECT * FROM users WHERE email = ? LIMIT 1", [email]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new ApiError(401, "Invalid email or password.");
  }
  if (user.status !== "active") throw new ApiError(403, "This account is currently suspended. Contact an administrator.");
  await issueSession(user.id, req, res);
  res.json({ user: safeUser(user) });
}));

app.post("/api/auth/logout", requireAuth, asyncRoute(async (req, res) => {
  const token = getCookie(req, cookieName);
  if (token) await pool.execute("DELETE FROM sessions WHERE token_hash = ?", [tokenHash(token)]);
  clearSessionCookie(res);
  res.json({ ok: true });
}));

const demoProfiles = {
  "nigeria-sss2-science": ["Ibrahim Adeyemi", "ibrahim.science@learnhub.ng", "Nigeria", "Senior Secondary (SSS)", "SSS 2", "Science"],
  "nigeria-sss1-commercial": ["Amina Bello", "amina.commercial@learnhub.ng", "Nigeria", "Senior Secondary (SSS)", "SSS 1", "Commercial / Business"],
  "nigeria-jss3": ["Emeka Obi", "emeka.bece@learnhub.ng", "Nigeria", "Junior Secondary (JSS)", "JSS 3", "General Curriculum"],
  "nigeria-primary4": ["Zainab Aliyu", "zainab.primary@learnhub.ng", "Nigeria", "Primary School", "Primary 4", "Foundation Curriculum"],
  "nigeria-nursery1": ["Tobi Adeleke", "tobi.earlyyears@learnhub.ng", "Nigeria", "Nursery (Early Childhood)", "Nursery 1", "Early Years Foundation"],
  "nigeria-university-cs": ["Fadekemi Balogun", "fadekemi.cs@unilag.edu.ng", "Nigeria", "University / Tertiary Programme", "100 Level (Year 1)", "Computer Science"],
  "frontend-web-developer": ["Damilola Coker", "damilola.dev@learnhub.tech", "Nigeria", "Front-End Web Development Bootcamp", "Stage 1: HTML5 & Web Fundamentals", "Core Front-End Engineering"],
  "ghana-shs2": ["Kwame Mensah", "kwame.shs@learnhub.gh", "Ghana", "Senior High School (SHS)", "SHS 2", "General Science"],
  "uk-gcse": ["Oliver Smith", "oliver.gcse@learnhub.co.uk", "United Kingdom", "Secondary (GCSE)", "Year 10", "GCSE Core & Options"],
  "usa-highschool": ["Sarah Jenkins", "sarah.jenkins@learnhub.edu", "United States", "High School (9-12)", "Grade 10 (Sophomore)", "College Prep / AP"]
};

app.post("/api/auth/demo", asyncRoute(async (req, res) => {
  if (process.env.NODE_ENV === "production") throw new ApiError(404, "Not found.");
  const profile = demoProfiles[req.body?.demoKey];
  if (!profile) throw new ApiError(400, "Unknown demo profile.");
  const passwordHash = await bcrypt.hash("development-demo-account", 10);
  const [result] = await pool.execute(
    `INSERT INTO users (name, email, password_hash, country, education_level, class_name, stream)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE name = VALUES(name), country = VALUES(country),
       education_level = VALUES(education_level), class_name = VALUES(class_name), stream = VALUES(stream),
       status = 'active'`,
    [profile[0], profile[1], passwordHash, profile[2], profile[3], profile[4], profile[5]]
  );
  const [rows] = await pool.execute("SELECT * FROM users WHERE email = ?", [profile[1]]);
  await issueSession(rows[0].id || result.insertId, req, res);
  res.json({ user: safeUser(rows[0]) });
}));

app.get("/api/student/state", requireAuth, asyncRoute(async (req, res) => {
  if (req.user.role !== "student") throw new ApiError(403, "Student access is required.");
  res.json({ state: await readStudentState(req.user.id) });
}));

app.put("/api/student/state", requireAuth, asyncRoute(async (req, res) => {
  if (req.user.role !== "student") throw new ApiError(403, "Student access is required.");
  await replaceStudentState(req.user.id, req.body);
  res.json({ ok: true });
}));

app.post("/api/student/migrate", requireAuth, asyncRoute(async (req, res) => {
  if (req.user.role !== "student") throw new ApiError(403, "Student access is required.");
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT legacy_migrated_at FROM users WHERE id = ? FOR UPDATE", [req.user.id]);
    if (rows[0]?.legacy_migrated_at) throw new ApiError(409, "Legacy data has already been migrated.");
    const state = validateStudentState(req.body);

    await connection.execute("DELETE FROM student_progress WHERE user_id = ?", [req.user.id]);
    await connection.execute("DELETE FROM quiz_scores WHERE user_id = ?", [req.user.id]);
    await connection.execute("DELETE FROM assignments WHERE user_id = ?", [req.user.id]);
    for (const topicKey of state.progress) {
      await connection.execute("INSERT INTO student_progress (user_id, topic_key) VALUES (?, ?)", [req.user.id, topicKey]);
    }
    for (const [topicKey, result] of Object.entries(state.quizScores)) {
      await connection.execute(
        "INSERT INTO quiz_scores (user_id, topic_key, score, total, percentage) VALUES (?, ?, ?, ?, ?)",
        [req.user.id, topicKey, result.score, result.total, result.percentage]
      );
    }
    for (const [topicKey, assignment] of Object.entries(state.assignments)) {
      await connection.execute(
        "INSERT INTO assignments (user_id, topic_key, submission, grade, feedback) VALUES (?, ?, ?, ?, ?)",
        [req.user.id, topicKey, assignment.text, assignment.grade, assignment.feedback]
      );
    }
    await connection.execute("UPDATE users SET xp = ?, legacy_migrated_at = UTC_TIMESTAMP() WHERE id = ?", [state.xp, req.user.id]);
    await connection.commit();
    res.json({ ok: true });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}));

app.patch("/api/student/profile", requireAuth, asyncRoute(async (req, res) => {
  if (req.user.role !== "student") throw new ApiError(403, "Student access is required.");
  const profile = validateProfile({ ...req.user, ...req.body, email: req.user.email });
  await pool.execute(
    "UPDATE users SET name = ?, country = ?, education_level = ?, class_name = ?, stream = ? WHERE id = ?",
    [profile.name, profile.country, profile.level, profile.className, profile.stream, req.user.id]
  );
  const [rows] = await pool.execute("SELECT * FROM users WHERE id = ?", [req.user.id]);
  res.json({ user: safeUser(rows[0]) });
}));

app.get("/api/curriculum", requireAuth, asyncRoute(async (req, res) => {
  if (req.user.role !== "student") throw new ApiError(403, "Student access is required.");
  const overrides = await listCurriculum(req.user.country, req.user.education_level, req.user.class_name);
  res.json({ overrides });
}));

async function fetchLearningAnalyticsData(days = 30) {
  const windowDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
  const [[dailyRows], [activityRows], [cohortRows], [activeRow], [studentCountRow], [quizAvgRow]] = await Promise.all([
    pool.execute(
      `SELECT day,
              SUM(lessons) AS lessons,
              SUM(quizzes) AS quizzes,
              SUM(assignments) AS assignments,
              SUM(signups) AS signups,
              ROUND(AVG(avgScore)) AS avgScore
       FROM (
         SELECT DATE(completed_at) AS day, COUNT(*) AS lessons, 0 AS quizzes, 0 AS assignments, 0 AS signups, NULL AS avgScore
           FROM student_progress WHERE completed_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY) GROUP BY DATE(completed_at)
         UNION ALL
         SELECT DATE(taken_at) AS day, 0, COUNT(*), 0, 0, AVG(percentage)
           FROM quiz_scores WHERE taken_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY) GROUP BY DATE(taken_at)
         UNION ALL
         SELECT DATE(submitted_at) AS day, 0, 0, COUNT(*), 0, NULL
           FROM assignments WHERE submitted_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY) GROUP BY DATE(submitted_at)
         UNION ALL
         SELECT DATE(created_at) AS day, 0, 0, 0, COUNT(*), NULL
           FROM users WHERE role = 'student' AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY) GROUP BY DATE(created_at)
       ) combined
       GROUP BY day
       ORDER BY day`,
      [windowDays, windowDays, windowDays, windowDays]
    ),
    pool.execute(
      `SELECT day, bucket, SUM(events) AS events
       FROM (
         SELECT DATE(completed_at) AS day, FLOOR(HOUR(completed_at) / 6) AS bucket, COUNT(*) AS events
           FROM student_progress WHERE completed_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)
           GROUP BY DATE(completed_at), FLOOR(HOUR(completed_at) / 6)
         UNION ALL
         SELECT DATE(taken_at), FLOOR(HOUR(taken_at) / 6), COUNT(*)
           FROM quiz_scores WHERE taken_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)
           GROUP BY DATE(taken_at), FLOOR(HOUR(taken_at) / 6)
         UNION ALL
         SELECT DATE(submitted_at), FLOOR(HOUR(submitted_at) / 6), COUNT(*)
           FROM assignments WHERE submitted_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)
           GROUP BY DATE(submitted_at), FLOOR(HOUR(submitted_at) / 6)
       ) hourly_events
       GROUP BY day, bucket
       ORDER BY day, bucket`,
      [windowDays, windowDays, windowDays]
    ),
    pool.query(
      `SELECT u.class_name AS label,
              COUNT(DISTINCT u.id) AS students,
              COUNT(DISTINCT CONCAT(u.id, ':', sp.topic_key)) AS lessons,
              COALESCE(ROUND(AVG(qs.percentage)), 0) AS quizAvg
       FROM users u
       LEFT JOIN student_progress sp ON sp.user_id = u.id
       LEFT JOIN quiz_scores qs ON qs.user_id = u.id
       WHERE u.role = 'student'
       GROUP BY u.class_name
       ORDER BY lessons DESC, students DESC
       LIMIT 8`
    ),
    pool.query(
      `SELECT COUNT(DISTINCT user_id) AS activeLearners
       FROM (
         SELECT user_id FROM student_progress WHERE completed_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY)
         UNION
         SELECT user_id FROM quiz_scores WHERE taken_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY)
         UNION
         SELECT user_id FROM assignments WHERE submitted_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 7 DAY)
       ) recent_learners`
    ),
    pool.query("SELECT COUNT(*) AS totalStudents FROM users WHERE role = 'student'"),
    pool.query("SELECT COALESCE(ROUND(AVG(percentage)), 0) AS avgScore FROM quiz_scores")
  ]);

  return buildLearningAnalytics({
    days: windowDays,
    dailyRows,
    activityRows,
    cohorts: cohortRows,
    activeLearners7d: activeRow[0]?.activeLearners || 0,
    totalStudents: studentCountRow[0]?.totalStudents || 0,
    averageQuizScore: quizAvgRow[0]?.avgScore || 0
  });
}

app.get("/api/ai/status", requireAuth, (req, res) => {
  const cfg = getServerAIConfig();
  res.json({
    serverAiEnabled: cfg.enabled,
    providerLabel: cfg.providerLabel
  });
});

app.post("/api/ai/chat", requireAuth, aiRateLimit, asyncRoute(async (req, res) => {
  const cfg = getServerAIConfig();
  if (!cfg.enabled) {
    throw new ApiError(503, "Cloud AI is not configured on the server.");
  }

  const query = requireString(req.body?.query, "Question", 4000);
  const subject = typeof req.body?.subject === "string" ? req.body.subject.trim().slice(0, 120) : "General";
  const topic = typeof req.body?.topic === "string" ? req.body.topic.trim().slice(0, 200) : "General Curriculum";
  const mode = typeof req.body?.mode === "string" ? req.body.mode.trim().slice(0, 40) : "tutor";
  const userClass = req.user.class_name || "Secondary";
  const country = req.user.country || "Nigeria";
  const history = Array.isArray(req.body?.history)
    ? req.body.history.slice(-10).filter(m => m && typeof m.content === "string" && (m.role === "user" || m.role === "assistant"))
    : [];

  const systemPrompt = `You are LearnHub AI V2.0 Solaris, an intelligent, encouraging, and accurate educational AI assistant for ${userClass} students in ${country}.
Answer ANY question the student asks clearly, accurately, and thoroughly—just like top modern AI tutors—while tailoring examples to ${userClass} level and ${country} curriculum standards where appropriate.
Current Subject Context: ${subject}
Current Lesson Topic: ${topic}
Active Tutor Mode: ${mode}
Formatting rules:
- Use clean Markdown with **bold** highlights, bullet points, and numbered steps.
- For mathematics or science problems, show clear step-by-step working and units.
- For coding/web development questions, provide clean, runnable code blocks.
- For general knowledge or humanities, give a direct answer first, then helpful context and a brief follow-up prompt.`;

  if (cfg.provider === "gemini") {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": cfg.apiKey
      },
      body: JSON.stringify({
        contents: [
          ...history.map(m => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content.slice(0, 4000) }]
          })),
          { role: "user", parts: [{ text: `${systemPrompt}\n\nStudent Question: ${query}` }] }
        ]
      })
    });
    if (!response.ok) {
      throw new ApiError(502, `AI provider returned HTTP ${response.status}.`);
    }
    const data = await response.json();
    const reply = data?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
    if (!reply) throw new ApiError(502, "AI provider returned an empty response.");
    return res.json({ reply, provider: cfg.providerLabel });
  }

  const response = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${cfg.apiKey}`
    },
    body: JSON.stringify({
      model: cfg.model,
      messages: [
        { role: "system", content: systemPrompt },
        ...history.map(m => ({ role: m.role, content: m.content.slice(0, 4000) })),
        { role: "user", content: query }
      ]
    })
  });
  if (!response.ok) {
    throw new ApiError(502, `AI provider returned HTTP ${response.status}.`);
  }
  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  const reply = typeof content === "string" ? content.trim() : "";
  if (!reply) throw new ApiError(502, "AI provider returned an empty response.");
  res.json({ reply, provider: cfg.providerLabel });
}));

app.get("/api/admin/growth", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const rawRange = String(req.query.range || "30d").toLowerCase();
  const days = rawRange === "7d" || rawRange === "7" ? 7 : rawRange === "90d" || rawRange === "90" ? 90 : 30;
  const growth = await fetchLearningAnalyticsData(days);
  res.json({ growth });
}));

app.get("/api/admin/overview", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const [[userStats]] = await pool.query(
    `SELECT COUNT(*) AS totalStudents,
            SUM(status = 'active') AS activeStudents,
            SUM(created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)) AS newStudents
     FROM users WHERE role = 'student'`
  );
  const [[learningStats]] = await pool.query(
    `SELECT (SELECT COUNT(*) FROM student_progress) AS completedLessons,
            (SELECT COUNT(*) FROM assignments) AS assignmentsSubmitted,
            (SELECT COUNT(*) FROM quiz_scores) AS quizzesTaken,
            COALESCE((SELECT ROUND(AVG(percentage)) FROM quiz_scores), 0) AS averageQuizScore`
  );
  const [recentStudents] = await pool.query(
    `SELECT id, name, email, country, education_level, class_name, stream, role, status, created_at
     FROM users WHERE role = 'student' ORDER BY created_at DESC LIMIT 8`
  );
  const growth = await fetchLearningAnalyticsData(30);
  res.json({
    metrics: {
      totalStudents: Number(userStats.totalStudents || 0),
      activeStudents: Number(userStats.activeStudents || 0),
      newStudents: Number(userStats.newStudents || 0),
      completedLessons: Number(learningStats.completedLessons || 0),
      assignmentsSubmitted: Number(learningStats.assignmentsSubmitted || 0),
      quizzesTaken: Number(learningStats.quizzesTaken || 0),
      averageQuizScore: Number(learningStats.averageQuizScore || 0)
    },
    recentStudents: recentStudents.map(safeUser),
    growth
  });
}));

app.get("/api/admin/analytics", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const [countries] = await pool.query(
    "SELECT country, COUNT(*) AS students FROM users WHERE role = 'student' GROUP BY country ORDER BY students DESC"
  );
  const [classResults] = await pool.query(
    "SELECT class_name AS className, COUNT(*) AS students FROM users WHERE role = 'student' GROUP BY class_name ORDER BY students DESC LIMIT 12"
  );
  const [quizResults] = await pool.query(
    "SELECT ROUND(AVG(percentage)) AS averageScore, COUNT(*) AS attempts FROM quiz_scores"
  );
  const [dailyActivity] = await pool.query(
    `SELECT DATE(completed_at) AS day, COUNT(*) AS completed
     FROM student_progress
     WHERE completed_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)
     GROUP BY DATE(completed_at) ORDER BY day`
  );
  const growth = await fetchLearningAnalyticsData(30);
  res.json({
    countries: countries.map(row => ({ country: row.country, students: Number(row.students) })),
    classes: classResults.map(row => ({ className: row.className, students: Number(row.students) })),
    quiz: {
      averageScore: Number(quizResults[0]?.averageScore || 0),
      attempts: Number(quizResults[0]?.attempts || 0)
    },
    dailyActivity: dailyActivity.map(row => ({ day: row.day, completed: Number(row.completed) })),
    growth
  });
}));

app.get("/api/admin/students", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
  const like = `%${search}%`;
  const [rows] = await pool.execute(
    `SELECT id, name, email, country, education_level, class_name, stream, role, status, created_at
     FROM users
     WHERE role = 'student' AND (? = '' OR name LIKE ? OR email LIKE ? OR country LIKE ? OR class_name LIKE ?)
     ORDER BY created_at DESC LIMIT 300`,
    [search, like, like, like, like]
  );
  res.json({ students: rows.map(safeUser) });
}));

app.patch("/api/admin/students/:id", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new ApiError(400, "Invalid student ID.");
  const body = req.body || {};
  const fields = [];
  const values = [];
  if (body.status !== undefined) {
    if (!["active", "suspended"].includes(body.status)) throw new ApiError(400, "Status must be active or suspended.");
    fields.push("status = ?");
    values.push(body.status);
  }
  for (const [key, column, max] of [
    ["name", "name", 120],
    ["country", "country", 80],
    ["level", "education_level", 120],
    ["class", "class_name", 120],
    ["stream", "stream", 160]
  ]) {
    if (body[key] !== undefined) {
      fields.push(`${column} = ?`);
      values.push(requireString(body[key], key, max));
    }
  }
  if (!fields.length) throw new ApiError(400, "No student fields were provided.");
  values.push(id);
  const [result] = await pool.execute(
    `UPDATE users SET ${fields.join(", ")} WHERE id = ? AND role = 'student'`,
    values
  );
  if (!result.affectedRows) throw new ApiError(404, "Student not found.");
  const [rows] = await pool.execute(
    "SELECT id, name, email, country, education_level, class_name, stream, role, status, created_at FROM users WHERE id = ?",
    [id]
  );
  res.json({ student: safeUser(rows[0]) });
}));

app.get("/api/admin/contact-messages", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT id, name, email, subject, message, created_at
     FROM contact_messages ORDER BY created_at DESC, id DESC LIMIT 200`
  );
  res.json({
    messages: rows.map(row => ({
      id: Number(row.id),
      name: row.name,
      email: row.email,
      subject: row.subject,
      message: row.message,
      createdAt: row.created_at
    }))
  });
}));

app.delete("/api/admin/contact-messages/:id", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new ApiError(400, "Invalid contact message ID.");
  const [result] = await pool.execute("DELETE FROM contact_messages WHERE id = ?", [id]);
  if (!result.affectedRows) throw new ApiError(404, "Contact message not found.");
  res.json({ ok: true });
}));

function validateCurriculum(body) {
  const topics = typeof body.topics === "string" ? parseJson(body.topics, null) : body.topics;
  if (!Array.isArray(topics) || topics.length === 0 || topics.length > 500) {
    throw new ApiError(400, "Curriculum topics must be a JSON array with 1 to 500 items.");
  }
  for (const topic of topics) {
    if (!topic || typeof topic !== "object" || !String(topic.title || "").trim()) {
      throw new ApiError(400, "Every curriculum topic needs a title.");
    }
  }
  return {
    country: requireString(body.country, "Country", 80),
    level: requireString(body.level, "Education level", 120),
    className: requireString(body.class, "Class", 120),
    subjectName: requireString(body.subject, "Subject", 160),
    icon: typeof body.icon === "string" ? body.icon.slice(0, 32) : "📚",
    category: typeof body.category === "string" ? body.category.slice(0, 60) : "core",
    description: typeof body.description === "string" ? body.description.slice(0, 2000) : "",
    topics
  };
}

app.get("/api/admin/curriculum", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const [rows] = await pool.query(
    "SELECT id, country, education_level, class_name, subject_name, icon, category, description, topics, updated_at FROM curriculum_overrides ORDER BY country, education_level, class_name, subject_name"
  );
  res.json({ overrides: rows.map(row => ({ ...row, id: Number(row.id), topics: parseJson(row.topics, []) })) });
}));

app.post("/api/admin/curriculum", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const curriculum = validateCurriculum(req.body || {});
  const [result] = await pool.execute(
    `INSERT INTO curriculum_overrides
     (country, education_level, class_name, subject_name, icon, category, description, topics)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [curriculum.country, curriculum.level, curriculum.className, curriculum.subjectName, curriculum.icon,
      curriculum.category, curriculum.description, JSON.stringify(curriculum.topics)]
  );
  res.status(201).json({ id: Number(result.insertId), ...curriculum });
}));

app.put("/api/admin/curriculum/:id", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new ApiError(400, "Invalid curriculum ID.");
  const curriculum = validateCurriculum(req.body || {});
  const [result] = await pool.execute(
    `UPDATE curriculum_overrides
     SET country = ?, education_level = ?, class_name = ?, subject_name = ?, icon = ?, category = ?, description = ?, topics = ?
     WHERE id = ?`,
    [curriculum.country, curriculum.level, curriculum.className, curriculum.subjectName, curriculum.icon,
      curriculum.category, curriculum.description, JSON.stringify(curriculum.topics), id]
  );
  if (!result.affectedRows) throw new ApiError(404, "Curriculum override not found.");
  res.json({ id, ...curriculum });
}));

app.delete("/api/admin/curriculum/:id", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) throw new ApiError(400, "Invalid curriculum ID.");
  const [result] = await pool.execute("DELETE FROM curriculum_overrides WHERE id = ?", [id]);
  if (!result.affectedRows) throw new ApiError(404, "Curriculum override not found.");
  res.json({ ok: true });
}));

app.get("/api/admin/settings", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const [rows] = await pool.query("SELECT setting_key, setting_value FROM app_settings");
  const settings = Object.fromEntries(rows.map(row => [row.setting_key, parseJson(row.setting_value, null)]));
  res.json({
    settings: {
      registrationOpen: settings.registration_open !== false,
      platformMessage: typeof settings.platform_message === "string" ? settings.platform_message : ""
    }
  });
}));

app.put("/api/admin/settings", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (typeof body.registrationOpen !== "boolean") {
    throw new ApiError(400, "Registration setting must be a boolean.");
  }
  const platformMessage = typeof body.platformMessage === "string" ? body.platformMessage.slice(0, 500) : "";
  await pool.execute(
    `INSERT INTO app_settings (setting_key, setting_value) VALUES ('registration_open', ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [JSON.stringify(body.registrationOpen)]
  );
  await pool.execute(
    `INSERT INTO app_settings (setting_key, setting_value) VALUES ('platform_message', ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [JSON.stringify(platformMessage)]
  );
  res.json({ settings: { registrationOpen: body.registrationOpen, platformMessage } });
}));

app.use((req, res, next) => {
  if (req.path.startsWith("/api/")) return next(new ApiError(404, "API route not found."));
  next();
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number(error.status) || 500;
  if (status >= 500) console.error(error);
  res.status(status).json({
    message: status >= 500 ? "The server could not complete the request." : error.message
  });
});

async function initializeDatabase() {
  const schema = fs.readFileSync(path.join(__dirname, "database", "schema.sql"), "utf8");
  for (const statement of schema.split(";").map(part => part.trim()).filter(Boolean)) {
    await pool.query(statement);
  }
  await pool.query("ALTER TABLE assignments MODIFY COLUMN grade VARCHAR(32) NOT NULL DEFAULT ''");
  await pool.execute(
    "INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES ('registration_open', 'true'), ('platform_message', '\"\"')"
  );
}

async function ensureBootstrapAdmin() {
  const email = requireString(process.env.ADMIN_EMAIL, "ADMIN_EMAIL", 254).toLowerCase();
  const password = requireString(process.env.ADMIN_PASSWORD, "ADMIN_PASSWORD", 128);
  if (password.length < 14) throw new Error("ADMIN_PASSWORD must contain at least 14 characters.");
  const hash = await bcrypt.hash(password, 12);
  await pool.execute(
    `INSERT INTO users (name, email, password_hash, country, education_level, class_name, stream, role)
     VALUES ('LearnHub Administrator', ?, ?, 'Global', 'Administration', 'Admin', 'Administration', 'admin')
     ON DUPLICATE KEY UPDATE name = VALUES(name), password_hash = VALUES(password_hash),
       role = 'admin', status = 'active'`,
    [email, hash]
  );
}

async function start() {
  await initializeDatabase();
  await ensureBootstrapAdmin();
  return app.listen(port, host, () => console.log(`LearnHub server listening on ${host}:${port}`));
}

if (require.main === module) {
  start().catch(error => {
    console.error("LearnHub startup failed. Check MySQL and your .env configuration.", error);
    process.exitCode = 1;
  });
}

module.exports = {
  app,
  validateProfile,
  validateContactMessage,
  validateStudentState,
  validateCurriculum,
  buildLearningAnalytics,
  start
};
