import {names, queries, collect, primaryJob, exchange, boardName, jobDate} from './primary.js';
import {boards, normal, cityIndex, areaFor, suggestions, scan, search, publicURL, description, DAY} from './search.js';
import {states} from './boards.js';

const $ = id => document.getElementById(id);
function el(tag, cls, text) {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (text != null) item.textContent = text;
  return item;
}
const paths = {
  search: 'M21 21l-5-5 M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15',
  bookmark: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  help: 'M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20M9 9a3 3 0 1 1 4 2.8q-1 .4-1 2.2m0 3h.01',
  case: 'M3 7h18v13H3zM9 7V4h6v3M3 11q9 5 18 0m-9 2v2',
  pin: 'M12 22S4 14.5 4 10a8 8 0 0 1 16 0c0 4.5-8 12-8 12Zm0-9a3 3 0 1 1 0-6 3 3 0 0 1 0 6',
  calendar: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h.1m4 0h.1m4 0h.1M8 17.5h.1m4 0h.1',
  target: 'M12 20a8 8 0 1 1 0-16 8 8 0 0 1 0 16M12 2v4m0 12v4m-10-10h4m12 0h4m-10-1v2',
  building:'M3 21h18M5 21V3h10v18m0-12h5v12M8.5 7h3m-3 4h3m-3 4h3m-1.5 6v-2',
  down:'M6 9l6 6 6-6', right:'M9 6l6 6-6 6', left:'M20 12H4m7 7-7-7 7-7',
  sliders:'M4 7h4m4 0h8M4 17h8m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M16 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  refresh:'M20 10a8 8 0 1 0-.6 6M20 4v6h-6',
  sort:'M7 21V3m-4 4 4-4 4 4m6-4v18m4-4-4 4-4-4',
  external:'M13 4h7v7m0-7L10 14M9 5H4v15h15v-5', x:'M5 5l14 14M19 5 5 19',
  pay:'M2 5h20v14H2zM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0M6 12h.1M18 12h.1'
};
function icon(id) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg'), line = document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  if (id === 'bookmark') svg.classList.add('mark');
  line.setAttribute('d',paths[id]);
  svg.append(line);
  return svg;
}
document.querySelectorAll('[data-icon]').forEach(n => n.replaceWith(icon(n.dataset.icon)));
function button(cls, label, handler) {
  const b = el('button',cls,label);
  b.type = 'button';
  b.onclick = handler;
  return b;
}
function external(url, label) {
  const a = el('a','solid', label);
  a.href = publicURL(url);
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.append(icon('external'));
  return a;
}
function modal(title, ...items) {
  $('modalTitle').textContent = title;
  $('modalBody').replaceChildren(...items);
  $('modal').showModal();
}
$('close').onclick = () => $('modal').close();
$('modal').onclick = e => {if(e.target === $('modal') && !e.target.matches(':hover')) $('modal').close();};
let toastTimer;
function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, 3500);
}
const saved = new Map();
const storageKey = 'roleindex.favorites.v1';
try {
  const stored = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (Array.isArray(stored)) for (const job of stored.slice(0,250)) {
    if (job && publicURL(job.url) && typeof job.title === 'string' && typeof job.company === 'string' &&
        typeof job.place === 'string' && typeof job.provider === 'string') saved.set(job.url, job);
  }
} catch { /* The app still works in browsers with storage disabled. */ }
function savedCount() {
  $('savedCount').textContent = saved.size;
  $('savedCount').hidden = !saved.size;
}
savedCount();
let savedView = false, selection = null, limit = 30, visible = [];
let records = [], sources = new Map(), scanning = false, completedAt = 0, places, searchArea, searchController;
const compact = matchMedia('(max-width:800px)');
let filters = {title:'', location:'', mode:'', days:4, skip:[], radius:25, sort:'date'};
const region = () => areaFor(filters.location, filters.radius, places, filters.mode === 'Remote');
searchArea = region();
const format = n => n.toLocaleString('en-US');
const longDate = ms => ms ? new Date(ms).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : 'Verify date';
// Search tabs and imported cards are session-only. Bookmarks still use the
// existing store. An empty, blocked or unreadable page never counts as a feed.
const cards = new Map(), boardErrors = new Map(), manualCards = new Set();
const connected = () => document.documentElement.dataset.roleindexBoards==='ready';
let reading=false, readTimer, opened=false;
const primaryRows = () => [...cards.values()];
const boardTotal = () => new Set(primaryRows().map(j=>j.provider)).size;
const fromBoard = (job, key) => job.provider===key || job.also?.some(j=>j.provider===key);
function sourceText(key) {
  const rows=primaryRows().filter(job=>job.provider===key);
  const count=visible.filter(job=>fromBoard(job,key)).length;
  return names[key]+' · '+(rows.length ? count+' matching / '+rows.length+' read' : reading ? 'Reading…' :
    boardErrors.has(key)?'Check tab':'Not connected');
}
function showSources() {
  $('boardChoice').hidden=!connected();
  $('includeBoards').disabled=reading;
  $('boardSummary').textContent=reading ? 'Reading job cards…' : cards.size || boardErrors.size ?
    Object.keys(names).map(sourceText).join('   ·   ') : '';
  $('showUndated').hidden=!filters.days || !primaryRows().some(j=>j.date===null);
  if ($('boardRun')) $('boardRun').disabled=reading;
  if ($('boardRetry')) $('boardRetry').disabled=reading;
  if ($('cardStatus')) {
    $('cardStatus').replaceChildren();
    for (const key of Object.keys(names)) {
      const row=el('div','status',sourceText(key));
      $('cardStatus').append(row);
      if(boardErrors.has(key)) $('cardStatus').append(el('p','problem',boardErrors.get(key)));
    }
    $('sendDesktop').disabled=$('clearCards').disabled=!cards.size || reading;
  }
}
function cardId(job){
  if (job.provider!=='glassdoor') return job.url;
  const p=new URL(job.url).searchParams;
  return 'glassdoor:'+(p.get('jl')||p.get('jobListingId'));
}
function mergeCards(rows,live,manual=false) {
  let valid=0;
  for(const raw of rows.slice(0,500)){
    const job=primaryJob(raw,Date.now(),live);
    if(!job) continue;
    const key=cardId(job);
    if(cards.size>=3000 && !cards.has(key)) continue;
    const old=cards.get(key);
    if(!old || job.date!==null || old.date===null) cards.set(key,job);
    if (manual) manualCards.add(key);
    boardErrors.delete(job.provider);
    valid++;
  }
  return valid;
}
function addHTML(html,live) {
  if (reading) return;
  const status=$('pasteStatus');
  if(!status) return;
  if(!html || html.length>12000000) {
    status.textContent='Use a smaller HTML results page or copy the job cards with their links.';
    return;
  }
  // A template keeps the user's HTML inert. Never attach its content to the document.
  const box=el('template');
  box.innerHTML=html;
  const before=cards.size, found=mergeCards(collect(box.content),live,true);
  status.textContent=found ? (cards.size-before)+' new links added. Check matches above.' :
    'No job cards found. Copy the full results with links or try a saved HTML page.';
  render();
}
function exportCards() {
  const blob=new Blob([JSON.stringify(primaryRows().map(exchange))],{type:'application/json'});
  const a=el('a');
  a.href=URL.createObjectURL(blob);
  a.download='RoleIndex-boards.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
function openBoards() {
  apply();
  const url=queries(filters.title,filters.location), links=el('div','boardLinks');
  for(const [key,name] of Object.entries(names)) {
    const a=external(url[key],name);
    a.className='secondary';
    links.append(a);
  }
  const intro=el('p','','Use your current title and location on each site. Only readable job cards join your results. A site may ask you to sign in.');
  const status=el('div');status.id='cardStatus';
  const options=el('div','boardLinks');
  const run=button('solid','Search all three',()=>{});run.id='boardRun';
  const retry=button('secondary','Read tabs again',()=>{});retry.id='boardRetry';
  if (connected()) {
    options.append(run,retry);
    intro.textContent='Search all three opens tabs with your title and location. Confirm the location, sign in or load more jobs there, then choose Read tabs again.';
  } else {
    const zip=external('https://github.com/realchrishack/RoleIndex/releases/download/v0.4.0/RoleIndex-Boards-0.4.0.zip','Get the connector');
    const guide=external('https://github.com/realchrishack/RoleIndex/blob/main/docs/Guide.md#connect-job-boards','Setup guide');
    guide.className='link';
    options.append(zip,guide);
  }
  const paste=el('textarea','boardPaste');
  paste.rows=2;paste.placeholder='Paste copied job cards here';paste.setAttribute('aria-label',paste.placeholder);
  paste.onpaste=e=>{e.preventDefault();addHTML(e.clipboardData.getData('text/html'),true);};
  const file=el('input');file.type='file';file.accept='.htm,.html,text/html';file.multiple=true;file.hidden=true;
  const feedback=el('p','small');feedback.id='pasteStatus';feedback.setAttribute('role','status');
  file.onchange=async()=>{
    const pages=Array.from(file.files).slice(0,10);
    const before=cards.size;
    for(const page of pages){
      try {addHTML(page.size>12000000?'':await page.text(),false);}
      catch {feedback.textContent='Could not open the selected file.';}
    }
    if (pages.length>1) feedback.textContent=(cards.size-before)+' new links from '+pages.length+' pages. Check the board counts above.';
    file.value='';
  };
  const actions=el('div','boardLinks');
  const download=button('secondary','Export for desktop',exportCards);download.id='sendDesktop';
  const clear=button('link','Clear cards',()=>{cards.clear();manualCards.clear();boardErrors.clear();feedback.textContent='';render();});clear.id='clearCards';
  actions.append(button('secondary','Open HTML',()=>file.click()),download,clear);
  modal('Indeed, Glassdoor & LinkedIn',intro,options,
    el('p','small',connected()?'Only the requested results tabs are read.':'The free connector reads results in desktop Chrome or Brave. You can also add jobs without installing it.'),
    status,el('h3','','Add results without the connector'),
    el('p','','Open a board → Confirm the location → Copy results with links → Paste below. You can also open saved HTML.'),links,paste,file,feedback,actions,
    el('p','small','Your filters apply to all cards. Choose Any date to include missing dates. Similar jobs count once. Imported cards stay here until you clear them or reload.'),
    button('solid','Show results',()=>{$('modal').close();render();}));
  showSources();
}
$('manageBoards').onclick=openBoards;
$('showUndated').onclick=()=>{$('days').value='0';apply();};
document.addEventListener('roleindex-boards',event=>{
  const {phase,results,read}=event.detail||{};
  if(phase==='ready') {showSources();return;}
  if(phase==='start') {
    reading=true;
    if(!read && opened) {
      for(const [url] of cards) if(!manualCards.has(url)) cards.delete(url);
    }
    opened=true;boardErrors.clear();
    clearTimeout(readTimer);
    readTimer=setTimeout(()=>{reading=false;notify('Check your board tabs and read them again.');render();},30000);
  } else if (reading && ['finish','error'].includes(phase)) {
    reading=false;
    clearTimeout(readTimer);
    if(!Array.isArray(results)) notify('Reconnect RoleIndex Boards or paste the results.');
    else {
      for(const {provider,rows} of results) {
        if(!Object.hasOwn(names,provider)) continue;
        if(!Array.isArray(rows) || !mergeCards(rows.filter(r=>r?.provider===provider),true))
          boardErrors.set(provider,'No cards read on this pass. Check the tab and try again.');
      }
    }
  } else return;
  render();
});


function age(date) {
  if (!date) return 'Verify date';
  const elapsed = (Date.now()-date)/DAY;
  return elapsed >= 1 ? Math.floor(elapsed)+'d ago' : elapsed*24 >= 1 ? Math.floor(elapsed*24)+'h ago' :
    elapsed*1440 >= 1 ? Math.floor(elapsed*1440)+'m ago' : 'Just now';
}
function monogram(company) {
  const words = company.split(/[\s.-]+/);
  const initials = words[0][0] + (words[1]?.[0] || company.slice(1).match(/[A-Z]/)?.[0] || '');
  const color = Array.from(company).reduce((sum,c) => sum+c.charCodeAt(0),0)%7;
  const m = el('span','monogram c'+color, initials.toUpperCase());
  m.setAttribute('aria-hidden','true');
  return m;
}
function toggleSaved(job) {
  const add = !saved.has(job.url);
  if (add && saved.size >= 250) return notify('You can save up to 250 jobs. Remove a saved job first.');
  if (add) saved.set(job.url, job); else saved.delete(job.url);
  try {
    localStorage.setItem(storageKey,JSON.stringify([...saved.values()]));
    notify(add ? 'Job saved on this browser' : 'Removed from saved jobs');
  } catch { notify('Storage unavailable. Changes apply only to this tab.'); }
  savedCount();
  if (savedView) {
    if (compact.matches) back();
    render();
  } else {
    document.querySelectorAll('[data-save]').forEach(b => {
      if (b.dataset.save === job.url) updateSave(b,job);
    });
  }
}
function updateSave(b, job) {
  const active = saved.has(job.url);
  b.setAttribute('aria-pressed',String(active));
  b.title = active ? 'Remove from saved jobs' : 'Save job';
  b.setAttribute('aria-label',b.title+' · '+job.title+' at '+job.company);
  b.replaceChildren(icon('bookmark'));
  if (b.classList.contains('save')) b.append(active ? 'Saved' : 'Save');
}
function saveButton(job,cls) {
  const b = button(cls,'',e => { e.stopPropagation(); toggleSaved(job); });
  b.dataset.save = job.url;
  updateSave(b,job);
  return b;
}
function card(job) {
  const row = el('div','job'), info = el('div','info'), title = el('h3');
  const item = button('',job.title,()=>choose(job));
  title.append(item);
  row.onclick = e => {if(!e.target.closest('button')) choose(job);};
  row.classList.toggle('selected',selection === job);
  row.dataset.url = job.url;
  const meta = el('div','meta');
  meta.append(icon('pin'),el('span','',job.place || 'Check location'));
  if (job.mode) meta.append(el('span','tag',job.mode));
  const time = el('time','',job.posted_day ? longDate(job.date) : (job.approximate?'~':'')+age(job.date));
  time.title = jobDate(job,longDate);
  meta.append(time);
  info.append(title,el('div','company',job.company+(names[job.provider]?' · '+boardName(job):'')),meta);
  row.append(monogram(job.company),info,saveButton(job,'bookmark'));
  return row;
}
let detailController, previousY = 0;
function choose(job) {
  selection = job;
  document.querySelectorAll('.job').forEach(n => n.classList.toggle('selected', n.dataset.url===job.url));
  if (compact.matches) {
    previousY = scrollY;
    document.body.classList.add('showDetails');
    history.pushState({detail:true},'','#job');
    scrollTo(0,0);
  }
  showDetails();
  $('details').focus({preventScroll:true});
}
function closeDetail() {
  if (document.body.classList.contains('showDetails')) {
    document.body.classList.remove('showDetails');
    requestAnimationFrame(()=>scrollTo(0,previousY));
  }
}
function back() {
  if (history.state?.detail) history.back();
  else closeDetail();
}
addEventListener('popstate',()=> {
  if (history.state?.detail && selection && compact.matches) {
    document.body.classList.add('showDetails'); showDetails(); scrollTo(0,0);
  } else closeDetail();
});
compact.onchange = () => {closeDetail();showDetails();};
function otherSources(pane,job) {
  if (!Array.isArray(job.also)) return;
  const line=el('div','boardLinks','Also listed on');
  for (const other of job.also) {
    if (!publicURL(other?.url)) continue;
    const a=external(other.url,boardName(other));a.className='link';line.append(a);
  }
  pane.append(line);
}
function showDetails() {
  const job = selection, pane = $('details');
  detailController?.abort();
  pane.hidden = !job;
  pane.replaceChildren();
  if (!job || (compact.matches && !document.body.classList.contains('showDetails'))) return;
  const backButton = button('mobileBack','Back to jobs',back);
  backButton.prepend(icon('left'));
  const pair = el('div','pair'), who = el('div');
  const provider = boardName(job);
  who.append(el('div','company',job.company),el('div','small',provider+' · '+jobDate(job,longDate)));
  pair.append(monogram(job.company),who);
  pane.append(backButton,pair,el('h2','',job.title));
  function fact(symbol, value) {
    const line = el('div','meta');
    line.append(icon(symbol),document.createTextNode(value));
    pane.append(line);
  }
  fact('pin', job.place || 'Confirm location with employer');
  const data = [job.mode,job.type,job.department].filter(Boolean);
  if (data.length) fact('case',data.join(' · '));
  if (job.pay) fact('pay',job.pay);
  const line = el('div','line');
  line.append(external(job.url,'View job'),saveButton(job,'save'));
  pane.append(line);
  otherSources(pane,job);
  const section = el('section','summary'), excerpt = el('p');
  section.append(el('h3','','About this role'),excerpt);
  pane.append(section);
  if (job.mode === 'Remote' || !job.date || savedView) pane.append(el('p','note','Check the employer’s page for current availability, dates and location requirements.'));
  const signal = (detailController = new AbortController()).signal;
  function show(text) {
    if (signal.aborted) return;
    if (!text) {
      section.firstChild.textContent = 'Job details';
      excerpt.textContent = 'Open the original posting to check responsibilities, qualifications and pay.';
      return;
    }
    const short = text.length>410 ? text.slice(0,410).replace(/\s+\S*$/,'')+'…' : text;
    excerpt.textContent = short;
    if (text.length>410) {
      const b = button('link','Read more',()=>{
        const expanded = b.textContent === 'Read more';
        excerpt.textContent = expanded ? text : short;
        b.textContent = expanded ? 'Show less' : 'Read more';
      });
      section.append(b);
    }
  }
  excerpt.textContent = 'Loading description…';
  if (job.summary) show(job.summary);
  else description(job,signal).then(text => {if (text) job.summary=text; show(text);}).catch(()=>show(''));
}
function setNotice(message) {
  $('notice').hidden = !message;
  $('notice').textContent = message;
}
function render({preserve = false} = {}) {
  const old = selection;
  visible = savedView ? [...saved.values()].sort((a,b) => filters.sort === 'company'
    ? a.company.localeCompare(b.company) : (b.date||0)-(a.date||0)) : search(records.concat(primaryRows()),filters,searchArea);
  showSources();
  selection = (preserve || savedView) && visible.some(j=>j.url===old?.url) ? visible.find(j=>j.url===old.url) : visible[0] || null;
  const progress = !savedView && (scanning || reading);
  const failed = [...sources.values()].filter(s=>s.error).length;
  const outage = !progress && !savedView && failed === boards.length && !cards.size;
  $('heading').textContent = savedView ? 'Saved jobs' : progress && !visible.length ? 'Finding jobs…' :
    outage ? 'Job openings' : format(visible.length)+' '+(visible.length === 1 ? 'job' : 'jobs')+' found';
  $('report').disabled = !visible.length || progress;
  $('more').hidden = limit >= visible.length;
  $('refresh').disabled = scanning;
  $('refresh').hidden = savedView;
  $('coverage').classList.toggle('warn',!!failed);
  $('boardCount').textContent = scanning ? 'Checking '+sources.size+' of '+boards.length+' employers' :
    (sources.size-failed)+' of '+boards.length+' employers online'+(boardTotal()?' + '+boardTotal()+(boardTotal()===1?' job board':' job boards'):'');
  setNotice(savedView ? 'Saved on this browser. Open the original posting to confirm it’s still available.'
    : outage ? 'Unable to reach the employer boards. Check your connection and try again.'
    : !progress && failed ? failed+' of '+boards.length+' employer boards unavailable. Showing partial results. Select the board count for details.' : '');
  const content = document.createDocumentFragment();
  if (!visible.length) {
    const empty = el('div','empty');
    if (savedView) empty.append(el('strong','','No saved jobs yet'),'Use the bookmark beside a job to save it here.',button('secondary','Find jobs',()=>view(false)));
    else if (progress) empty.append(el('strong','','Checking job boards…'),'Results appear here as boards respond.');
    else if (outage) empty.append(el('strong','','Search unavailable'),button('secondary','Try again',()=>load()));
    else if (cards.size && filters.days && primaryRows().some(row=>row.date===null))
      empty.append(el('strong','','No matches with these filters'),'Some cards have no posting date.',button('secondary','Include undated jobs',()=>{$('days').value='0';apply();}));
    else empty.append(el('strong','','No matching jobs'), 'Try a broader title or a longer time window.',button('secondary','Clear filters',reset));
    content.append(empty);
  } else for (const job of visible.slice(0,limit)) content.append(card(job));
  $('list').replaceChildren(content);
  if (selection!==old || !preserve) showDetails();
}

let renderTimer;
async function load(onlyFailed=false) {
  searchController?.abort();
  clearTimeout(renderTimer);
  renderTimer = null;
  const controller = searchController = new AbortController();
  const selected = onlyFailed ? boards.filter(b => sources.get(b.company)?.error) : boards;
  if (!onlyFailed) {sources.clear();records=[];limit=30;}
  else selected.forEach(b=>sources.delete(b.company));
  scanning = true;
  render();
  await scan(selected,controller.signal,result=>{
    sources.set(result.board.company,result);
    records.push(...result.rows);
    if (!renderTimer) renderTimer=setTimeout(()=>{
      renderTimer=null;
      if (!controller.signal.aborted) render({preserve:true});
    },350);
  });
  if (controller.signal.aborted) return;
  clearTimeout(renderTimer);
  renderTimer=null;
  completedAt=Date.now();
  scanning=false;
  render({preserve:true});
}

function showArea() {
  const area = areaFor($('location').value,0,places);
  $('radiusFilter').hidden = !area.city;
  const note = $('areaNote');
  note.textContent = searchArea.city && filters.radius ? 'Within '+filters.radius+' straight-line miles of '+searchArea.city.label+'. Check the actual commute.'
    : searchArea.state ? 'Showing jobs that list '+states[searchArea.state]+(filters.mode==='Remote' ? ' plus US remote roles. Check state eligibility.' : '. Some employers list only a city.')
    : filters.location && !searchArea.city ? 'Matching the location as written. For a US radius, choose a city and state.' : '';
  note.hidden = !note.textContent;
}
function updateFilters() {
  $('mode').parentNode.classList.toggle('active',!!filters.mode);
  $('days').parentNode.classList.toggle('active',filters.days!==4);
  $('employers').classList.toggle('active',!!filters.skip.length);
  $('employers').querySelector('span').textContent=filters.skip.length ? filters.skip.length+' excluded' : 'Exclude companies';
  showArea();
}
function apply(refresh = false) {
  hideOptions();
  filters = {...filters,title:$('title').value.trim(),location:$('location').value.trim(),days:+$('days').value,
    mode:$('mode').value, radius:+$('radius').value};
  searchArea=region();
  updateFilters();
  limit=30;
  if (refresh && !scanning && (Date.now()-completedAt > 300000 || !records.length)) load();
  else render();
}
function reset() {
  $('title').value=$('location').value=$('mode').value='';
  $('radius').value='25'; $('days').value='4';
  filters.sort=$('sort').value='date';
  filters.skip=[];
  apply();
}
function view(showSaved) {
  if (history.state?.detail) history.replaceState(null,'',location.pathname);
  document.body.classList.remove('showDetails');
  savedView=showSaved;
  $('browse').setAttribute('aria-pressed',String(!savedView));
  $('saved').setAttribute('aria-pressed',String(savedView));
  $('searchArea').hidden=savedView;
  limit=30;
  render();
  scrollTo(0,0);
}
$('saved').onclick=()=>view(true);
$('browse').onclick=()=>view(false);
$('refresh').onclick=()=>load();
$('filters').onsubmit=e=>{e.preventDefault();apply(true);document.activeElement.blur();};
$('filters').onreset=e=>{e.preventDefault();reset();};
$('mode').onchange=$('days').onchange=$('radius').onchange=()=>apply();
$('sort').onchange=()=>{filters.sort=$('sort').value;limit=30;render();};
$('report').setAttribute('aria-label','Download report');
$('report').title='Download report';
$('more').onclick=()=>{limit+=30;render({preserve:true});};
const locationField=$('location'), options=$('suggestions');
let cursor=-1;
function hideOptions() {
  cursor=-1;
  options.hidden=true;
  locationField.setAttribute('aria-expanded','false');
  locationField.removeAttribute('aria-activedescendant');
}
function suggest() {
  hideOptions();
  showArea();
  const choices=suggestions(locationField.value,places);
  if (!choices.length) return;
  options.replaceChildren();
  choices.forEach((label,i)=>{
    const option=el('div','',label);
    option.prepend(icon(Object.values(states).includes(label)?'target':'pin'));
    option.id='loc'+i;
    option.setAttribute('role','option');
    option.onmousedown=e=>e.preventDefault();
    option.onclick=()=>{locationField.value=label;hideOptions();apply();};
    options.append(option);
  });
  options.hidden=false;
  locationField.setAttribute('aria-expanded','true');
}
locationField.oninput=suggest;
locationField.onfocus=suggest;
locationField.onblur=()=>setTimeout(hideOptions,160);
locationField.onkeydown=e=>{
  if (options.hidden) return;
  if (e.key==='Escape') {e.preventDefault();hideOptions();}
  if (e.key==='Enter' && cursor>=0) {e.preventDefault();options.children[cursor].click();}
  if (['ArrowDown','ArrowUp'].includes(e.key)) {
    e.preventDefault();
    cursor = cursor<0 && e.key==='ArrowUp' ? options.children.length-1 :
      (cursor+(e.key==='ArrowDown'?1:-1)+options.children.length)%options.children.length;
    for (const entry of options.children) entry.setAttribute('aria-selected',String(entry===options.children[cursor]));
    locationField.setAttribute('aria-activedescendant',options.children[cursor].id);
    options.children[cursor].scrollIntoView({block:'nearest'});
  }
};
$('employers').onclick=()=>{
  const skipped=new Set(filters.skip);
  const field=el('input');
  field.type='search';field.placeholder='Search employers';field.setAttribute('aria-label','Search employers');
  const checklist=el('div','checklist');
  const actions=el('div','line spread');
  const done=button('solid','Apply',()=>{filters.skip=[...skipped];$('modal').close();apply();});
  const draw=()=>{
    checklist.replaceChildren();
    const names=[...new Set([...boards,...primaryRows()].map(b=>b.company))].sort().filter(c=>normal(c).includes(normal(field.value)));
    if(!names.length) checklist.append(el('p','','No companies found.'));
    for(const name of names){
      const row=el('label','check',name), box=el('input');
      box.type='checkbox';box.checked=skipped.has(name);
      box.onchange=()=>{if(box.checked) skipped.add(name);else skipped.delete(name);};
      row.prepend(box);checklist.append(row);
    }
  };
  field.oninput=draw;
  actions.append(button('link','Clear all',()=>{skipped.clear();draw();}),done);
  draw();
  modal('Exclude companies',field,checklist,actions);
  field.focus();
};
$('coverage').onclick=()=>{
  function details(){
    const failed=[...sources.values()].filter(x=>x.error);
    const list=el('div');
    if (!scanning && failed.length) list.append(button('secondary','Retry unavailable boards',()=>{$('modal').close();load(true);}));
    for (const key of Object.keys(names)) list.append(el('div','status',sourceText(key)));
    for (const {company} of [...boards].sort((a,b)=>a.company.localeCompare(b.company))){
      const result=sources.get(company);
      const row=el('div','status',company);
      row.append(el('strong',result?.error?'problem':'',!result?'Checking…':result.error || format(result.rows.length)+' listings'));
      list.append(row);
    }
    return list;
  }
  modal('Board coverage',el('p','','Employer counts are before filters. Matches on several boards count once in the total.'),details());
  const tick=setInterval(()=>{
    if(!$('modal').open || $('modalTitle').textContent!=='Board coverage'){clearInterval(tick);return;}
    $('modalBody').lastChild.replaceWith(details());
    if(!scanning) clearInterval(tick);
  },700);
};
$('about').onclick=()=>{
  modal('How it works',
    el('h3','','1. Choose a role and place'),
    el('p','','Enter a title or separate several titles with commas. Choose a US city for a radius or a state for statewide results. Leave both fields blank to browse all roles.'),
    el('h3','','2. Compare openings'),
    el('p','','Your browser requests public listings from 49 employers on Ashby and Greenhouse. Use Add Indeed, Glassdoor & LinkedIn to include their results. Those searches send your title and location to the sites. Filters run locally. Similar listings are grouped. Choose Any date to include jobs missing dates. Work setup filters require a listed or identifiable setup.'),
    el('h3','','3. Save or apply'),
    el('p','','Bookmark jobs in this browser or download a report. Open the employer’s site to apply. RoleIndex never sends an application.'),
    el('p','small','Refresh to fetch the latest boards. During a visit, searches reuse results for up to five minutes. Opening a job can request its description. Employers and hosting services can see normal web requests.'),
    external('https://github.com/realchrishack/RoleIndex','View on GitHub'));
};
$('report').onclick=()=>{
  const doc=document.implementation.createHTMLDocument('RoleIndex · Job report');
  const charset=doc.createElement('meta');charset.setAttribute('charset','utf-8');
  const viewport=doc.createElement('meta');viewport.name='viewport';viewport.content='width=device-width,initial-scale=1';
  const policy=doc.createElement('meta');policy.httpEquiv='Content-Security-Policy';policy.content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  const style=el('style','','body{font:16px/1.55 system-ui;color:#102f42;margin:5% auto;max-width:900px;padding:0 5%;overflow-wrap:anywhere}header{border-top:6px solid #006f66}a{color:#006f66}section{border-top:1px solid #cdd;padding:16px 0;break-inside:avoid}p,h3{margin:5px 0}small{color:#486370}h2{margin:24px 0 10px}summary{cursor:pointer;padding:16px 0}li{margin-bottom:8px}');
  doc.head.prepend(charset,viewport,policy,style);
  const header=el('header');
  header.append(el('h1','','RoleIndex'),el('p','',savedView?'Saved jobs':
    [filters.title || 'All titles',filters.location||'All locations',searchArea.city?(filters.radius?filters.radius+' miles':'City only'):'',
     filters.mode||'Any setup',filters.days?'Past '+filters.days+' days':'Any date'].filter(Boolean).join(' · ')));
  if(!savedView && filters.skip.length) header.append(el('p','','Excluded companies: '+filters.skip.join(', ')));
  header.append(el('small','','Report generated '+new Date().toLocaleString()+'. Confirm availability, dates and eligibility on the employer’s site.'));
  doc.body.append(header);
  if(!savedView){
    const stats=el('details'), failed=[...sources.values()].filter(s=>s.error);
    stats.append(el('summary','',(boards.length-failed.length)+' of '+boards.length+' employers responded · '+boardTotal()+' added boards · '+format(records.length+cards.size)+' listings before filters'));
    const ul=el('ul');
    for(const key of Object.keys(names)) ul.append(el('li','',sourceText(key)+(boardErrors.has(key)?' · No cards read on last pass':'')));
    for(const {board,rows,error} of sources.values())ul.append(el('li','',board.company+' · '+(error||format(rows.length)+' listings')));
    stats.append(ul);doc.body.append(stats);
  }
  doc.body.append(el('h2','',format(visible.length)+(visible.length===1?' job':' jobs')));
  for (const j of visible) {
    const section=el('section'), title=el('h3');
    title.append(el('span','',j.company+' · '),external(j.url,j.title));
    title.querySelector('svg').remove();
    section.append(title,el('p','',[j.place,j.mode,j.pay].filter(Boolean).join(' · ')),
      el('small','',(j.provider==='ashby'?'Ashby · Last published':j.provider==='greenhouse'?'Greenhouse · First published':boardName(j))+' · '+jobDate(j,longDate)));
    otherSources(section,j);
    doc.body.append(section);
  }
  const url=URL.createObjectURL(new Blob(['<!doctype html>',doc.documentElement.outerHTML],{type:'text/html;charset=utf-8'}));
  const a=el('a');a.href=url;a.download='RoleIndex-'+new Date().toISOString().slice(0,10)+'.html';document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
};
fetch(new URL('./places.csv',import.meta.url)).then(response=>{
  if(!response.ok) throw new Error('Place index unavailable');
  return response.text();
}).then(csv=>{
  places=cityIndex(csv);
  if(filters.location){searchArea=region();render();showArea();}
  if(document.activeElement===locationField)suggest();else showArea();
}).catch(()=>notify('City radius unavailable. State and text searches still work.'));
if (location.hash==='#job') history.replaceState(null,'',location.pathname);
load();
