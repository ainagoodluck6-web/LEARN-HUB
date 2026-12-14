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
