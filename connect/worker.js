importScripts('reader.js');
const {queries,names}=globalThis.RoleIndexReader;
const wait = ms => new Promise(done=>setTimeout(done,ms));

async function readTab(tabId,provider) {
  const [{result}] = await chrome.scripting.executeScript({
    target:{tabId}, files:['reader.js','read-tab.js']
  });
  if (result?.provider!==provider) return [];
  return result.rows;
}

// Run only in the requested LinkedIn results tab, after it has displayed jobs.
// Use the guest search format from JobSpy. No account cookies or extra origins.
async function guestJobs(title,place) {
  if (location.origin!=='https://www.linkedin.com' || !location.pathname.startsWith('/jobs/')) return [];
  const params=new URLSearchParams({keywords:title,location:place,start:0});
  const response=await fetch('/jobs-guest/jobs/api/seeMoreJobPostings/search?'+params,{
    credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(5000)
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return [];
  const html=await response.text();
  if (html.length>1000000) return [];
  const template=document.createElement('template');
  template.innerHTML=html.replace(/^\s*<!doctype html>/i,'');
  return globalThis.RoleIndexReader.collect(template.content,'linkedin');
}

async function run({title,place,read},owner) {
  const key='search-'+owner;
  const tabs=read ? (await chrome.storage.session.get(key))[key] || {} : {};
  const urls=queries(title,place);
  const results=await Promise.all(Object.keys(names).map(async provider=>{
    try {
      if (!read) {
        const tab=await chrome.tabs.create({url:urls[provider],active:false,openerTabId:owner});
        tabs[provider]=tab.id;
      }
      const id=tabs[provider];
      if (!Number.isInteger(id)) return {provider,error:'Open a new search first'};
      // The user controls scrolling, pagination and any sign-in. Retry rendering only.
      for (const ms of (read?[0]:[1800,3000,5200])) {
        if (ms) await wait(ms);
        try {
          const rows=await readTab(id,provider);
          if (!rows.length) continue;
          if (!read && provider==='linkedin') {
            try {
              const [{result}]=await chrome.scripting.executeScript({
                target:{tabId:id},func:guestJobs,args:[title,place]
              });
              if (Array.isArray(result)) rows.push(...result);
            } catch { /* A failed guest search must not discard visible jobs. */ }
          }
          return {provider,rows};
        } catch { /* Tab may still be navigating. */ }
      }
      return {provider,error:'No cards read. Check the tab or sign in.'};
    } catch {return {provider,error:'Could not open a results tab'};}
  }));
  if (!read) await chrome.storage.session.set({[key]:tabs});
  return results;
}
chrome.runtime.onMessage.addListener((request,sender,respond)=>{
  if (sender.frameId!==0 || sender.id!==chrome.runtime.id || !sender.tab ||
      !/^https:\/\/realchrishack\.github\.io\/RoleIndex\/(?:index\.html)?(?:[?#]|$)/.test(sender.url) ||
      typeof request.title!=='string' || request.title.length>160 ||
      typeof request.place!=='string' || request.place.length>90 || typeof request.read!=='boolean') return;
  run(request,sender.tab.id).then(respond).catch(()=>respond(null));
  return true;
});
chrome.tabs.onRemoved.addListener(id=>chrome.storage.session.remove('search-'+id));
