"use strict";
(() => {
  const form = document.querySelector("form"), out = document.querySelector("#result");
  let requests = 0;
  form.addEventListener("submit", e => { e.preventDefault(); requests++; });
  const verify = (ok,text)=>{if (!ok) throw new Error(text);};
  const info = {firstName:"A", email:"unit@example.invalid", phone:"1"};
  try {
    const view = inspectApplication("preview",info,[]);
    verify(view.fields.length===3 && !form.elements.first_name.value,"preview");
    const ids = view.fields.filter(f=>f.key!=="phone").map(f=>f.id);
    const result = inspectApplication("fill",info,ids);
    verify(result.fields.length===2 && !form.elements.phone.value && !form.elements.consent.checked,"approved fields");
    verify(requests===0 && form.elements.email.value===info.email,"no automatic submit");
    const here=location.href;
    verify(reviewAction("guard",here,"guard").ok,"attach");
    verify(reviewAction("review",here,"one").ok,"review");
    form.elements.first_name.dispatchEvent(new Event("input",{bubbles:true}));
    verify(!reviewAction("send",here,"one").ok && requests===0,"form changed");
    verify(reviewAction("review",here,"two").ok,"second review");
    verify(reviewAction("send",here,"two").ok && requests===1,"one intercepted event");
    verify(!reviewAction("send",here,"two").ok && requests===1,"duplicate");
    out.textContent="Passed. Preview, selected fields, form changes and duplicate prevention. One offline submit event intercepted. Nothing sent.";
  } catch (err) { out.textContent="Check failed at "+err.message; }
})();
