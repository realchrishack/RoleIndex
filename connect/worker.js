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
          if (rows.length) return {provider,rows};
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
