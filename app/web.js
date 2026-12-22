import {names, queries, collect, primaryJob, exchange, boardName, jobDate, onSource, coverageRows,
  jobSpyRows, fetchIndex, combineCards, cardId, linkedInSearch} from './primary.js?v=0.7.0';
import {fetchLinkedIn} from './linkedin.js?v=0.7.0';
import {boards, normal, cityIndex, areaFor, suggestions, scan, search, publicURL, description, DAY} from './search.js?v=0.5.0';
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
let filters = {title:'', location:'', mode:'', days:0, skip:[], radius:25, sort:'date'};
const region = () => areaFor(filters.location, filters.radius, places, filters.mode === 'Remote');
searchArea = region();
const format = n => n.toLocaleString('en-US');
const longDate = ms => ms ? new Date(ms).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : 'Verify date';
// Search tabs and imported cards are session-only. Bookmarks still use the
// existing store. An empty, blocked or unreadable page never counts as a feed.
const cards = new Map(), boardErrors = new Map(), manualCards = new Set();
const connected = () => document.documentElement.dataset.roleindexBoards==='ready';
let reading=false, readTimer, opened=false;
let indexCards=new Map(), indexStatus='Checking…', boardRows=[];
const linkedin=linkedInSearch(fetchLinkedIn,()=>render({preserve:true}));
const liveNotes={
  get pending() {
    return linkedin.state.pages ? 'Loading more LinkedIn listings. You can open matches now.' : 'Searching LinkedIn… The first page can take a minute.';
  },
  stopped:'You stopped the LinkedIn search. Results received so far are shown.',
  get partial() {
    const reasons={
      source_limit:'LinkedIn reached its public search limit. Narrow your search to see more relevant jobs.',
      empty:'LinkedIn sent an empty page. The remaining count could not be confirmed.',
      stalled:'LinkedIn returned repeated pages. Showing the unique listings received.',
      exhausted:'No more public pages. Some LinkedIn listings could not be read.'
    };
    return reasons[linkedin.state.stop] || 'LinkedIn returned partial results. Select LinkedIn to check more jobs.';
  },
  get rate_limited() {
    const {retryAt,canResume}=linkedin.state;
    if (canResume) return 'LinkedIn paused this search. Resume after '+new Date(retryAt).toLocaleString()+' to keep going from this page.';
    const hint=retryAt ? 'Try again after '+new Date(retryAt).toLocaleString() : 'Try again later';
    return 'LinkedIn search is temporarily limited. '+hint+' or select LinkedIn to search there.';
  },
  timeout:'LinkedIn timed out. Try again or select LinkedIn to search there.',
  unavailable:'LinkedIn is unavailable. Try again or select LinkedIn to search there.'
};
const boardTotal = () => directory.filter(r=>r.board && r.total!==null).length;
let directory=[], scope='', allMatches=[];
const currentQuery=()=>queries($('title').value.trim(),$('location').value.trim());
const countLabel = (n,one,many=one+'s')=>format(n)+' '+(n===1?one:many);
function statusText(row) {
  if (row.total===null) return row.status;
  return countLabel(row.matches,'match','matches')+' / '+format(row.total)+' read'+(row.status?' · '+row.status:'');
}
function sourceText(row) {
  const extra=row.key==='linkedin' && linkedin.state.phase!=='idle' ? ' · Live search · '+describeLive() : '';
  return row.name+' · '+statusText(row)+extra+(row.updated?' · Updated '+age(row.updated).toLowerCase():'');
}
function chooseSource(key) {
  scope=key;
  limit=30;
  $('modal').close();
  apply();
  $('heading').scrollIntoView({block:'nearest'});
}
function boardLink(key, label) {
  const link=external(currentQuery()[key],label);
  link.className='boardSearch';
  link.dataset.board=key;
  link.setAttribute('aria-label','Search '+names[key]+' in a new tab');
  link.onclick=()=>{ link.href=currentQuery()[key]; };
  return link;
}
function updateBoardLinks() {
  const url=currentQuery();
  for (const link of document.querySelectorAll('a[data-board]')) link.href=url[link.dataset.board];
}
const tiles=new Map();
for (const [key,name] of Object.entries(names)) {
  const tile=el('div','boardTile');
  const action=button('tileCount','',()=>chooseSource(key));
  const stamp=el('small','updated');
  tile.append(boardLink(key,name),action,stamp);
  $('boardTiles').append(tile);
  tiles.set(key,{action,stamp});
}
$('stopLinkedIn').onclick=()=>linkedin.stop();
$('resumeLinkedIn').onclick=()=>linkedin.resume();
let resumeTimer;
function updateResume() {
  clearTimeout(resumeTimer);
  const {canResume,phase,retryAt}=linkedin.state;
  const resume=$('resumeLinkedIn');
  resume.hidden=phase!=='rate_limited' || !canResume;
  if (resume.hidden) return;
  const delay=retryAt-Date.now();
  resume.disabled=delay>0;
  // Only re-enable the control. Another request requires a user click.
  if (delay>0) resumeTimer=setTimeout(updateResume,Math.min(delay,2147483647));
}
function liveCounts() {
  const {jobs,remaining}=linkedin.state;
  const matches=search(jobs,filters,searchArea).length;
  return {Retrieved:format(jobs.length),'Filtered out':format(jobs.length-matches),
    Matches:format(matches),Remaining:remaining==null?'Unknown':format(remaining)};
}
function describeLive() {
  return Object.entries(liveCounts()).map(([label,value])=>label+' '+value).join(' · ');
}
function showLive() {
  const {phase,pages}=linkedin.state;
  updateResume();
  $('liveStats').hidden=phase==='idle';
  if (phase==='idle') return;
  $('stopLinkedIn').hidden=phase!=='pending';
  $('liveTitle').textContent='LinkedIn · '+(phase==='live'?'Complete':countLabel(pages,'page')+' read');
  const counts=liveCounts();
  for (const [key,label] of Object.entries({liveRead:'Retrieved',liveFiltered:'Filtered out',liveMatches:'Matches',liveRemaining:'Remaining'})) {
    if ($(key).textContent!==counts[label]) $(key).textContent=counts[label];
  }
}
function showSources() {
  showLive();
  $('boardChoice').hidden=!connected() || !$('includeBoards').checked;
  $('includeBoards').disabled=reading;
  const main=directory.filter(row=>row.board);
  for (const row of main) {
    const {action,stamp}=tiles.get(row.key);
    action.textContent=row.total===null ? row.status : countLabel(row.matches,'match','matches');
    action.disabled=row.total===null;
    action.title=sourceText(row);
    action.setAttribute('aria-label',row.name+' · '+action.textContent);
    action.classList.toggle('reported',row.total!==null);
    if (row.key==='linkedin') {
      stamp.textContent=row.updated?row.status+' · '+age(row.updated).toLowerCase():row.total!==null?'Added here':'';
    } else stamp.textContent=row.updated?'Updated '+age(row.updated).toLowerCase():row.total!==null?'Added here':'';
    stamp.title=row.updated?new Date(row.updated).toLocaleString():'';
    stamp.hidden=!stamp.textContent;
  }
  const missing=filters.days && boardRows.some(j=>j.date===null);
  $('boardSummary').textContent=[liveNotes[linkedin.state.phase],
     reading?'Reading the three search tabs…':'',
     indexStatus==='Unavailable'?'Recent Indeed and Glassdoor listings are unavailable. Refresh to try again.':'',
     cards.size?format(cards.size)+' listings added in this tab.':'',
     missing?'Some listings have no date.':'',
     boardErrors.size?'Check the flagged tabs and read them again.':''].filter(Boolean).join(' ');
  $('showUndated').hidden=!missing;
  if ($('boardRun')) $('boardRun').disabled=reading;
  if ($('boardRetry')) $('boardRetry').disabled=reading;
  if ($('cardStatus')) {
    $('cardStatus').replaceChildren();
    for (const row of main) {
      const line=el('div','status',row.name);
      line.append(el('strong','',statusText(row)));
      $('cardStatus').append(line);
      if(boardErrors.has(row.key)) $('cardStatus').append(el('p','problem',boardErrors.get(row.key)));
    }
    $('sendDesktop').disabled=$('clearCards').disabled=!cards.size || reading;
  }
  updateBoardLinks();
  if ($('sourceList')) drawCoverage();
}
function drawCoverage(){
  const active=$('sourceList'), query=normal($('sourceFind').value);
  const mode=$('sourceKinds').querySelector('[aria-pressed="true"]').dataset.kind;
  const items=directory.filter(r=>(mode==='all' || (mode==='boards')===r.board) && normal(r.name).includes(query));
  $('retrySources').hidden=scanning || ![...sources.values()].some(s=>s.error);
  const lines=document.createDocumentFragment();
  for(const row of items) {
    const line=el('div','sourceLine');
    const label=el('span','',row.name);
    if(row.board) label.append(el('small','boardType',row.updated?'Updated '+age(row.updated).toLowerCase():'Job board'));
    const count=el('strong','',statusText(row));
    if (row.key==='linkedin' && linkedin.state.phase!=='idle')
      label.append(el('small','boardType',describeLive()));
    line.append(label,count);
    if (row.total!==null) {
      const b=button('sourceLink','',()=>chooseSource(row.key));
      b.append(...line.childNodes,icon('right'));
      b.setAttribute('aria-label',sourceText(row)+' · Show matches');
      line.append(b);
    } else if (row.board) {
      label.replaceChildren(boardLink(row.key,row.name),...label.querySelectorAll('small'));
      line.replaceChildren(label,count);
    }
    lines.append(line);
  }
  if(!items.length) lines.append(el('p','small','No sources found. Try another name.'));
  active.replaceChildren(lines);
}
function openCoverage(boardsOnly=false) {
  if (savedView) view(false);
  apply();
  const entry=el('input');entry.type='search';entry.id='sourceFind';entry.placeholder='Find a source';
  entry.setAttribute('aria-label',entry.placeholder);
  entry.oninput=drawCoverage;
  const kinds=el('div','sourceKinds');kinds.id='sourceKinds';
  for (const [key,label] of [['all','All '+directory.length],['boards','Job boards '+Object.keys(names).length],['employers','Employers '+boards.length]]) {
    const choice=button('',label,()=>{
      for (const b of kinds.children) b.setAttribute('aria-pressed',String(b===choice));
      entry.value='';drawCoverage();
    });
    choice.dataset.kind=key;
    choice.setAttribute('aria-pressed',String(key===(boardsOnly?'boards':'all')));
    kinds.append(choice);
  }
  const list=el('div');list.id='sourceList';
  const retry=button('secondary','Retry unavailable employers',()=>{$('modal').close();load(true);});retry.id='retrySources';
  modal('Board coverage',kinds,entry,
    el('p','small','Select a count to see matches. Live LinkedIn counts show unique listings. Filtered out includes grouped duplicates. Remaining is unknown until LinkedIn signals the end. Indeed and Glassdoor show a rotating sample of US listings. Jobs on several boards count once.'),
    retry,list);
  drawCoverage();
  $('modal').scrollTop=0;
}
function routeCoverage() {
  if (location.hash==='#boards' || location.hash==='#sources') openCoverage(location.hash==='#boards');
}
$('modal').addEventListener('close',()=>{
  if (['#boards','#sources'].includes(location.hash)) history.replaceState(null,'',location.pathname+location.search);
});
addEventListener('hashchange',routeCoverage);
$('clearScope').onclick=()=>chooseSource('');
$('filters').addEventListener('input',event=>{
  updateBoardLinks();
  if (['title','location'].includes(event.target.id) && linkedin.state.phase!=='idle') {
    // Typing invalidates the last search without sending any keystrokes.
    linkedin.clear();
    if (scope==='linkedin') scope='';
    render({preserve:true});
  }
});

function mergeCards(rows,live,manual=false) {
  let valid=0;
  for(const raw of rows.slice(0,3000)){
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
function addHTML(html,live,filename="") {
  if (reading) return;
  const status=$('pasteStatus');
  if(!status) return;
  if(!html || html.length>12000000) {
    status.textContent='Use a smaller HTML results page or copy the job cards with their links.';
    return;
  }
  // A template keeps the user's HTML inert. Never attach its content to the document.
  let rows;
  if (/\.(csv|json)$/i.test(filename)) rows=jobSpyRows(html,/\.csv$/i.test(filename));
  else {
    const box=el('template');
    box.innerHTML=html;
    rows=collect(box.content);
  }
  const before=cards.size, found=mergeCards(rows,live,true);
  status.textContent=found ? format(cards.size-before)+' new listings added. Repeated links count once.' :
    'No job cards found. Copy results with links or use a saved HTML page or JobSpy export.';
  if (found) scope='';
  render();
}
function exportCards() {
  const blob=new Blob([JSON.stringify([...cards.values()].map(exchange))],{type:'application/json'});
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
  const intro=el('p','','Choose Search jobs for live LinkedIn results. To add more, open a board → Copy results with links → Paste below.');
  const status=el('div');status.id='cardStatus';
  const options=el('div','boardLinks');
  const run=button('solid','Search all three',()=>apply('search'));run.id='boardRun';
  const retry=button('secondary','Read tabs again',()=>{});retry.id='boardRetry';
  if (connected()) {
    const toggle=el('label','check','Open all three boards in new tabs when I search');
    const optIn=el('input');
    optIn.type='checkbox';
    optIn.checked=$('includeBoards').checked;
    optIn.onchange=()=>{$('includeBoards').checked=optIn.checked;showSources();};
    toggle.prepend(optIn);
    options.append(run,retry,toggle);
    intro.textContent='For more jobs, open three tabs with your search. Sign in or scroll there if needed → Read tabs again.';
  } else {
    const zip=external('https://github.com/realchrishack/RoleIndex/releases/download/v0.5.0/RoleIndex-Boards-0.5.0.zip','Get the connector');
    const guide=external('https://github.com/realchrishack/RoleIndex/blob/main/docs/Guide.md#connect-job-boards','Setup guide');
    guide.className='link';
    options.append(zip,guide);
  }
  const paste=el('textarea','boardPaste');
  paste.rows=2;paste.placeholder='Paste copied job cards here';paste.setAttribute('aria-label',paste.placeholder);
  paste.onpaste=e=>{e.preventDefault();addHTML(e.clipboardData.getData('text/html'),true);};
  const file=el('input');file.type='file';file.accept='.htm,.html,.csv,.json,text/html,text/csv,application/json';file.multiple=true;file.hidden=true;
  const feedback=el('p','small');feedback.id='pasteStatus';feedback.setAttribute('role','status');
  file.onchange=async()=>{
    const pages=Array.from(file.files).slice(0,10);
    const before=cards.size;
    let errors=0;
    for(const page of pages){
      try {
        if(page.size>12000000) throw new Error('File too large');
        addHTML(await page.text(),false,page.name);
        if(feedback.textContent.startsWith('No job')) errors++;
      } catch {errors++;}
    }
    if(errors || pages.length>1) feedback.textContent=format(cards.size-before)+' new listings from '+(pages.length-errors)+' files.'+
      (errors?' Use board HTML or JobSpy CSV or JSON under 12 MB.':'');
    file.value='';
  };
  const actions=el('div','boardLinks');
  const download=button('secondary','Export for desktop',exportCards);download.id='sendDesktop';
  const clear=button('link','Clear added jobs',()=>{cards.clear();manualCards.clear();boardErrors.clear();scope='';feedback.textContent='';render();});clear.id='clearCards';
  actions.append(button('secondary','Open files',()=>file.click()),download,clear);
  const confirm=button('solid','Show results',()=>{$('modal').close();render();});
  const tip=el('p','small','Or open a saved HTML page or JobSpy CSV or JSON. Check the location on each board. Only matching jobs enter your total.');
  const info=el('p','small','Export and clear apply only to jobs added in this tab. These additions disappear on reload. Boards you open receive your search terms.');
  const setup=el('div','connectorSetup');
  setup.append(el('h3','','Optional browser connector'),
    el('p','small','To read results from your own search tabs, use RoleIndex Boards in Chrome or Brave on desktop.'),options);
  const manual=[links,paste,file,feedback,actions,tip,confirm];
  modal('Indeed, Glassdoor & LinkedIn',intro,...(connected()?[options,status,...manual]:[...manual,status,setup]),info);
  $('modal').scrollTop=0;
  showSources();
}
$('manageBoards').onclick=()=>openBoards();
$('includeBoards').onchange=showSources;
// Handle explicit paste gestures on the search page. Never read the system
// clipboard in the background or interfere with text fields.
document.addEventListener('paste',e=>{
  if (savedView || reading || $('modal').open || e.target.closest('textarea,input,[contenteditable]')) return;
  const html=e.clipboardData?.getData('text/html');
  if (!html || !/(indeed\.com|glassdoor\.com|linkedin\.com|job-card-component-ref-)/i.test(html)) return;
  e.preventDefault();openBoards();addHTML(html,true);
});
$('showUndated').onclick=()=>{$('days').value='0';apply('filter');};
document.addEventListener('roleindex-boards',event=>{
  const {phase,results,read}=event.detail||{};
  if(phase==='ready') {showSources();return;}
  if(phase==='start') {
    reading=true;
    if(!read && opened) {
      for(const [url] of cards) if(!manualCards.has(url)) cards.delete(url);
    }
    if (!read) scope='';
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
  if (!savedView) {
    const {rows,updated}=combineCards(indexCards,cards,Date.now(),linkedin.state);
    boardRows=rows;
    allMatches=search(records.concat(rows),filters,searchArea);
    directory=coverageRows(boards,sources,rows,allMatches,boardErrors,reading,{updated,status:indexStatus,linkedin:linkedin.state});
  }
  if (scope==='linkedin' && !savedView && !linkedin.state.updated && linkedin.state.phase!=='pending' &&
      !boardRows.some(job=>job.provider==='linkedin')) scope='';
  const selectedSource=directory.find(r=>r.key===scope);
  $('sourceScope').hidden=savedView || !selectedSource;
  if(selectedSource) $('clearScope').replaceChildren('Showing '+selectedSource.name+' · All sources',icon('x'));
  visible = savedView ? [...saved.values()].sort((a,b) => filters.sort === 'company'
    ? a.company.localeCompare(b.company) : (b.date||0)-(a.date||0)) : scope ? allMatches.filter(j=>onSource(j,scope)) : allMatches;
  showSources();
  selection = (preserve || savedView) && visible.some(j=>j.url===old?.url) ? visible.find(j=>j.url===old.url) : visible[0] || null;
  const progress = !savedView && (scanning || reading || linkedin.state.phase==='pending');
  const failed = [...sources.values()].filter(s=>s.error).length;
  const unavailable = !!liveNotes[linkedin.state.phase] && linkedin.state.phase!=='pending';
  const incomplete = !savedView && unavailable && (!scope || scope==='linkedin') && !visible.length;
  const outage = !progress && !savedView && failed === boards.length && !boardRows.length;
  $('heading').textContent = savedView ? 'Saved jobs' : progress && !visible.length ? 'Finding jobs…' :
    outage ? 'Job openings' : incomplete ? 'Results incomplete' : format(visible.length)+' '+(visible.length === 1 ? 'job' : 'jobs')+' found';
  $('report').disabled = !visible.length || progress;
  $('more').hidden = limit >= visible.length;
  $('refresh').disabled = scanning;
  $('refresh').hidden = savedView;
  $('coverage').classList.toggle('warn',!!failed || indexStatus==='Unavailable' || unavailable);
  const reporting=sources.size-failed+boardTotal();
  $('boardCount').textContent=format(reporting)+' of '+directory.length+' sources reporting';
  setNotice(savedView ? 'Saved on this browser. Open the original posting to confirm it’s still available.'
    : outage ? 'Unable to reach the employer boards. Check your connection and try again.'
    : !progress && failed ? failed+' of '+boards.length+' employer boards unavailable. Showing partial results. Select the board count for details.' : '');
  const content = document.createDocumentFragment();
  if (!visible.length) {
    const empty = el('div','empty');
    if (savedView) empty.append(el('strong','','No saved jobs yet'),'Use the bookmark beside a job to save it here.',button('secondary','Find jobs',()=>view(false)));
    else if (progress) empty.append(el('strong','','Checking job boards…'),'Results appear here as boards respond.');
    else if (outage) empty.append(el('strong','','Search unavailable'),button('secondary','Try again',()=>apply('refresh')));
    else if (incomplete) empty.append(el('strong','','No matches in the results received'),liveNotes[linkedin.state.phase]);
    else if (filters.days && boardRows.some(row=>row.date===null))
      empty.append(el('strong','','No matches with these filters'),'Some cards have no posting date.',button('secondary','Include undated jobs',()=>{$('days').value='0';apply('filter');}));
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
  const refreshIndex=!onlyFailed || indexStatus==='Unavailable';
  if (refreshIndex) {indexCards.clear(); indexStatus='Checking…';}
  scanning = true;
  render();
  async function loadBoards() {
    if (!refreshIndex) return;
    try {
      const data=await fetchIndex(controller.signal);
      if (controller.signal.aborted) return;
      indexCards=data;
      indexStatus='';
    } catch {
      if (controller.signal.aborted) return;
      indexStatus='Unavailable';
    }
    render({preserve:true});
  }
  const employerLoad=scan(selected,controller.signal,result=>{
    sources.set(result.board.company,result);
    records.push(...result.rows);
    if (!renderTimer) renderTimer=setTimeout(()=>{
      renderTimer=null;
      if (!controller.signal.aborted) render({preserve:true});
    },350);
  });
  await Promise.all([loadBoards(),employerLoad]);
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
  $('days').parentNode.classList.toggle('active',!!filters.days);
  $('employers').classList.toggle('active',!!filters.skip.length);
  $('employers').querySelector('span').textContent=filters.skip.length ? filters.skip.length+' excluded' : 'Exclude companies';
  showArea();
}
function apply(action='local') {
  hideOptions();
  const previous=filters;
  filters = {...filters,title:$('title').value.trim(),location:$('location').value.trim(),days:+$('days').value,
    mode:$('mode').value, radius:+$('radius').value};
  searchArea=region();
  updateFilters();
  limit=30;
  const submitted=action==='search' || action==='refresh';
  const sameTerms=filters.title===previous.title && filters.location===previous.location;
  if (submitted) scope='';
  if (submitted || (action==='filter' && sameTerms && linkedin.state.phase!=='idle')) {
    linkedin.run(filters,searchArea.city);
  } else if (!sameTerms || action==='reset') {
    linkedin.clear();
    if (scope==='linkedin') scope='';
  }
  if (action==='refresh' || (submitted && !scanning && (Date.now()-completedAt > 300000 || !records.length))) load();
  else render();
}
function reset() {
  $('title').value=$('location').value=$('mode').value='';
  $('radius').value='25'; $('days').value='0';scope='';
  filters.sort=$('sort').value='date';
  filters.skip=[];
  apply('reset');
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
$('refresh').onclick=()=>apply('refresh');
$('filters').onsubmit=e=>{e.preventDefault();apply('search');document.activeElement.blur();};
$('filters').onreset=e=>{e.preventDefault();reset();};
$('mode').onchange=$('days').onchange=$('radius').onchange=()=>apply('filter');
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
    const names=[...new Set([...boards,...boardRows].map(b=>b.company))].sort().filter(c=>normal(c).includes(normal(field.value)));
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
$('coverage').onclick=()=>openCoverage();
$('about').onclick=()=>{
  modal('How it works',
    el('h3','','1. Choose a role and place'),
    el('p','','Enter a title or separate several titles with commas. Choose a US city for a radius or a state for statewide results. Leave both fields blank to browse all roles.'),
    el('h3','','2. Compare openings'),
    el('p','','When you search, RoleIndex sends the job title, location and search filters to LinkedIn. Refresh or change the work setup, date or radius to run a new search. Saved jobs and excluded companies stay in your browser.'),
    el('p','','RoleIndex also checks 49 employers and includes a rotating US sample from Indeed and Glassdoor, seen within 72 hours. Select a count to see matches or a board name to search there. Duplicates count once.'),
    el('h3','','3. Save or apply'),
    el('p','','Bookmark jobs in this browser or download a report. Open the employer’s site to apply. RoleIndex never sends an application.'),
    el('p','small','LinkedIn loads in batches until the public results end or a limit is reached. Stop keeps your results. After a break, the first page can take a minute. Employer feeds and the US sample can be reused for five minutes. Opening a job can request its description. Employers and hosting services can see normal web requests.'),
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
  if(!savedView && scope) header.append(el('p','','Showing only '+directory.find(r=>r.key===scope).name));
  if(!savedView && filters.skip.length) header.append(el('p','','Excluded companies: '+filters.skip.join(', ')));
  header.append(el('small','','Report generated '+new Date().toLocaleString()+'. Confirm availability, dates and eligibility on the employer’s site.'));
  doc.body.append(header);
  if(!savedView){
    const stats=el('details'), failed=[...sources.values()].filter(s=>s.error);
    stats.append(el('summary','',(boards.length-failed.length)+' of '+boards.length+' employers responded · '+boardTotal()+' of 3 boards reporting · '+format(records.length+boardRows.length)+' listings before filters'));
    const linkedRow=directory.find(row=>row.key==='linkedin');
    stats.append(el('p','',sourceText(linkedRow)),el('p','','Indeed and Glassdoor include a rotating US sample seen within 72 hours. Updates are relative to the time of this report.'));
    if (cards.size) stats.append(el('p','',format(cards.size)+' listings added in this tab before deduplication.'));
    const ul=el('ul');
    for(const row of directory) ul.append(el('li','',sourceText(row)));
    if(scope) stats.append(el('p','','Counts show all sources before the source selection.'));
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
routeCoverage();
