const fs = require('fs');
const path = require('path');
const vm = require('vm');

console.log("=== RUNNING FULL LEARNHUB VERIFICATION TEST ===");

// 1. Read & evaluate curriculum.js in sandboxed context
const curriculumCode = fs.readFileSync(path.join(__dirname, '../asset/curriculum.js'), 'utf8');
const context = {};
vm.createContext(context);
vm.runInContext(curriculumCode + '\n;globalThis.EDUCATIONAL_SYSTEMS = EDUCATIONAL_SYSTEMS; globalThis.SCIENCE_PIONEERS = SCIENCE_PIONEERS; globalThis.getSubjectCurriculum = getSubjectCurriculum; globalThis.getSubjectIcon = getSubjectIcon; globalThis.getPioneersForSubject = getPioneersForSubject;', context);
const { EDUCATIONAL_SYSTEMS, SCIENCE_PIONEERS, getSubjectCurriculum, getSubjectIcon, getPioneersForSubject } = context;

// TEST 1: Check Front-End Web Development Bootcamp in all educational systems
console.log("\n[1] Checking Educational Systems & Front-End Tracks:");
const countries = ["Nigeria", "Ghana", "United Kingdom", "United States", "Kenya"];
countries.forEach(c => {
  const sys = EDUCATIONAL_SYSTEMS[c];
  if (!sys) throw new Error(`Missing educational system for ${c}`);
  const hasWebDev = !!sys.levels["Front-End Web Development Bootcamp"];
  if (!hasWebDev) throw new Error(`Missing Front-End Web Development in ${c}`);
  console.log(`  ✓ ${c}: Found Front-End Web Development Bootcamp (${sys.levels["Front-End Web Development Bootcamp"].classes.length} stages)`);
});

// TEST 2: Check Front-End curriculum generation
console.log("\n[2] Checking Front-End Web Dev Curriculum Topics:");
const webSubjects = [
  "HTML5 & Semantic Markup",
  "CSS3, Flexbox & Modern Responsive Design",
  "JavaScript (ES6+) & DOM Scripting",
  "React.js & Component Architecture"
];

webSubjects.forEach(sub => {
  const curr = getSubjectCurriculum("Nigeria", "Front-End Web Development Bootcamp", "Stage 1: HTML5 & Web Fundamentals", sub);
  if (!curr || !curr.topics || curr.topics.length === 0) {
    throw new Error(`Failed to generate curriculum for ${sub}`);
  }
  const term1 = curr.topics.filter(t => (t.term || '').includes("First"));
  const term2 = curr.topics.filter(t => (t.term || '').includes("Second"));
  const term3 = curr.topics.filter(t => (t.term || '').includes("Third"));
  console.log(`  ✓ ${sub}: ${curr.topics.length} topics (Term 1: ${term1.length}, Term 2: ${term2.length}, Term 3: ${term3.length})`);
});

// TEST 3: Subject Icons
console.log("\n[3] Checking Subject Icons:");
const iconTests = [
  { name: "HTML5 & Semantic Markup", expected: "🌐" },
  { name: "CSS3, Flexbox & Modern Responsive Design", expected: "🎨" },
  { name: "JavaScript (ES6+) & DOM Scripting", expected: "⚡" },
  { name: "React.js & Component Architecture", expected: "⚛️" },
  { name: "General Mathematics", expected: "📐" },
  { name: "Biology", expected: "🌿" },
  { name: "Chemistry", expected: "🧪" }
];
iconTests.forEach(t => {
  const icon = getSubjectIcon(t.name);
  if (icon !== t.expected) throw new Error(`Icon mismatch for ${t.name}: expected ${t.expected}, got ${icon}`);
  console.log(`  ✓ ${t.name} => ${icon}`);
});

// TEST 4: Science & Web Pioneers
console.log("\n[4] Checking Science & Web Pioneers:");
console.log(`  Total Pioneers: ${SCIENCE_PIONEERS.length}`);
SCIENCE_PIONEERS.forEach(p => {
  if (!p.id || !p.name || !p.category || !p.famousQuote || !p.majorWork) {
    throw new Error(`Incomplete pioneer profile: ${JSON.stringify(p)}`);
  }
});
const webPioneers = getPioneersForSubject("JavaScript (ES6+) & DOM Scripting");
console.log(`  ✓ Found ${webPioneers.length} computer/web pioneers for JavaScript`);

// TEST 5: Check HTML Elements and Structure
console.log("\n[5] Checking HTML Elements in asset/index.html:");
const html = fs.readFileSync(path.join(__dirname, '../asset/index.html'), 'utf8');
const requiredIds = [
  'profile-edit-modal',
  'close-profile-edit-btn',
  'cancel-profile-edit-btn',
  'profile-switch-account-btn',
  'profile-edit-form',
  'edit-profile-name',
  'edit-profile-country',
  'edit-profile-level',
  'edit-profile-class',
  'edit-profile-stream',
  'lesson-prev-btn',
  'lesson-next-btn',
  'lesson-complete-toggle-btn',
  'tab-panel-code-playground',
  'code-template-select',
  'run-code-btn',
  'reset-code-btn',
  'playground-html',
  'playground-css',
  'playground-js',
  'playground-iframe',
  'pioneers-modal',
  'ai-settings-modal',
  'toast-container'
];

requiredIds.forEach(id => {
  if (!html.includes(`id="${id}"`)) {
    throw new Error(`Missing element id="${id}" in asset/index.html`);
  }
  console.log(`  ✓ id="${id}" found`);
});

// TEST 6: Check CSS Braces
console.log("\n[6] Checking CSS Balance:");
const css = fs.readFileSync(path.join(__dirname, '../asset/style.css'), 'utf8');
let openBraces = 0;
for (let i = 0; i < css.length; i++) {
  if (css[i] === '{') openBraces++;
  if (css[i] === '}') openBraces--;
  if (openBraces < 0) throw new Error(`Unexpected closing brace at index ${i}`);
}
if (openBraces !== 0) throw new Error(`Unbalanced braces in style.css: open = ${openBraces}`);
console.log(`  ✓ style.css brace balance verified (0 unclosed braces)`);

console.log("\n🎉 ALL 6 COMPREHENSIVE VERIFICATION SUITES PASSED! 🎉");
