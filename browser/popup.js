"use strict";
const $ = id => document.getElementById(id);
const session = chrome.storage.session;
const box=$("box");
$("settings").onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL("index.html")});
let busy=false, current, job, profile, version, attempted=false;
const activeTab=async()=>(await chrome.tabs.query({active:true,currentWindow:true}))[0];
const warn=(text)=>{$("msg").textContent=text;};
const clear=()=>{box.replaceChildren();warn("");};
function text(tag,value,parent=box){
  const node=document.createElement(tag);node.textContent=value;parent.append(node);return node;
}
function ask(label,detail,selected=false){
  const row=text("label","");row.className="choice";
  const input=text("input","",row);input.type="checkbox";input.checked=selected;
  const span=text("span",label,row);if(detail) text("small",detail,span);return input;
}
function action(label,fn,cls=""){
  const btn=text("button",label);btn.className=cls;
  btn.onclick=async()=>{
    if(busy || btn.disabled) return;
    busy=true;btn.disabled=true;warn("");
    try { await fn(); }
    catch {
      clear();
      warn(attempted?"The submission status is unknown. Check the employer’s page or email before trying again.":"Something changed. Reopen the helper on the application page and check your details.");
    } finally {busy=false;btn.disabled=false;}
  };
  return btn;
}
async function valid(){
  const tab=await activeTab();
  const data=await session.get(["contact","profileVersion","drafts","attempts"]);
  if (!tab || tab.id!==current.id || tab.url!==current.url || !data.contact ||
      data.profileVersion!==version || data.attempts?.[job.key]) throw new Error();
  return data;
}
async function run(func,args,doc){
  await valid();
  const target={tabId:current.id};
  if(doc) target.documentIds=[doc];
  const [frame]=await chrome.scripting.executeScript({target,func,args});
  if(!frame || !frame.documentId || frame.frameId!==0 || (doc && frame.documentId!==doc) || !frame.result)
    throw new Error();
  return frame;
}
async function preview(){
  const {documentId,result}=await run(inspectApplication,["preview",profile,[]]);
  clear();
  if(!result.fields.length){warn(result.message);return;}
  text("p","Uncheck anything you want to leave blank.");
  const selected=result.fields.map(f=>({field:f,input:ask(f.label,profile[f.key],true)}));
  text("p","The employer’s site can receive details as soon as the fields are filled.").className="fine";
  action("Fill selected",async()=>{
    const subset=selected.filter(r=>r.input.checked).map(r=>r.field);
    if(!subset.length){warn("Select a field first.");return;}
    const picked=Object.fromEntries(subset.map(f=>[f.key,profile[f.key]]));
    const filled=await run(inspectApplication,["fill",picked,subset.map(f=>f.id)],documentId);
    const n=filled.result.fields.length;
    clear();
    if(!n){warn(filled.result.message);return;}
    if(n!==subset.length){warn(n+" fields filled. The form changed. Finish by hand.");return;}
    const guard=await run(reviewAction,["guard",current.url,"setup"],documentId);
    if (!guard.result.ok){warn("Check the filled details. Finish on the employer’s page.");return;}
    const {drafts={}}=await valid();
    drafts[current.id]={key:job.key,doc:documentId,version,time:Date.now()};
    await session.set({drafts});
    text("strong",n+(n===1?" field filled.":" fields filled."));
    text("p","Check every answer, attach your résumé and complete the remaining questions. Reopen the helper to review submission, or finish on the site.");
    action("Back to the application",()=>window.close(),"light");
  });
}
async function review(draft){
  const token=crypto.randomUUID();
  const {result}=await run(reviewAction,["review",current.url,token],draft.doc);
  clear();
  if(!result.ok){warn(result.message);return;}
  text("p","This requests submission of the whole application, including any attachments.");
  const approve=ask("I checked all answers and want to send this application.", "");
  const send=action("Submit this application",async()=>{
    if(!approve.checked) return;
    await navigator.locks.request("job-scan-request",async()=>{
      const {drafts,attempts={}}=await valid();
      if(drafts?.[current.id]?.doc!==draft.doc || drafts[current.id].key!==job.key) throw new Error();
      // Reserve before clicking. A navigation may close the popup before the result arrives.
      attempts[job.key]=true;
      await session.set({attempts});
      attempted=true;
      const tab=await activeTab();
      const state=await session.get(["contact","profileVersion"]);
      if(!state.contact || state.profileVersion!==version ||
         tab?.id!==current.id || tab.url!==current.url) throw new Error();
      const [sent]=await chrome.scripting.executeScript({
        target:{tabId:current.id,documentIds:[draft.doc]},func:reviewAction,args:["send",current.url,token]
      });
      if (sent?.result?.ok === false) {
        // The guard explicitly declined before clicking. Preserve every uncertain attempt.
        delete attempts[job.key];
        await session.set({attempts});
        attempted=false;
      }
      clear();
      warn(sent?.result?.message || "Check the employer’s page for a confirmation. Do not send twice.");
    });
  },"urgent");
  send.disabled=true;
  approve.onchange=()=>{send.disabled=!approve.checked;};
  action("Cancel",()=>window.close(),"light");
}
async function start(){
  const state=await session.get(["contact","profileVersion","attempts","drafts"]);
  if(!state.contact){
    $("description").textContent="Application help is off. Set it up to fill in contact details on a job you choose.";
    $("settings").textContent="Set up application help";return;
  }
  $("settings").textContent="Edit or clear my details";
  profile={...state.contact};
  if(!profile.fullName && profile.firstName && profile.lastName)
    profile.fullName=profile.firstName+" "+profile.lastName;
  version=state.profileVersion;
  current=await activeTab(); job=jobTarget(current?.url);
  if(!job){
    $("heading").textContent="Application help is on";
    $("description").textContent="Open a job application on Greenhouse, Ashby or Lever in its own tab, then click the extension. On other sites, apply by hand.";
    return;
  }
  $("heading").textContent=job.company+" · "+job.provider;
  $("description").textContent=(current.title || "Job application").slice(0,120)+" · "+job.host+" · Job "+job.job;
  if(state.attempts?.[job.key]){
    warn("This application was already attempted in this session. Check for an employer receipt before taking further action.");return;
  }
  const draft=state.drafts?.[current.id];
  if(draft && draft.version===version && draft.key===job.key && Date.now()-draft.time<3600000){
    text("p","Check every field on the application before continuing. If you already sent it, close this window.");
    action("Review submission",()=>review(draft));
    action("Check empty fields",preview,"light");
  } else {
    text("p","Review empty contact fields before filling them. If the application is not open yet, click Apply on the employer’s page.");
    action("Check form",preview);
  }
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==="session" && (changes.contact || changes.profileVersion)) window.close();
});
start().catch(()=>warn("Reopen the extension on an application page."));
