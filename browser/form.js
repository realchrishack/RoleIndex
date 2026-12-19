/* Runs in the extension's isolated world, in the selected top-level document.
   Keep helpers inside this function for chrome.scripting.executeScript. */
function inspectApplication(mode, profile, approved) {
  "use strict";
  const stop = message => ({fields: [], message});
  if (mode !== "preview" && mode !== "fill") return stop("Choose Preview or Fill.");
  if (mode === "fill") delete globalThis.__jobScanFilledForm;
  if (window !== window.top || !profile || typeof profile !== "object")
    return stop("Open the employer’s application in its own tab first.");

  const labels = {
    firstName: "First name", lastName: "Last name", fullName: "Full name",
    email: "Email", phone: "Phone", linkedin: "LinkedIn", portfolio: "Portfolio"
  };
  const names = new Map();
  for (const [key, variants] of Object.entries({
    firstName: ["firstname", "givenname"], lastName: ["lastname", "familyname", "surname"],
    fullName: ["name", "fullname", "firstandlastname"],
    email: ["email", "emailaddress"], phone: ["phone", "phonenumber", "mobile", "mobilephone",
      "mobilephonenumber", "mobilenumber", "telephone", "telephonenumber", "cellphone"],
    linkedin: ["linkedin", "linkedinurl", "linkedinprofile", "linkedinprofileurl", "urlslinkedin"],
    portfolio: ["portfolio", "portfoliourl", "portfoliowebsite", "urlsportfolio"]
  })) {
    for (const v of variants) names.set(v, key);
  }
  const tidy = text => String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "");
  const forLabel = text => names.get(tidy(text).replace(/(?:required|optional)$/, ""));
  const forId = value => names.get(tidy(value).replace(/^(?:jobapplication|candidate|applicant)(?=\w)/, ""));
  const allowedTypes = ["text", "email", "tel", "url"];
  const forbidden = /referr|reference|emergency|manager|parent|supervisor|previous|employer|otherperson|relative|companyname|contactperson|recruiter|confirm|password|login|consent|sponsor|salary|payrate|ethnic|veteran|gender|disab|race|eeoc|eligible|eligibility|authorize|legalname|signature|citizen|demographic|pronoun|verification|honeypot|captcha|donotfill/i;

  function visible(el) {
    if (!el.isConnected || el.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],[contenteditable="true"]'))
      return false;
    const box = el.getBoundingClientRect();
    if (box.width < 4 || box.height < 4 || box.right + window.scrollX <= 0 || box.bottom + window.scrollY <= 0)
      return false;
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility !== "visible" || style.opacity === "0" ||
          style.pointerEvents === "none" || style.contentVisibility === "hidden") return false;
    }
    return true;
  }

  function identify(el, form) {
    if (!(el instanceof HTMLInputElement) || !allowedTypes.includes(el.type) || el.form !== form ||
        el.closest("form") !== form || el.matches(":disabled") || el.readOnly || el.required && el.maxLength === 0 ||
        el.hasAttribute("list") || el.hasAttribute("aria-autocomplete") || el.getAttribute("role") ||
        !visible(el)) return null;

    const descriptors = [...(el.labels || [])].map(l => l.textContent);
    if (el.hasAttribute("aria-label")) descriptors.push(el.getAttribute("aria-label"));
    const refs = el.getAttribute("aria-labelledby");
    if (refs) {
      for (const id of refs.trim().split(/\s+/)) {
        const label = document.getElementById(id);
        if (!label) return null;
        descriptors.push(label.textContent);
      }
    }
    const legend = el.closest("fieldset")?.querySelector("legend")?.textContent;
    if ([legend, el.name, el.id, el.placeholder, el.title, el.autocomplete].some(x => forbidden.test(tidy(x))))
      return null;
    const signals = descriptors.map(forLabel);
    if (signals.some(key => !key)) return null;
    const bindings = [forId(el.name), forId(el.id)].filter(Boolean);
    if (!signals.length) {
      if (!bindings.length) return null;
      // Unassociated question text may belong to an unrelated custom field.
      const nearby = el.parentElement?.querySelector("label, .application-label");
      if (nearby && nearby !== el && !nearby.htmlFor) {
        const labelKey = forLabel(nearby.textContent);
        if (!labelKey) return null;
        signals.push(labelKey);
      }
    }
    const keys = new Set([...signals, ...bindings]);
    if (keys.size !== 1) return null;
    const key = [...keys][0];
    if ((el.type === "email" && key !== "email") || (el.type === "tel" && key !== "phone") ||
        (el.type === "url" && key !== "linkedin" && key !== "portfolio")) return null;
    const auto = (el.autocomplete || "").toLowerCase().trim().split(/\s+/).pop();
    const hints = {name:"fullName", "given-name":"firstName", "family-name":"lastName", email:"email",
                   tel:"phone", "tel-national":"phone", "tel-local":"phone"};
    if (auto && auto !== "off" && auto !== "on" &&
        !(auto === "url" && ["linkedin", "portfolio"].includes(key)) && hints[auto] !== key) return null;
    return key;
  }

  function signature(parts) {
    // Opaque, document-specific locator. No contact values are used or returned.
    let a = 2166136261, b = 5381;
    for (const ch of JSON.stringify(parts)) {
      a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
      b = Math.imul(b, 33) ^ ch.charCodeAt(0);
    }
    return (a >>> 0).toString(36) + "-" + (b >>> 0).toString(36);
  }

  function inspect(form, index) {
    if (!form.isConnected || form.querySelector('input[type="password"]') ||
        new URL(form.action || location.href, location.href).origin !== location.origin) return null;
    const controls = Array.from(form.elements);
    const candidates = [];
    let resume = false;
    for (const [position, el] of controls.entries()) {
      if (el.type === "file" && el.form === form && el.closest("form") === form) {
        const markers = [el.id, el.name, el.getAttribute("aria-label"),
          ...Array.from(el.labels || [], l => l.textContent)];
        if (markers.some(s => /^(?:(?:jobapplication|candidate|applicant))?(?:upload|attach|add)?(?:resume|cv|resumecv|cvresume)(?:file|upload|input|required|optional)*$/.test(tidy(s))))
          resume = true;
      }
      const key = identify(el, form);
      if (!key) continue;
      const id = signature([performance.timeOrigin, location.href, index, form.id, form.name,
        form.getAttribute("action"), position, el.id, el.name, el.type, key, el.getAttribute("aria-label"),
        ...Array.from(el.labels || [], l => l.textContent)]);
      candidates.push({el, key, id});
    }
    const keys = candidates.map(c => c.key);
    if (!keys.includes("email") || !(keys.includes("firstName") || keys.includes("fullName")))
      return null;
    const signal = el => /^(?:applyforthisjob|applyforthisrole|jobapplication|submitapplication|submityourapplication|submitmyapplication|applicationform|applicationfor.+)$/.test(tidy(el.textContent || el.value));
    if (!resume && !Array.from(form.querySelectorAll('h1,h2,h3,legend,button,input[type="submit"]')).some(signal) &&
        !(document.forms.length === 1 && Array.from(document.querySelectorAll("h1,h2,h3")).some(signal)))
      return null;
    if (new Set(keys).size !== keys.length || (keys.includes("fullName") && (keys.includes("firstName") || keys.includes("lastName"))))
      return {ambiguous: true};
    return {form, candidates};
  }

  function available() {
    const forms = Array.from(document.forms, inspect).filter(Boolean);
    if (forms.length !== 1 || forms[0].ambiguous) return null;
    const {form, candidates} = forms[0];
    const ready = [];
    for (const {el, key, id} of candidates) {
      const raw = profile[key];
      if (el.value !== "" || el.matches(":autofill") || typeof raw !== "string") continue;
      const value = raw.trim();
      if (!value || value.length > 500 || /[\r\n\x00]/.test(value) ||
          (el.maxLength >= 0 && value.length > el.maxLength)) continue;
      if (key === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) continue;
      if (key === "linkedin" || key === "portfolio") {
        let url;
        try { url = new URL(value); } catch { continue; }
        if (url.protocol !== "https:" || url.username || url.password ||
            (key === "linkedin" && !/(^|\.)linkedin\.com$/.test(url.hostname))) continue;
      }
      ready.push({field:{id, key, label:labels[key]}, el, value});
    }
    return {form, ready};
  }

  try {
    const preview = available();
    if (!preview) return stop("Open one application with a clear name and email section. Otherwise fill it by hand.");
    const {form, ready} = preview;
    if (!ready.length) return stop("No empty contact fields matched. Check the form and your saved details.");
    if (mode === "preview") return {fields:ready.map(r => r.field), message:"Choose what to fill."};
    if (!Array.isArray(approved) || !approved.length || new Set(approved).size !== approved.length ||
        !approved.every(id => ready.some(r => r.field.id === id)))
      return stop("The form or your selection changed. Preview it again.");

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    const changed = [];
    for (const record of ready) {
      const {el, value, field} = record;
      if (!approved.includes(field.id)) continue;
      // A previous event may have changed the form. Never follow a replacement node.
      const current = available();
      if (!current || current.form !== form ||
          !current.ready.some(r => r.field.id === field.id && r.el === el && r.value === value)) break;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", {bubbles:true, composed:true}));
      if (el.isConnected && el.form === form && el.value === value) {
        el.dispatchEvent(new Event("change", {bubbles:true}));
        changed.push(record);
      }
    }
    const fields = changed.filter(r => r.el.isConnected && r.el.form === form &&
        r.el.value === r.value && identify(r.el, form) === r.field.key).map(r => r.field);
    if (fields.length && form.isConnected) globalThis.__jobScanFilledForm = form;
    return {fields, message: fields.length === approved.length
      ? "Review the filled fields and finish any remaining questions."
      : "Some fields changed or could not be filled. Check the form by hand."};
  } catch {
    return stop("This form could not be read safely. Check it by hand before continuing.");
  }
}

if (typeof module !== "undefined" && module.exports) module.exports = {inspectApplication};
