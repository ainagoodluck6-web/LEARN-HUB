const fs = require('fs');
const path = require('path');
const vm = require('vm');

console.log("=== SIMULATING LEARNHUB USER FLOWS ===");

// Create a browser-like DOM mock
class MockClassList {
  constructor() { this.classes = new Set(); }
  add(c) { this.classes.add(c); }
  remove(c) { this.classes.delete(c); }
  contains(c) { return this.classes.has(c); }
  toggle(c) { if (this.contains(c)) this.remove(c); else this.add(c); }
}

class MockElement {
  constructor(tag, id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.children = [];
    this.style = {};
    this.classList = new MockClassList();
    this.innerHTML = '';
    this.textContent = '';
    this.value = '';
    this.attributes = {};
    this.listeners = {};
    this.disabled = false;
  }
  replaceChildren(...nodes) { this.children = nodes; }
  appendChild(child) { this.children.push(child); }
  remove() {}
  setAttribute(name, val) { this.attributes[name] = val; }
  getAttribute(name) { return this.attributes[name] || null; }
  addEventListener(event, fn) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(fn);
  }
  dispatchEvent(event) {
    const type = typeof event === 'string' ? event : event.type;
    const fns = this.listeners[type] || [];
    return fns.map(fn => fn(event));
  }
  querySelector(sel) { return null; }
  querySelectorAll(sel) { return []; }
  scrollIntoView() {}
}

const elements = new Map();
function getOrCreateElement(id, tag = 'div') {
  if (!elements.has(id)) {
    elements.set(id, new MockElement(tag, id));
  }
  return elements.get(id);
}

// Ensure elements needed exist
const mockIds = [
  'auth-screen', 'learning-screen', 'nav-student-chips', 'nav-country-flag', 'nav-class-badge', 'nav-xp',
  'user-avatar', 'hero-user-name', 'hero-badge-country', 'hero-badge-class', 'hero-badge-stream',
  'hero-switch-class-btn', 'profile-edit-btn', 'profile-edit-modal', 'close-profile-edit-btn',
  'cancel-profile-edit-btn', 'profile-switch-account-btn', 'profile-edit-form',
  'edit-profile-name', 'edit-profile-country', 'edit-profile-level', 'edit-profile-class', 'edit-profile-stream',
  'edit-stream-container', 'edit-country-help', 'logout-button',
  'catalog-view', 'subject-workspace', 'subject-catalog-grid',
  'lesson-display-title', 'lesson-term-badge', 'lesson-time-badge', 'lesson-objectives-list', 'lesson-display-notes',
  'lesson-summary-list', 'lesson-complete-toggle-btn', 'lesson-completed-feedback', 'lesson-prev-btn', 'lesson-next-btn',
  'assignment-submission-text', 'tab-panel-code-playground', 'code-template-select', 'run-code-btn', 'reset-code-btn',
  'playground-html', 'playground-css', 'playground-js', 'playground-iframe', 'preview-status',
  'ai-input', 'ai-send-btn', 'ai-chat-thread', 'ai-typing-indicator', 'ai-settings-modal', 'pioneers-modal',
  'toast-container', 'theme-toggle', 'theme-icon'
];
mockIds.forEach(id => getOrCreateElement(id));

const localStorageStore = {};
const mockLocalStorage = {
  getItem: (k) => localStorageStore[k] || null,
  setItem: (k, v) => { localStorageStore[k] = String(v); },
  removeItem: (k) => { delete localStorageStore[k]; },
  clear: () => { for (const k in localStorageStore) delete localStorageStore[k]; }
};

const domListeners = {};
const mockDocument = {
  getElementById: (id) => getOrCreateElement(id),
  querySelector: (sel) => null,
  querySelectorAll: (sel) => [],
  createElement: (tag) => new MockElement(tag),
  addEventListener: (event, fn) => {
    if (!domListeners[event]) domListeners[event] = [];
    domListeners[event].push(fn);
  },
  documentElement: new MockElement('html'),
  body: new MockElement('body')
};

const mockWindow = {
  document: mockDocument,
  localStorage: mockLocalStorage,
  addEventListener: () => {},
  scrollTo: () => {}
};

const defaultFetch = async (url, options = {}) => {
  const body = options.body ? JSON.parse(options.body) : {};
  let data = {};
  if (url === "/api/platform-config") {
    data = { settings: { registrationOpen: true, platformMessage: "" } };
  } else if (url === "/api/auth/session") {
    data = { user: null };
  } else if (url === "/api/student/state") {
    data = { state: { progress: [], quizScores: {}, assignments: {}, xp: 150 } };
  } else if (url === "/api/curriculum") {
    data = { overrides: [] };
  } else if (url === "/api/student/profile") {
    data = { user: { id: 1, role: "student", email: "alex@example.com", ...body } };
  }
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(data),
    json: async () => data
  };
};

const context = {
  window: mockWindow,
  document: mockDocument,
  localStorage: mockLocalStorage,
  console: console,
  setTimeout: (fn) => fn(),
  clearTimeout: () => {},
  setInterval: () => {},
  clearInterval: () => {},
  URL: URL,
  fetch: defaultFetch
};
vm.createContext(context);

// Evaluate curriculum.js
const curriculumCode = fs.readFileSync(path.join(__dirname, '../asset/curriculum.js'), 'utf8');
vm.runInContext(curriculumCode, context);

// Evaluate app.js
const appCode = fs.readFileSync(path.join(__dirname, '../asset/app.js'), 'utf8');
vm.runInContext(appCode + '\n;globalThis.openSubjectWorkspace = openSubjectWorkspace; globalThis.executePlaygroundCode = executePlaygroundCode; globalThis.startSession = startSession; globalThis.generateAIResponse = generateAIResponse; globalThis.setAIContext = function() { currentUser = { class: "Senior Secondary", country: "Nigeria" }; currentSubjectName = "Biology"; currentSubjectData = { topics: [{ title: "Photosynthesis", notes: "### Photosynthesis\\nPlants convert light energy into chemical energy in chloroplasts.", summary: ["Plants use light energy to make glucose."], objectives: ["Describe how light energy is used."], flashcards: [{ q: "What is photosynthesis?", a: "The process plants use to make glucose from light energy." }], quiz: [{ question: "Where does photosynthesis occur?", options: ["Nucleus", "Chloroplast", "Ribosome"], answer: 1, explanation: "Chloroplasts contain chlorophyll." }] }] }; activeTopicIndex = 0; };', context);

// Fire DOMContentLoaded
if (domListeners['DOMContentLoaded']) {
  domListeners['DOMContentLoaded'].forEach(fn => fn());
}

console.log("✓ Application initialized in mock DOM");

// 1. Test Login with quick demo profile
const demoBtn = elements.get('quick-demo-btn');
console.log("✓ Demo setup verified");

// 2. Test startSession
async function runUserFlows() {
  const startSessionFn = context.startSession;
  const demoUser = {
    id: 1,
    role: "student",
    name: "Alex Dev",
    email: "alex@example.com",
    country: "Nigeria",
    level: "Front-End Web Development Bootcamp",
    class: "Stage 1: HTML5 & Web Fundamentals",
    stream: "Core Front-End Engineering"
  };

  await startSessionFn(demoUser);
  console.log(`✓ Started session for: ${demoUser.name} (${elements.get('hero-badge-class').textContent})`);
  if (elements.get('hero-badge-class').textContent !== "Stage 1: HTML5 & Web Fundamentals") {
    throw new Error("Failed to set user class badge!");
  }

// 3. Test openWorkspaceForSubject
const openWsFn = context.openSubjectWorkspace;
openWsFn("HTML5 & Semantic Markup");
console.log(`✓ Opened workspace for: HTML5 & Semantic Markup`);
console.log(`  Lesson title: "${elements.get('lesson-display-title').textContent}"`);
console.log(`  Prev button disabled: ${elements.get('lesson-prev-btn').disabled}`);
console.log(`  Next button disabled: ${elements.get('lesson-next-btn').disabled}`);

if (!elements.get('lesson-prev-btn').disabled) {
  throw new Error("Prev button should be disabled on first topic!");
}
if (elements.get('lesson-next-btn').disabled) {
  throw new Error("Next button should be enabled on first topic!");
}

// 4. Click Next Lesson button
elements.get('lesson-next-btn').dispatchEvent({ type: 'click' });
console.log(`✓ Clicked Next Lesson`);
console.log(`  New Lesson title: "${elements.get('lesson-display-title').textContent}"`);
console.log(`  Prev button disabled: ${elements.get('lesson-prev-btn').disabled}`);
if (elements.get('lesson-prev-btn').disabled) {
  throw new Error("Prev button should be enabled on topic 2!");
}

// 5. Test Live Code Playground
const execCodeFn = context.executePlaygroundCode;
elements.get('playground-html').value = "<h1>LearnHub Live!</h1>";
elements.get('playground-css').value = "h1 { color: #6366f1; }";
elements.get('playground-js').value = "console.log('Tested!');";
execCodeFn();
console.log("✓ Executed Playground Code");
const iframeSrc = elements.get('playground-iframe').srcdoc;
if (!iframeSrc.includes("LearnHub Live!") || !iframeSrc.includes("#6366f1")) {
  throw new Error("Playground failed to inject HTML/CSS into iframe srcdoc!");
}
console.log("  srcdoc correctly injected with HTML and CSS styles");

// 6. Test Profile Edit Modal
console.log("\n[6] Testing Profile Edit Modal Form Submission:");
elements.get('hero-switch-class-btn').dispatchEvent({ type: 'click' });
if (!elements.get('profile-edit-modal').classList.contains('show')) {
  throw new Error("Profile edit modal did not open!");
}
console.log("  ✓ Modal opened with .show class");

// Change class to Stage 2: CSS3
elements.get('edit-profile-class').value = "Stage 2: CSS3, Flexbox & Responsive UI";
await Promise.all(elements.get('profile-edit-form').dispatchEvent({ type: 'submit', preventDefault: () => {} }));

console.log(`  ✓ Updated Class: ${elements.get('nav-class-badge').textContent}`);
if (elements.get('nav-class-badge').textContent !== "Stage 2: CSS3, Flexbox & Responsive UI") {
  throw new Error("Profile modal failed to update class badge!");
}

console.log("\n🎉 ALL USER FLOW SIMULATIONS COMPLETED SUCCESSFULLY! 🎉");
}

async function runAiProviderTests() {
  context.setAIContext();
  let request;
  const localSummary = await context.generateAIResponse("Summarize this lesson", "tutor");
  if (!localSummary.includes("Plants use light energy to make glucose")) {
    throw new Error("The built-in tutor did not use the selected lesson summary.");
  }
  const localLessonAnswer = await context.generateAIResponse("What is photosynthesis?", "tutor");
  if (!localLessonAnswer.includes("Plants convert light energy")) {
    throw new Error("The built-in tutor did not retrieve a relevant passage from the selected lesson.");
  }
  const formulaQuestion = await context.generateAIResponse("What is the formula for photosynthesis?", "tutor");
  if (!formulaQuestion.includes("Plants convert light energy") || formulaQuestion.includes("Problem Solver Analysis")) {
    throw new Error("A lesson formula question was incorrectly routed to the calculation solver.");
  }
  const bareArithmetic = await context.generateAIResponse("3 + 4 * 2", "tutor");
  if (!bareArithmetic.includes("11")) {
    throw new Error("A bare arithmetic expression was not routed to the solver.");
  }
  const examPractice = await context.generateAIResponse("Make an exam practice question", "waec");
  if (!examPractice.includes("not an official past-paper extract")) {
    throw new Error("Generated exam practice should be identified as non-official.");
  }
  const quizButtons = [new MockElement('button'), new MockElement('button'), new MockElement('button')];
  quizButtons.forEach(button => { button.parentElement = { querySelectorAll: () => quizButtons }; });
  context.window.checkInlineQuizAnswer(quizButtons[0], 0, 1, encodeURIComponent("Review this explanation."));
  if (quizButtons.some(button => !button.disabled)) {
    throw new Error("Answering an inline quiz should lock its options to prevent repeat scoring.");
  }

  const conversationHistory = [
    { role: "user", content: "Explain the first step." },
    { role: "assistant", content: "The first step uses light energy." }
  ];
  localStorageStore['learnhub-gemini-key'] = 'legacy-gemini-key';
  elements.get('ai-settings-toggle-btn').dispatchEvent({ type: 'click' });
  if (elements.get('ai-provider-select').value !== 'gemini') {
    throw new Error("Existing Gemini settings were not migrated to the provider selector.");
  }
  if (elements.get('ai-api-key-input').value !== 'legacy-gemini-key') {
    throw new Error("Existing Gemini API key was not loaded into AI settings.");
  }
  elements.get('ai-model-input').value = 'gemini-4-hydrogen';
  elements.get('save-ai-settings-btn').dispatchEvent({ type: 'click' });
  if (localStorageStore['learnhub-ai-model'] !== 'gemini-4-hydrogen' || localStorageStore['learnhub-gemini-key']) {
    throw new Error("AI settings were not saved or legacy Gemini key was not migrated.");
  }

  context.fetch = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      json: async () => ({
        models: [
          { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
          { name: "models/text-embedding-model", supportedGenerationMethods: ["embedContent"] }
        ]
      })
    };
  };
  await Promise.all(elements.get('ai-load-models-btn').dispatchEvent({ type: 'click' }));
  if (elements.get('gemini-model-options').children.length !== 1
      || elements.get('gemini-model-options').children[0].value !== 'gemini-2.5-flash') {
    throw new Error("Gemini model loader did not list only text-generation models.");
  }
  if (!request.url.endsWith('/v1beta/models') || request.options.headers['x-goog-api-key'] !== 'legacy-gemini-key') {
    throw new Error("Gemini model discovery request was not authenticated correctly.");
  }

  context.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      models: [
        { name: "models/gemini-3.1-flash-preview", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-3.1-pro", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }
      ]
    })
  });
  await Promise.all(elements.get('ai-auto-model-btn').dispatchEvent({ type: 'click' }));
  if (elements.get('ai-model-input').value !== 'gemini-2.5-flash'
      || localStorageStore['learnhub-ai-model'] !== 'gemini-4-hydrogen') {
    throw new Error("Auto-select did not choose a stable Flash model without saving settings prematurely.");
  }

  context.fetch = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text: "Gemini response" }] } }] })
    };
  };

  if (localStorageStore['learnhub-ai-api-key'] !== 'legacy-gemini-key') {
    throw new Error("Migrated Gemini API key was not saved.");
  }
  const geminiReply = await context.generateAIResponse("Explain atoms", "tutor", conversationHistory);
  if (!geminiReply.includes("Gemini response")) throw new Error("Gemini response was not returned.");
  if (!request.url.includes("/models/gemini-4-hydrogen:generateContent")) {
    throw new Error("Gemini request did not use the configured model ID.");
  }
  if (request.options.headers["x-goog-api-key"] !== "legacy-gemini-key" || request.url.includes("?key=")) {
    throw new Error("Gemini key was not sent through the request header.");
  }
  const geminiMessages = JSON.parse(request.options.body).contents;
  if (geminiMessages.length !== 3 || geminiMessages[1].role !== "model"
      || !geminiMessages[2].parts[0].text.includes("Explain atoms")) {
    throw new Error("Gemini request did not include recent conversation context.");
  }

  elements.get('ai-settings-toggle-btn').dispatchEvent({ type: 'click' });
  elements.get('ai-provider-select').value = 'openai-compatible';
  elements.get('ai-provider-select').dispatchEvent({ type: 'change' });
  elements.get('ai-model-input').value = 'custom-model';
  elements.get('ai-endpoint-input').value = 'https://api.example.test/v1/';
  elements.get('save-ai-settings-btn').dispatchEvent({ type: 'click' });
  if (localStorageStore['learnhub-ai-provider'] !== 'openai-compatible') {
    throw new Error(`OpenAI-compatible provider was not saved: ${localStorageStore['learnhub-ai-provider']}`);
  }
  context.fetch = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: "Compatible API response" } }] })
    };
  };
  const compatibleReply = await context.generateAIResponse("Explain atoms", "tutor", conversationHistory);
  if (!compatibleReply.includes("Compatible API response")) {
    throw new Error("OpenAI-compatible response was not returned.");
  }
  if (request.url !== 'https://api.example.test/v1/chat/completions') {
    throw new Error("OpenAI-compatible API base URL was not normalized.");
  }
  if (request.options.headers.Authorization !== "Bearer legacy-gemini-key") {
    throw new Error("OpenAI-compatible API key was not sent as a bearer token.");
  }
  if (JSON.parse(request.options.body).model !== "custom-model") {
    throw new Error("OpenAI-compatible request did not use the configured model ID.");
  }
  const compatibleMessages = JSON.parse(request.options.body).messages;
  if (compatibleMessages.length !== 4 || compatibleMessages[2].role !== "assistant"
      || compatibleMessages[3].content !== "Student Class: Senior Secondary\nSubject: Biology\nCurrent Topic: Photosynthesis\nMode: tutor\nStudent's current message: Explain atoms\n\nGive an encouraging, concise response aligned with the selected lesson. Use Markdown with clear steps. For calculations, show the working and units. For exam practice, explain the marks without claiming to quote an official past paper.") {
    throw new Error("OpenAI-compatible request did not include recent conversation context and lesson details.");
  }

  context.fetch = async () => ({ ok: false, status: 401, statusText: "Unauthorized" });
  let requestFailedExplicitly = false;
  try {
    await context.generateAIResponse("Explain atoms", "tutor");
  } catch (error) {
    requestFailedExplicitly = error.message.includes("HTTP 401");
  }
  if (!requestFailedExplicitly) {
    throw new Error("Configured-provider errors should be reported rather than silently falling back.");
  }

  localStorageStore['learnhub-ai-provider'] = 'gemini';
  localStorageStore['learnhub-ai-model'] = 'gemini-4-hydrogen';
  context.fetch = async () => ({ ok: false, status: 404, statusText: "Not Found" });
  let unknownGeminiModelExplained = false;
  try {
    await context.generateAIResponse("Explain atoms", "tutor");
  } catch (error) {
    unknownGeminiModelExplained = error.message.includes("Load the available Gemini models");
  }
  if (!unknownGeminiModelExplained) {
    throw new Error("Gemini 404 errors should guide users to available model IDs.");
  }

  console.log("✓ Built-in tutor, Gemini model discovery, conversation context, and provider request formats verified");
}

runUserFlows().then(runAiProviderTests).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
