// ===== 1. SETTINGS =====
const API_BASE = "http://localhost:8000"; // change this when the backend is online
const USE_MOCK = true;                    // true = sample data, false = real backend

// ===== 2. SAMPLE (MOCK) DATA =====
// A small drawn picture that stands in for the heatmap during testing
const MOCK_HEATMAP =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">' +
    '<rect width="400" height="300" fill="#1e3a8a"/>' +
    '<circle cx="200" cy="140" r="90" fill="#facc15" opacity="0.7"/>' +
    '<circle cx="200" cy="140" r="45" fill="#dc2626"/>' +
    '<text x="200" y="280" fill="#fff" font-size="20" text-anchor="middle">Sample heatmap</text>' +
    "</svg>"
  );

const MOCK_TEXT = {
  bert: { verdict: "FAKE", fake: 99.2, real: 0.8 },
  factchecks: [
    { claim: "Sample claim for testing", rating: "False", publisher: "Snopes", url: "https://www.snopes.com/" }
  ],
  wiki: { verdict: "SUPPORTED", evidence: "This is a sample evidence sentence from Wikipedia." },
  final: {
    verdict: "UNCERTAIN",
    confidence: 62,
    reasons: ["The BERT model and Wikipedia check disagree.", "A related claim was rated False."]
  }
};

const MOCK_IMAGE = { verdict: "FAKE", confidence: 87.5, heatmap_url: MOCK_HEATMAP };
const MOCK_VIDEO = { verdict: "REAL", confidence: 71.0, frames_checked: 10 };

const mockHistory = [
  { time: "2027-01-01 12:04", statement: "Sample old statement", verdict: "FAKE" }
];

// ===== 3. PAGE ELEMENTS =====
// Short helper: get an element by its id
const byId = (id) => document.getElementById(id);

const tabs = document.querySelectorAll(".tab");
const panels = document.querySelectorAll(".panel");
const checkButtons = document.querySelectorAll(".btn");

// ===== 4. SMALL HELPERS =====
// Creates an element with text. textContent never runs HTML, so it is safe.
function makeElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

// Turns "FAKE" into the CSS class "fake" (unknown values become "uncertain")
function verdictClass(verdict) {
  const name = String(verdict).toLowerCase();
  return ["real", "fake"].includes(name) ? name : "uncertain";
}

// Current date and time like 2027-01-01 13:15
function timeNow() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

function showError(message) {
  byId("error-box").textContent = message;
  byId("error-box").hidden = false;
}

// Removes the old result and old error message
function clearOutput() {
  byId("result").hidden = true;
  byId("error-box").hidden = true;
}

// Shows the spinner and stops double clicks while we wait
function setLoading(isLoading) {
  byId("loader").hidden = !isLoading;
  checkButtons.forEach((button) => (button.disabled = isLoading));
}

// ===== 5. TALKING TO THE BACKEND =====
// Waits a little and gives a copy of the sample data, like a real server
function mockReply(data) {
  return new Promise((resolve) => setTimeout(() => resolve(structuredClone(data)), 1000));
}

// Calls the real API. Throws an error if anything goes wrong.
async function callApi(path, options = {}) {
  // Give up after 2 minutes (videos can be slow)
  options.signal = AbortSignal.timeout(120000);
  const response = await fetch(API_BASE + path, options);
  if (!response.ok) throw new Error("Server returned " + response.status);
  return response.json();
}

function checkText(statement) {
  if (USE_MOCK) {
    mockHistory.unshift({ time: timeNow(), statement, verdict: MOCK_TEXT.final.verdict });
    return mockReply(MOCK_TEXT);
  }
  return callApi("/api/check-text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ statement })
  });
}

// Used for both image and video. type is "image" or "video".
function checkFile(type, file) {
  if (USE_MOCK) {
    const data = type === "image" ? MOCK_IMAGE : MOCK_VIDEO;
    mockHistory.unshift({ time: timeNow(), statement: file.name, verdict: data.verdict });
    return mockReply(data);
  }
  const form = new FormData();
  form.append("file", file); // the field name must be "file"
  return callApi("/api/check-" + type, { method: "POST", body: form });
}

function getHistory() {
  if (USE_MOCK) return Promise.resolve(mockHistory);
  return callApi("/api/history");
}

// ===== 6. SHOWING THE RESULT =====
// Verdict badge, confidence bar and "Why?" list (same for all three tabs)
function showVerdict(verdict, confidence, reasons) {
  const badge = byId("verdict-badge");
  badge.textContent = verdict;
  badge.className = "badge " + verdictClass(verdict);

  byId("confidence-text").textContent = confidence + "%";
  byId("confidence-fill").style.width = confidence + "%";

  byId("reasons").replaceChildren(...reasons.map((reason) => makeElement("li", reason)));
}

// The three evidence cards (text only)
function showEvidence(data) {
  byId("bert-content").replaceChildren(
    makeElement("p", "Verdict: " + data.bert.verdict),
    makeElement("p", "Fake: " + data.bert.fake + "%"),
    makeElement("p", "Real: " + data.bert.real + "%")
  );

  const factBox = byId("factcheck-content");
  factBox.replaceChildren();
  if (data.factchecks.length === 0) {
    factBox.append(makeElement("p", "No related fact-checks found."));
  }
  data.factchecks.forEach((item) => {
    const block = makeElement("div");
    block.append(
      makeElement("p", "Claim: " + item.claim),
      makeElement("p", "Rating: " + item.rating),
      makeElement("p", "Publisher: " + item.publisher)
    );
    // Only allow normal web links
    if (/^https?:\/\//i.test(item.url)) {
      const link = makeElement("a", "Read the fact-check");
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      block.append(link);
    }
    factBox.append(block);
  });

  byId("wiki-content").replaceChildren(
    makeElement("p", "Verdict: " + data.wiki.verdict),
    makeElement("p", data.wiki.evidence)
  );
}

// Fills the result area for "text", "image" or "video"
function showResult(type, data, file) {
  byId("evidence-section").hidden = type !== "text";
  byId("heatmap-section").hidden = type !== "image";

  if (type === "text") {
    showVerdict(data.final.verdict, data.final.confidence, data.final.reasons);
    showEvidence(data);
  } else if (type === "image") {
    // The image API sends no reasons, so we write a simple one here
    showVerdict(data.verdict, data.confidence, [
      `The image model's result is ${data.verdict} with ${data.confidence}% confidence.`,
      "See the heatmap returned by the model."
    ]);
    const original = byId("result-original");
    URL.revokeObjectURL(original.src); // free the previous picture
    original.src = URL.createObjectURL(file);
    byId("result-heatmap").src = data.heatmap_url;
  } else {
    showVerdict(data.verdict, data.confidence, [
      `The video model's result is ${data.verdict} with ${data.confidence}% confidence.`,
      `Frames checked: ${data.frames_checked}.`
    ]);
  }

  byId("result").hidden = false;
  byId("result").scrollIntoView({ behavior: "smooth" });
}

// ===== 7. HISTORY TABLE =====
async function loadHistory() {
  try {
    const items = await getHistory();
    const rows = items.map((item) => {
      const row = makeElement("tr");
      const resultCell = makeElement("td");
      resultCell.append(makeElement("span", item.verdict, "tag " + verdictClass(item.verdict)));
      row.append(makeElement("td", item.time), makeElement("td", item.statement), resultCell);
      return row;
    });
    if (rows.length > 0) byId("history-body").replaceChildren(...rows);
  } catch (error) {
    console.error(error); // details for us, in the browser console
    const cell = makeElement("td", "History could not be loaded.");
    cell.colSpan = 3;
    const row = makeElement("tr");
    row.append(cell);
    byId("history-body").replaceChildren(row);
  }
}

// ===== 8. RUNNING A CHECK =====
// One function for all three tabs: spinner, request, result or error
async function runCheck(type, request, file) {
  clearOutput();
  setLoading(true);
  try {
    const data = await request();
    showResult(type, data, file);
    loadHistory(); // refresh the table
  } catch (error) {
    console.error(error);
    showError("Sorry, we could not get a result. The server may be down. Please try again in a while.");
  } finally {
    setLoading(false); // runs after success and after error
  }
}

// ===== 9. EVENTS (what happens on click and file selection) =====
// Switching tabs
tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    tabs.forEach((other) => {
      other.classList.toggle("active", other === tab);
      other.setAttribute("aria-selected", other === tab);
    });
    panels.forEach((panel) => (panel.hidden = panel.id !== tab.dataset.tab));
    clearOutput();
  });
});

// Preview of the selected image or video
function setupPreview(inputId, previewId) {
  byId(inputId).addEventListener("change", () => {
    const file = byId(inputId).files[0];
    const preview = byId(previewId);
    URL.revokeObjectURL(preview.src);
    clearOutput();
    if (file) {
      preview.src = URL.createObjectURL(file);
    } else {
      preview.removeAttribute("src");
    }
    preview.hidden = !file;
  });
}
setupPreview("image-file", "image-preview");
setupPreview("video-file", "video-preview");

// Check buttons
byId("check-text").addEventListener("click", () => {
  const statement = byId("statement").value.trim();
  if (!statement) return showError("Please enter a statement first.");
  runCheck("text", () => checkText(statement));
});

byId("check-image").addEventListener("click", () => {
  const file = byId("image-file").files[0];
  if (!file || !["image/jpeg", "image/png"].includes(file.type)) {
    return showError("Please choose a JPG or PNG image first.");
  }
  runCheck("image", () => checkFile("image", file), file);
});

byId("check-video").addEventListener("click", () => {
  const file = byId("video-file").files[0];
  if (!file || file.type !== "video/mp4") {
    return showError("Please choose an MP4 video first.");
  }
  runCheck("video", () => checkFile("video", file), file);
});

// Load the history when the page opens
loadHistory();
