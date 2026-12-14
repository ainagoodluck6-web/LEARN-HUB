const test = require("node:test");
const assert = require("node:assert/strict");
const { validateCurriculum, validateProfile, validateStudentState } = require("./server");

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
