// Only trusted controls on the public search page can start a request.
(() => {
  if (!/^\/RoleIndex\/(?:index\.html)?$/.test(location.pathname) || window !== top) return;
  const byId = id => document.getElementById(id);
  let pending = false;
  const send = detail => document.dispatchEvent(new CustomEvent('roleindex-boards',{detail}));
  function request(read) {
    if (pending) return;
    const title=byId('title').value.trim(), place=byId('location').value.trim();
    pending = true;
    send({phase:'start',read});
    chrome.runtime.sendMessage({read,title,place}).then(results=>{
      send({phase:'finish',results});
    }).catch(()=>send({phase:'error'})).finally(()=>{pending=false;});
  }
  document.addEventListener('click',event=>{
    if (!event.isTrusted) return;
    const id=event.target.closest('button')?.id;
    if (id==='boardRun' || id==='boardRetry') request(id==='boardRetry');
  },true);
  document.addEventListener('submit',event=>{
    if (event.isTrusted && event.target.id==='filters' && byId('includeBoards')?.checked &&
        navigator.userActivation.isActive) request(false);
  },true);
  document.documentElement.dataset.roleindexBoards='ready';
  send({phase:'ready'});
})();
