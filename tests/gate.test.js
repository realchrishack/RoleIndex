"use strict";
const {test,afterEach}=require("node:test");
const assert=require("node:assert/strict");
const {jobTarget,reviewAction}=require("../browser/gate.js");
const url="https://job-boards.greenhouse.io/unit/jobs/100";
function fixture(){
  delete globalThis.__jobScanGuard;
  delete globalThis.__jobScanConsent;
  globalThis.window={scrollX:0,scrollY:0};window.top=window;
  globalThis.location=new URL(url);
  globalThis.document={};
  globalThis.getComputedStyle=()=>({display:"block",visibility:"visible",opacity:"1"});
  const listeners={};
  const button={type:"submit",innerText:"Submit application",tagName:"BUTTON",
    hasAttribute:()=>false,matches:()=>false,closest:()=>false,getBoundingClientRect:()=>({width:90,height:24,right:100,bottom:120}),
    clicks:0,click(){this.clicks++;}};
  const form=globalThis.__jobScanFilledForm={ownerDocument:document,isConnected:true,method:"post",
    action:url,elements:[button],querySelectorAll:()=>[button],querySelector:()=>null,
    addEventListener(name,fn){listeners[name]=fn;}};
  button.form=form;
  assert.ok(reviewAction("guard",url,"setup").ok);
  return {form,button,listeners};
}
afterEach(()=>{
  for(const name of ["document","window","location","getComputedStyle","__jobScanFilledForm","__jobScanGuard","__jobScanConsent"])
    delete globalThis[name];
});
test("only exact provider domains and job paths",()=>{
  const id="00000000-aaaa-bbbb-cccc-000000000000";
  assert.equal(jobTarget(url+"?utm_source=check").key,jobTarget(url).key);
  assert.equal(jobTarget("https://jobs.ashbyhq.com/unit/"+id+"/application").provider,"Ashby");
  assert.equal(jobTarget("https://jobs.lever.co/unit/"+id+"/apply").provider,"Lever");
  for(const target of ["http://job-boards.greenhouse.io/unit/jobs/100",
    "https://job-boards.greenhouse.io.attacker.invalid/unit/jobs/100",
    "https://jobs.lever.co/login","https://unrelated.invalid/jobs/100",url+"/login"])
    assert.equal(jobTarget(target),null);
});
test("review is read-only, explicit one-time confirmation triggers one click",()=>{
  const {button}=fixture();
  assert.equal(reviewAction("send",url,"abc").ok,false);
  assert.ok(reviewAction("review",url,"abc").ok);
  assert.equal(button.clicks,0);
  assert.ok(reviewAction("send",url,"abc").ok);
  assert.equal(reviewAction("send",url,"abc").ok,false);
  assert.equal(button.clicks,1);
});
test("refuse different URLs, reused approvals, changes and prior attempts",()=>{
  for(const kind of ["tab","field","input","submit","action","token","reset"]){
    const {button,listeners,form}=fixture();
    assert.ok(reviewAction("review",url,"abc").ok);
    if(kind==="tab") location=new URL(url+"9");
    if(kind==="field") form.elements.push({});
    if(kind==="action") form.action=url+"/changed";
    if(listeners[kind]) listeners[kind]();
    assert.equal(reviewAction("send",url,kind==="token"?"bad":"abc").ok,false,kind);
    assert.equal(button.clicks,0);
  }
});
test("no intermediate step, cross-site post, unavailable or invalid form",()=>{
  for(const kind of ["method","continue","disabled","second","password","formaction","away","invalid","validate","detached"]){
    const {button,form}=fixture();
    if(kind==="method")form.method="get";
    if(kind==="continue")button.innerText="Continue";
    if(kind==="disabled")button.matches=()=>true;
    if(kind==="second")form.querySelectorAll=()=>[button,button];
    if(kind==="password"||kind==="invalid")form.querySelector=q=>q.includes(kind)?{}:null;
    if(kind==="formaction")button.hasAttribute=()=>true;
    if(kind==="away")form.action="https://elsewhere.invalid/";
    if(kind==="validate")form.noValidate=true;
    if(kind==="detached")form.isConnected=false;
    assert.equal(reviewAction("review",url,"abc").ok,false,kind);
    assert.equal(button.clicks,0);
  }
});

test("a manual form submission cannot be undone by setting up another guard",()=>{
  const {button,listeners}=fixture();
  listeners.submit();
  assert.equal(reviewAction("guard",url,"setup").ok,false);
  assert.equal(reviewAction("review",url,"again").ok,false);
  assert.equal(button.clicks,0);
});
test("invisible or noninteractive submit buttons cannot be clicked",()=>{
  for(const kind of ["collapsed","hiddenParent","inactive","outside"]){
    const {button}=fixture();
    assert.ok(reviewAction("review",url,"go").ok);
    if(kind==="collapsed") button.getBoundingClientRect=()=>({width:0,height:0,right:100,bottom:120});
    if(kind==="outside") button.getBoundingClientRect=()=>({width:20,height:30,right:-40,bottom:-200});
    button.parentElement={};
    globalThis.getComputedStyle=el=>({display:"block",visibility:"visible",
      pointerEvents:kind==="inactive"?"none":"auto",
      opacity:kind==="hiddenParent" && el===button.parentElement?"0":"1"});
    assert.equal(reviewAction("send",url,"go").ok,false,kind);
    assert.equal(button.clicks,0);
  }
});
