"use strict";
// Only the employer-hosted top-level job forms below are supported.
function jobTarget(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  const host = u.hostname;
  const path = u.pathname.replace(/\/$/, "");
  const gh = ["boards.greenhouse.io", "job-boards.greenhouse.io", "job-boards.eu.greenhouse.io"];
  let provider, parts;
  if (gh.includes(host)) {
    provider = "Greenhouse";
    parts = path.match(/^\/([\w.-]+)\/jobs\/([0-9]+)$/);
  } else if (host === "jobs.ashbyhq.com" || host === "jobs.lever.co") {
    provider = host === "jobs.lever.co" ? "Lever" : "Ashby";
    parts = path.match(/^\/([\w.-]+)\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\/(?:application|apply))?$/i);
  }
  return parts && parts[1].length <= 100 ? {
    provider, host, company:parts[1], job:parts[2],
    key:[provider,parts[1].toLowerCase(),parts[2].toLowerCase()].join("/")
  } : null;
}

// This function runs only in the extension's isolated world, on the tab it filled.
// Never read answers to the employer's questions or click through an intermediate step.
function reviewAction(mode, expectedURL, token) {
  const stop = message => ({ok:false,message});
  const manual = "Finish on the employer’s page. No submission was requested.";
  const form = globalThis.__jobScanFilledForm;
  if (!form || !form.isConnected || form.ownerDocument !== document ||
      window.top !== window || location.href !== expectedURL || !token) return stop(manual);
  if (mode === "guard") {
    const prior = globalThis.__jobScanGuard;
    if (prior?.sent) return stop("Check the employer’s page for a previous attempt. Do not submit twice.");
    globalThis.__jobScanConsent = undefined;
    if (prior?.form === form) return {ok:true};
    const guard = {form, sent:false};
    globalThis.__jobScanGuard = guard;
    form.addEventListener("submit", () => { guard.sent = true; }, {capture:true, once:true});
    return {ok:true};
  }
  const guard = globalThis.__jobScanGuard;
  if (!guard || guard.form !== form || guard.sent) return stop("Check the employer’s page for a previous attempt. Do not submit twice.");
  const shown = el => {
    if (el.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]') ||
        el.matches(':disabled,[aria-disabled="true"]')) return false;
    const box = el.getBoundingClientRect();
    if (box.width < 4 || box.height < 4 || box.right + window.scrollX <= 0 ||
        box.bottom + window.scrollY <= 0) return false;
    for (let node=el; node; node=node.parentElement) {
      const s = getComputedStyle(node);
      if (s.visibility !== "visible" || s.display === "none" || !(Number(s.opacity)>0) ||
          s.pointerEvents === "none" || s.contentVisibility === "hidden") return false;
    }
    return true;
  };
  const finalText = el => (el.tagName === "INPUT" ? el.value : el.innerText || "").trim().replace(/\s+/g, " ");
  const finalButtons = Array.from(form.querySelectorAll("button,input[type=submit]")).filter(el =>
    el.form === form && shown(el) && /^(submit|send) (my |your )?application$/i.test(finalText(el)));
  if (finalButtons.length !== 1 || form.querySelector('input[type=password],input[autocomplete="one-time-code"]'))
    return stop(manual);
  const btn = finalButtons[0];
  if (btn.hasAttribute("formaction") || btn.hasAttribute("formmethod") || btn.hasAttribute("formtarget") ||
      form.action && new URL(form.action, location.href).origin !== location.origin ||
      form.target && form.target !== "_self" || form.method !== "post" || btn.type !== "submit" ||
      form.noValidate || btn.formNoValidate) return stop(manual);
  if (form.querySelector(":invalid,[aria-invalid=true]")) return stop("Complete the required fields on the employer’s page, then check again.");
  const items = Array.from(form.elements);
  if (mode === "review") {
    const state = {token,form,btn,items,time:Date.now(),dirty:false,action:form.action};
    globalThis.__jobScanConsent = state;
    const changed = () => { state.dirty = true; };
    for (const evt of ["change","input","reset"]) form.addEventListener(evt, changed, {once:true,capture:true});
    return {ok:true,label:finalText(btn)};
  }
  const state = globalThis.__jobScanConsent;
  globalThis.__jobScanConsent = undefined;
  if (mode !== "send" || !state || state.token !== token || state.form !== form || state.btn !== btn ||
      state.dirty || state.action !== form.action || Date.now() - state.time > 90000 ||
      state.items.length !== items.length || state.items.some((el,i)=>el !== items[i]))
    return stop("The form changed or the review expired. Check it again before sending.");
  guard.sent = true;
  btn.click();
  return {ok:true, message:"Submission requested. Check the employer’s confirmation before counting this as sent."};
}
if (typeof module !== "undefined") module.exports = {jobTarget,reviewAction};
