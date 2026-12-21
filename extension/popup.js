const apiUrlInput = document.getElementById("apiUrl");
const tokenInput = document.getElementById("token");
const saveBtn = document.getElementById("saveBtn");
const autofillBtn = document.getElementById("autofillBtn");
const statusBox = document.getElementById("statusBox");
const prepBox = document.getElementById("prepBox");

function showStatus(msg) {
  statusBox.style.display = "block";
  statusBox.textContent = msg;
}

chrome.storage.local.get(["apiUrl", "token"], (items) => {
  if (items.apiUrl) apiUrlInput.value = items.apiUrl;
  if (items.token) tokenInput.value = items.token;
});

saveBtn.addEventListener("click", () => {
  const apiUrl = apiUrlInput.value.trim().replace(/\/$/, "");
  const token = tokenInput.value.trim();
  chrome.storage.local.set({ apiUrl, token }, () => {
    showStatus("Saved! Open any Apply page and click Autofill Application.");
  });
});

autofillBtn.addEventListener("click", async () => {
  const apiUrl = apiUrlInput.value.trim().replace(/\/$/, "");
  const token = tokenInput.value.trim();

  if (!token) {
    showStatus("Paste your Extension Token from the Dashboard first.");
    return;
  }

  try {
    showStatus("Fetching your tailored PDF & answers...");
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No active browser tab found.");

    const resp = await fetch(
      `${apiUrl}/api/extension/prep?url=${encodeURIComponent(tab.url || "")}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || `API error (${resp.status})`);

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });

    const result = await chrome.tabs.sendMessage(tab.id, {
      type: "COPILOT_AUTOFILL",
      payload: data,
    });

    showStatus(
      `Autofilled ${result?.filledCount ?? 0} field(s)` +
        (result?.pdfAttached ? " + attached tailored PDF ✓" : "") +
        ". Review and click Submit!"
    );

    if (data.interviewPrep?.reviseTopics?.length) {
      prepBox.style.display = "block";
      prepBox.innerHTML =
        `<strong>10-Min Prep (${data.job?.company || "Role"}):</strong><br/>` +
        data.interviewPrep.reviseTopics.map((t) => `• ${t}`).join("<br/>");
    }
  } catch (err) {
    showStatus(`Error: ${err.message}`);
  }
});
