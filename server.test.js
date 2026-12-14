const test = require("node:test");
const assert = require("node:assert/strict");
const { app, validateContactMessage, validateCurriculum, validateProfile, validateStudentState } = require("./server");

test("serves video and contact pages with their shared stylesheet", async t => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/videos`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /<title>Video Library — LearnHub<\/title>/);
  assert.match(html, /href="\/asset\/style\.css\?v=4\.0\.2"/);

  const contactResponse = await fetch(`http://127.0.0.1:${server.address().port}/contact`);
  const contactHtml = await contactResponse.text();
  assert.equal(contactResponse.status, 200);
  assert.match(contactHtml, /href="\/asset\/style\.css\?v=4\.0\.2"/);

  const stylesheetResponse = await fetch(`http://127.0.0.1:${server.address().port}/asset/style.css?v=4.0.2`);
  assert.equal(stylesheetResponse.status, 200);
  assert.match(stylesheetResponse.headers.get("content-type"), /text\/css/);

  const adminResponse = await fetch(`http://127.0.0.1:${server.address().port}/admin`);
  assert.equal(adminResponse.status, 200);
  const adminSlashResponse = await fetch(`http://127.0.0.1:${server.address().port}/admin/`);
  assert.equal(adminSlashResponse.status, 200);

  const privateInboxResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/contact-messages`);
  assert.equal(privateInboxResponse.status, 401);

  const invalidMessageResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/contact`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Student", email: "not-an-email", subject: "other", message: "Help" })
  });
  assert.equal(invalidMessageResponse.status, 400);
});

test("validates contact message fields", () => {
  assert.deepEqual(validateContactMessage({
    name: "Student",
    email: "STUDENT@example.com",
    subject: "technical",
    message: "I need help signing in."
  }), {
    name: "Student",
    email: "student@example.com",
    subject: "technical",
    message: "I need help signing in."
  });
  assert.throws(
    () => validateContactMessage({ name: "Student", email: "student@example.com", subject: "unknown", message: "Help" }),
    error => error.status === 400 && /valid contact topic/.test(error.message)
  );
  assert.throws(
    () => validateContactMessage({ name: "Student", email: "student@example.com", subject: "other", message: "x".repeat(5001) }),
    error => error.status === 400 && /Message/.test(error.message)
  );
});

test("validates student profiles and normalizes email", () => {
  const profile = validateProfile({
    name: "Ada Learner",
    email: "ADA@example.com",
    country: "Nigeria",
    level: "Senior Secondary",
    class: "SSS 1"
  });
  assert.equal(profile.email, "ada@example.com");
  assert.equal(profile.stream, "All Subjects");
});

test("accepts complete student state and preserves valid assignment data", () => {
  const state = validateStudentState({
    progress: ["science:atoms"],
    quizScores: { "science:atoms": { score: 3, total: 4, percentage: 75 } },
    assignments: { "science:atoms": { text: "My answer", grade: "A (9/10)", feedback: "Good work" } },
    xp: 275
  });
  assert.deepEqual(state.progress, ["science:atoms"]);
  assert.equal(state.quizScores["science:atoms"].percentage, 75);
  assert.equal(state.assignments["science:atoms"].grade, "A (9/10)");
  assert.equal(state.xp, 275);
});

test("rejects incomplete or malformed student state instead of silently clearing it", () => {
  assert.throws(
    () => validateStudentState({ xp: 150 }),
    error => error.status === 400 && /expected format/.test(error.message)
  );
  assert.throws(
    () => validateStudentState({
      progress: [],
      quizScores: { topic: { score: 3, total: 2, percentage: 150 } },
      assignments: {},
      xp: 150
    }),
    error => error.status === 400 && /invalid scores/.test(error.message)
  );
  assert.throws(
    () => validateStudentState({
      progress: [],
      quizScores: {},
      assignments: { topic: { text: "Answer", grade: "A".repeat(33), feedback: "" } },
      xp: 150
    }),
    error => error.status === 400 && /invalid data/.test(error.message)
  );
});

test("requires curriculum overrides to have titled topics", () => {
  assert.throws(
    () => validateCurriculum({
      country: "Nigeria",
      level: "Senior Secondary",
      class: "SSS 1",
      subject: "Biology",
      topics: [{ title: " " }]
    }),
    error => error.status === 400 && /needs a title/.test(error.message)
  );
});
