"use strict";
const byId = id => document.getElementById(id);
const installed = location.protocol === "chrome-extension:" && !!globalThis.chrome?.storage?.session;
const session = installed ? chrome.storage.session : null;
const profile = byId("profile");
byId("install").hidden = installed;
profile.hidden = !installed;
if (installed) {
  async function sync(){
    const {contact} = await session.get("contact");
    profile.reset();
    if(contact) for (const input of profile.querySelectorAll("input")) input.value = contact[input.name] || "";
    byId("enabled").textContent = contact ? "On for this session" : "Off";
    byId("enable").textContent = contact ? "Save changes" : "Turn on application help";
    byId("clear").hidden = !contact;
  }
  const showError = () => {byId("profileNote").textContent="Could not update this browser session. Reopen Live Job Scan and try again.";};
  sync().catch(showError);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && changes.contact) sync().catch(showError);
  });
  profile.addEventListener("submit", async e=>{
    e.preventDefault();
    const values = Object.fromEntries(Array.from(new FormData(profile), ([k,v])=>[k,v.trim()]));
    const note = byId("profileNote");
    if(!Object.values(values).some(Boolean)){note.textContent="Add at least one detail to fill.";return;}
    for(const name of ["linkedin","portfolio"]){
      if(!values[name]) continue;
      try {
        const u = new URL(values[name]);
        if(u.protocol !== "https:" || u.username || u.password ||
          (name==="linkedin" && !/(^|\.)linkedin\.com$/i.test(u.hostname))) throw new Error();
      } catch { note.textContent="Check your profile links. Use a full https:// address.";return; }
    }
    try {
      await session.set({contact:values,profileVersion:crypto.randomUUID(),drafts:{}});
      await sync();
      note.textContent="Ready. Open an application, then click Live Job Scan in your browser’s extensions menu.";
    }catch{showError();}
  });
  byId("clear").onclick=async()=>{
    try {
      await session.remove(["contact","profileVersion","drafts"]);
      await sync();
      noteSafe("Help is off. Your saved contact details are cleared. Any fields already filled on an employer’s site remain there.");
    }catch{showError();}
  };
  function noteSafe(t){byId("profileNote").textContent=t;}
}
