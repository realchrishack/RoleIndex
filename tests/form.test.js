"use strict";

const {test, afterEach} = require("node:test");
const assert = require("node:assert/strict");
const {inspectApplication} = require("../browser/form.js");
// Exercise the same self-contained function boundary as the extension injection.
const run = Function("return (" + inspectApplication.toString() + ")")();
const profile = {
  firstName: "A", lastName: "B", fullName: "A B", phone: "1",
  email: "unit@example.invalid", linkedin: "https://www.linkedin.com/in/unit",
  portfolio: "https://example.invalid/"
};

class Control {
  constructor(name, label, type = "text", attrs = {}) {
    this.name = this.id = name;
    this.type = type;
    this.attrs = attrs;
    this.labels = label == null ? [] : [{textContent:label}];
    this.isConnected = true;
    this.maxLength = -1;
    this.events = [];
    this.data = "";
  }
  get value() { return this.data; }
  set value(value) { this.data = value; }
  hasAttribute(key) { return key in this.attrs; }
  getAttribute(key) { return this.attrs[key] ?? null; }
  closest(query) {
    if (query === "form") return this.form;
    if (query === "fieldset") return null;
    return this.hidden ? this : null;
  }
  matches(query) {
    return query === ":disabled" ? this.disabled : query === ":autofill" && this.autofilled;
  }
  getBoundingClientRect() { return {height:25, width:80, bottom:100, right:100}; }
  dispatchEvent(event) {
    this.events.push(event.type);
    this.changes?.(event);
    return true;
  }
}

function addForm(controls, signal = "Submit application") {
  const form = {
    elements: controls,
    isConnected:true,
    action:location.href,
    getAttribute(name) { return name === "action" ? this.action : null; },
    querySelector() { return controls.find(el => el.type === "password"); },
    querySelectorAll() { return signal ? [{textContent:signal}] : []; },
    requestSubmit() { throw Error("Unexpected form submission"); }
  };
  for (const el of controls) el.form = form;
  document.forms.push(form);
  return form;
}

function setup(controls, signal) {
  globalThis.window = {scrollX:0, scrollY:0};
  window.top = window;
  globalThis.location = new URL("https://example.invalid/application");
  globalThis.document = {forms:[], querySelectorAll:() => [], getElementById:() => null};
  globalThis.HTMLInputElement = Control;
  globalThis.getComputedStyle = el => ({
    display:el.cssHidden ? "none" : "block", pointerEvents:"auto", visibility:"visible", opacity:"1"
  });
  return addForm(controls, signal);
}

afterEach(() => {
  for (const name of ["window","location","document","HTMLInputElement","getComputedStyle","__jobScanFilledForm"])
    delete globalThis[name];
});

function basic() {
  return [new Control("first_name", "First name *"), new Control("email", "Email address", "email")];
}
const ids = () => run("preview", profile).fields.map(f => f.id);

test("preview is read only and fill touches only approved fields", () => {
  const [name, email] = basic();
  const form = setup([name, email, new Control("candidate[lastName]", "Last name (optional)")]);
  const preview = run("preview", profile);
  assert.deepEqual(preview.fields.map(f => f.key), ["firstName", "email", "lastName"]);
  assert.equal(name.value, "");
  assert.equal(email.value, "");
  assert.equal(globalThis.__jobScanFilledForm, undefined);
  assert.equal(JSON.stringify(preview).includes(profile.email), false);
  const result = run("fill", profile, [preview.fields[1].id]);
  assert.deepEqual(result.fields, [preview.fields[1]]);
  assert.deepEqual(email.events, ["input", "change"]);
  assert.equal(email.value, profile.email);
  assert.equal(name.value, "");
  assert.equal(globalThis.__jobScanFilledForm, form);
  assert.equal(run("fill", profile, [preview.fields[1].id]).fields.length, 0);
  assert.equal(globalThis.__jobScanFilledForm, undefined);
});

test("full name, phone, and profile URLs with a résumé upload", () => {
  const file = new Control("resume", "Résumé / CV", "file");
  const controls = [new Control("name", "Full name"), new Control("email", null, "email"),
    new Control("phone", "Phone number", "tel"), new Control("urls[LinkedIn]", "LinkedIn URL", "url"),
    new Control("portfolio", "Portfolio"), file];
  setup(controls, "");
  const fields = run("fill", profile, ids()).fields;
  assert.deepEqual(fields.map(f => f.key), ["fullName", "email", "phone", "linkedin", "portfolio"]);
  assert.equal(file.value, "");
  assert.deepEqual(file.events, []);
});

test("leave complex questions, prior data and restricted controls untouched", () => {
  const extras = [
    new Control("phone", "Emergency contact phone"),
    new Control("salary", "Phone"),
    new Control("last_name", "Last name", "hidden"),
    new Control("legal_name", "Name"),
    new Control("consent", "Name", "checkbox"),
    new Control("first_name", "First name", "radio"),
    new Control("work_eligibility", "Email"),
    new Control("gender", "Email"),
    new Control("phone", "Why do you want this job?"),
    new Control("question_1", "What is your phone number?"),
    new Control("other", "Email", "text", {"aria-label": "Email for your reference"}),
    new Control("linkedin", "LinkedIn", "text", {role:"combobox"}),
    ...["hidden","cssHidden","readOnly","disabled","autofilled"].map(
      prop => Object.assign(new Control("phone", "Phone"), {[prop]:true}))
  ];
  const existing = new Control("portfolio", "Portfolio");
  existing.value = "unchanged";
  setup([...basic(), ...extras, existing]);
  assert.deepEqual(run("fill", profile, ids()).fields.map(f => f.key), ["firstName", "email"]);
  assert.ok(extras.every(el => el.value === "" && !el.events.length));
  assert.equal(existing.value, "unchanged");
});

test("reject unsupported or ambiguous contexts", () => {
  setup(basic(), "Subscribe");
  assert.deepEqual(ids(), []);
  setup([...basic(), new Control("x", "Email")]);
  assert.deepEqual(ids(), []);
  setup(basic());
  addForm(basic());
  assert.deepEqual(ids(), []);
  setup([...basic(), new Control("pass","Password","password")]);
  assert.deepEqual(ids(), []);
  const form = setup(basic());
  form.action = "https://other.invalid/apply";
  assert.deepEqual(ids(), []);
  setup(basic());
  window.top = {};
  assert.deepEqual(ids(), []);
});

test("stale or missing selection cannot overwrite user edits or changed fields", () => {
  const [first, email] = basic();
  setup([first, email]);
  const before = ids();
  assert.deepEqual(run("fill", profile, []).fields, []);
  assert.deepEqual(run("fill", profile, ["wrong"]).fields, []);
  assert.deepEqual(run("submit", profile, before).fields, []);
  first.value = "typed";
  assert.deepEqual(run("fill", profile, before).fields, []);
  assert.equal(first.value, "typed");
  assert.equal(email.value, "");
  first.value = "";
  email.labels = [{textContent:"Referrer email"}];
  assert.deepEqual(run("fill", profile, before).fields, []);
  assert.equal(first.value, "");
  email.labels = [{textContent:"Email address"}];
  location.pathname = "/another-application";
  assert.deepEqual(run("fill", profile, before).fields, []);
});

test("skip invalid or overlong contact values", () => {
  const [name, email] = basic();
  name.maxLength = 0;
  setup([name, email, new Control("linkedin", "LinkedIn"), new Control("portfolio", "Portfolio")]);
  const invalid = {...profile, email:"invalid", linkedin:"https://badlinkedin.com", portfolio:"javascript:void(0)"};
  assert.deepEqual(run("preview", invalid).fields, []);
});

test("stop when the page replaces a field during the first change", () => {
  const controls = basic();
  const form = setup(controls);
  const before = ids();
  controls[0].changes = () => {
    const replacement = basic()[1];
    replacement.form = form;
    controls[1] = replacement;
  };
  assert.equal(run("fill", profile, before).fields.length, 1);
  assert.equal(controls[1].value, "");
});

test("selected contact fields pass through to review and a single confirmed click", () => {
  const {reviewAction}=require("../browser/gate.js");
  const [first,email]=basic();
  const phone=new Control("phone","Phone","tel");
  const form=setup([first,email,phone]);
  const handlers={};
  let clicks=0;
  form.ownerDocument=document;
  form.method="post";
  form.addEventListener=(type,fn)=>{handlers[type]=fn;};
  const button={type:"submit",tagName:"BUTTON",form,innerText:"Submit application",
    textContent:"Submit application",hasAttribute:()=>false,matches:()=>false,
    closest:()=>null,getBoundingClientRect:()=>({width:100,height:25,right:130,bottom:70}),
    click(){clicks++;handlers.submit();}};
  form.querySelectorAll=()=>[button];
  const preview=run("preview",profile,[]);
  const checked=preview.fields.filter(f=>f.key!=="phone");
  const selected=Object.fromEntries(checked.map(f=>[f.key,profile[f.key]]));
  assert.equal(run("fill",selected,checked.map(f=>f.id)).fields.length,2);
  assert.equal(first.value,profile.firstName);
  assert.equal(email.value,profile.email);
  assert.equal(phone.value,"");
  assert.ok(reviewAction("guard",location.href,"start").ok);
  assert.ok(reviewAction("review",location.href,"check").ok);
  handlers.change();
  assert.equal(reviewAction("send",location.href,"check").ok,false);
  assert.ok(reviewAction("review",location.href,"confirm").ok);
  assert.equal(clicks,0);
  assert.ok(reviewAction("send",location.href,"confirm").ok);
  assert.equal(reviewAction("send",location.href,"confirm").ok,false);
  assert.equal(clicks,1);
  delete globalThis.__jobScanConsent;
  delete globalThis.__jobScanGuard;
});
