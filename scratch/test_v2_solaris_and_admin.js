const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

// 1. Check CSS brace balance for asset/style.css and admin/admin.css
for (const rel of ["asset/style.css", "admin/admin.css"]) {
  const css = fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  let depth = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}") depth--;
    assert.ok(depth >= 0, `Unexpected closing brace in ${rel} at ${i}`);
  }
  assert.equal(depth, 0, `Unclosed braces in ${rel}: ${depth}`);
  console.log(`✓ ${rel} braces balanced`);
}

// 2. Test LearnHub AI V2.0 Solaris in sandboxed browser mock
const store = {};
const mockEl = id => ({
  id,
  style: {},
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  setAttribute() {},
  getAttribute: () => null,
  addEventListener() {},
  querySelector: () => null,
  querySelectorAll: () => [],
  replaceChildren() {},
  appendChild() {},
  innerHTML: "",
  textContent: "",
  value: ""
});
const domListeners = {};
const context = {
  console,
  URL,
  AbortController,
  setTimeout,
  clearTimeout,
  navigator: { onLine: false }, // Test offline built-in V2.0 Solaris path deterministically
  localStorage: {
    getItem: k => store[k] || null,
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  },
  document: {
    getElementById: mockEl,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => mockEl("created"),
    addEventListener: (ev, fn) => { domListeners[ev] = fn; },
    documentElement: mockEl("html"),
    body: mockEl("body")
  },
  window: { addEventListener() {}, location: { protocol: "http:" } },
  fetch: async () => { throw new Error("offline test"); }
};
context.globalThis = context;
vm.createContext(context);

vm.runInContext(fs.readFileSync(path.join(__dirname, "../asset/curriculum.js"), "utf8"), context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../asset/calculator-core.js"), "utf8"), context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../asset/app.js"), "utf8") + "\n;globalThis.generateAIResponse = generateAIResponse;", context);

(async () => {
  const cases = [
    ["hello", /LearnHub AI V2\.0 Solaris/i],
    ["who are you?", /LearnHub AI V2\.0 Solaris/i],
    ["25% of 400", /100/],
    ["differentiate 3x^2 + 4x - 7", /6x \+4|6x\+4/],
    ["2x + y = 7, x - y = 2", /x = .*3.*y = .*1/s],
    ["simple interest principal 5000 rate 5 time 2", /500\.00/],
    ["What is photosynthesis?", /6CO₂ \+ 6H₂O/],
    ["How does CSS flexbox work?", /display:\s*flex/],
    ["Who was Albert Einstein?", /Albert Einstein/i],
    ["Explain artificial intelligence", /Machine Learning/i],
    ["convert 100 C to F", /212 °F/],
    ["thank you", /welcome/i]
  ];

  for (const [prompt, pattern] of cases) {
    const reply = await context.generateAIResponse(prompt, "tutor", [], "General");
    assert.match(reply, pattern, `Prompt "${prompt}" failed match: ${reply}`);
    console.log(`✓ AI V2.0 Solaris answered "${prompt}"`);
  }

  // 3. Test Admin Stock Market SVG Chart rendering
  const adminContext = {
    console,
    document: {
      getElementById: mockEl,
      querySelectorAll: () => [],
      addEventListener() {}
    },
    window: { confirm: () => true },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    api: async () => ({})
  };
  adminContext.globalThis = adminContext;
  vm.createContext(adminContext);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../admin/admin.js"), "utf8") + "\n;globalThis.buildStockChartSvg = buildStockChartSvg;",
    adminContext
  );

  const { buildLearningMarketModel } = require("../server");
  const sampleMarket = buildLearningMarketModel({
    days: 7,
    dailyRows: [{ day: new Date().toISOString().slice(0, 10), lessons: 5, quizzes: 2, assignments: 1, signups: 1, avgScore: 80 }],
    cohorts: [{ label: "SSS 1", students: 5, lessons: 12, quizAvg: 80 }]
  });
  const areaSvg = adminContext.buildStockChartSvg(sampleMarket, "area", "test-area");
  const candleSvg = adminContext.buildStockChartSvg(sampleMarket, "candles", "test-candles");
  assert.match(areaSvg, /<svg class="market-svg"/);
  assert.match(areaSvg, /<path d="M /);
  assert.match(candleSvg, /<rect /);
  console.log("✓ Admin stock-market SVG charts (Area & Candlesticks) rendered cleanly");

  console.log("ALL V2.0 SOLARIS & ADMIN CSS/SVG CHECKS PASSED!");
})();
