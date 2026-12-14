const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

test("student curriculum uses matching admin overrides", () => {
  const context = vm.createContext({});
  const source = fs.readFileSync(path.join(__dirname, "asset", "curriculum.js"), "utf8");
  vm.runInContext(source, context);
  vm.runInContext(`
    let curriculumOverrides = [{
      country: "Nigeria",
      education_level: "Senior Secondary (SSS)",
      class_name: "SSS 1",
      subject_name: "Biology",
      icon: "🧬",
      category: "science",
      description: "Admin-edited biology curriculum.",
      topics: [{ title: "Custom cell topic", term: "First Term" }]
    }];
    globalThis.readCurriculum = getSubjectCurriculum;
  `, context);

  const curriculum = context.readCurriculum(
    "Nigeria",
    "Senior Secondary (SSS)",
    "SSS 1",
    "Biology"
  );
  assert.equal(curriculum.description, "Admin-edited biology curriculum.");
  assert.equal(curriculum.topics[0].title, "Custom cell topic");
});

test("lesson notes keep curated content and add subject-specific study guidance", () => {
  const context = vm.createContext({});
  const source = fs.readFileSync(path.join(__dirname, "asset", "curriculum.js"), "utf8");
  vm.runInContext(source, context);

  const originalNotes = vm.runInContext(
    `SUBJECT_CATALOG["English Language"].topics["SSS 1"][0].notes.trim()`,
    context
  );
  const curriculum = vm.runInContext(
    `getSubjectCurriculum("Nigeria", "Senior Secondary (SSS)", "SSS 1", "English Language")`,
    context
  );
  const notes = curriculum.topics[0].notes;

  assert.ok(notes.startsWith(originalNotes));
  assert.match(notes, /Detailed study guide: Parts of Speech/);
  assert.match(notes, /Examine examples in context/);
  assert.match(notes, /Test your understanding/);
});

test("generated subjects receive detailed lesson notes", () => {
  const context = vm.createContext({});
  const source = fs.readFileSync(path.join(__dirname, "asset", "curriculum.js"), "utf8");
  vm.runInContext(source, context);

  const curriculum = vm.runInContext(
    `getSubjectCurriculum("Nigeria", "Senior Secondary (SSS)", "SSS 1", "Astronomy and Space")`,
    context
  );
  const notes = curriculum.topics[0].notes;

  assert.match(notes, /Detailed study guide: Foundations & Core Principles of Astronomy and Space/);
  assert.match(notes, /Define the idea, explain its main rule or purpose/);
  assert.match(notes, /Can you explain .* in your own words/);
});
