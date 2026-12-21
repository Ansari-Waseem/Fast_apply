(() => {
  if (window.__copilotAutofillBound) return;
  window.__copilotAutofillBound = true;

  function setNativeValue(el, value) {
    if (!el || value === undefined || value === null || value === "") return false;
    const proto = el.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor?.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function getFieldHint(el) {
    const id = el.id || "";
    const labelEl = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : el.closest("label");
    return [
      el.name,
      el.id,
      el.placeholder,
      el.getAttribute("aria-label"),
      labelEl?.textContent,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  }

  function attachBase64Pdf(fileInput, base64, fileName) {
    if (!fileInput || !base64) return false;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const file = new File([bytes], fileName || "Tailored_Resume.pdf", { type: "application/pdf" });
    const dt = new DataTransfer();
    dt.items.add(file);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "COPILOT_AUTOFILL") return false;
    const { candidate = {}, answers = {}, resumePdfBase64, fileName } = msg.payload || {};
    const nameParts = String(candidate.name || "").trim().split(/\s+/);
    const firstName = nameParts[0] || "";
    const lastName = nameParts.slice(1).join(" ") || "";

    let filledCount = 0;
    const inputs = document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]), textarea");

    for (const el of inputs) {
      if (el.type === "file") continue;
      const hint = getFieldHint(el);
      let val = "";

      if (/first.?name|given.?name/.test(hint)) val = firstName;
      else if (/last.?name|family.?name|surname/.test(hint)) val = lastName;
      else if (/full.?name|^name$|candidate.?name/.test(hint)) val = candidate.name;
      else if (/e-?mail/.test(hint)) val = candidate.email;
      else if (/phone|mobile|tel/.test(hint)) val = candidate.phone;
      else if (/linkedin/.test(hint)) val = candidate.linkedin;
      else if (/github/.test(hint)) val = candidate.github;
      else if (/portfolio|website|url/.test(hint)) val = candidate.portfolio;
      else if (/location|city/.test(hint)) val = candidate.location;
      else if (el.tagName === "TEXTAREA" && /why|fit|about|cover|summary/.test(hint)) {
        val = answers.whyGoodFit || "";
      }

      if (val && setNativeValue(el, val)) {
        filledCount += 1;
      }
    }

    let pdfAttached = false;
    if (resumePdfBase64) {
      const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
      const resumeInput =
        fileInputs.find((f) => /resume|cv/i.test(getFieldHint(f))) || fileInputs[0];
      if (resumeInput) {
        pdfAttached = attachBase64Pdf(resumeInput, resumePdfBase64, fileName);
      }
    }

    sendResponse({ filledCount, pdfAttached });
    return true;
  });
})();
