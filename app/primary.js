import '../connect/reader.js?v=0.5.0';
export const {names, queries, collect} = globalThis.RoleIndexReader;
const {listing}=globalThis.RoleIndexReader;
export const boardName = job => names[job.provider] || (job.provider==='ashby'?'Ashby':'Greenhouse');
const clean = value => typeof value === 'string' ? value.replace(/\s+/g,' ').trim().slice(0,300) : '';
const HOUR=3600000;

// Preserve the precision the board actually showed. Saved HTML has no reliable
// observation time, so never turn "today" from an old file into a new opening.
function posted(value, seen, live) {
  const day = value.match(/^(\d{4}-\d\d-\d\d)$/)?.[1];
  if (day) {
    const date=Date.parse(day+'T00:00:00');
    if (Number.isFinite(date) && date<=seen && new Date(date).getDate()===+day.slice(-2))
      return {date,posted_day:day};
  }
  if (/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value) && Date.parse(value)<=seen)
    return {date:Date.parse(value),posted_at:value};
  if (live) {
    const match=value.match(/\b(\d{1,3})\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d)\b(?: ago)?/i);
    const n=match?+match[1]:0, unit=match?.[2][0].toLowerCase();
    const age=unit==='d' ? n*24 : unit==='h' ? n : unit==='m' ? Math.floor(n/60)
      : /\b(just posted|just now|today)\b/i.test(value) ? 0 : null;
    if (age!==null && !/\d\s*\+/.test(value)) {
      const width=unit==='d' || /today/i.test(value) ? 24 : 1;
      return {date:seen-age*HOUR,approximate:true,oldest:seen-(age+width)*HOUR,
        observed:new Date(seen).toISOString(),hours_ago:age,range:width};
    }
  }
  return {date:null};
}

export function primaryJob(raw, seen=Date.now(), live=true) {
  const provider=raw?.provider;
  if (typeof provider!=='string' || !Object.hasOwn(names,provider) || typeof raw.url!=='string') return null;
  const url=listing(provider,raw.url), title=clean(raw.title), company=clean(raw.company);
  if (!url || !title || !company || raw.closed || raw.active===false) return null;
  const place=clean(raw.location), hint=place+' '+clean(raw.workplace);
  const mode=/\bhybrid\b/i.test(hint)?'Hybrid':/\bon[ -]?site\b/i.test(hint)?'On-site':/\bremote\b/i.test(hint)?'Remote':'';
  return {provider,company,title,place,mode,url,...posted(clean(raw.date),seen,live)};
}
export function exchange(job) {
  return {source:boardName(job), title:job.title, company:job.company, location:job.place,
    workplace:job.mode, url:job.url, posted_at:job.posted_at, posted_day:job.posted_day,
    checked:job.observed, hours_ago:job.hours_ago, range:job.range, event:'Posted'};
}
export function jobDate(job,longDate) {
  return job.approximate ? 'Around '+longDate(job.date) : longDate(job.date);
}

// Glassdoor can publish the same job under a title-based link and a partner link.
export function cardId(job) {
  if (job.provider!=='glassdoor') return job.url;
  const p=new URL(job.url).searchParams;
  return 'glassdoor:'+(p.get('jl')||p.get('jobListingId'));
}

const indexURL='https://raw.githubusercontent.com/realchrishack/RoleIndex/public-index/listings.json';
const maxBytes=4_000_000;
const recent=(seen,now)=>seen>=now-72*HOUR && seen<=now+5*60000;

export function parseIndex(payload,now=Date.now()) {
  if (payload?.version!==1 || !Array.isArray(payload.rows) || payload.rows.length>6000)
    throw new Error('Unexpected board index');
  const index=new Map();
  for (const raw of payload.rows) {
    if (typeof raw?.seen!=='string' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(raw.seen)) continue;
    const seen=Date.parse(raw.seen);
    if (!recent(seen,now) || new Date(seen).toISOString().slice(0,19)!==raw.seen.slice(0,19)) continue;
    // Anchor relative board dates to collection time, even when reloading later.
    const job=primaryJob(raw,seen,true);
    if (!job) continue;
    const key=cardId(job);
    if (!index.has(key) || seen>index.get(key).seen) index.set(key,{job,seen});
  }
  return index;
}

// Fetch the same public file for everyone, independently of the live query.
export async function fetchIndex(parent) {
  const control=new AbortController(), stop=()=>control.abort();
  if (parent.aborted) stop();
  parent.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,10000);
  try {
    const response=await fetch(indexURL,{signal:control.signal,credentials:'omit',
      referrerPolicy:'no-referrer',redirect:'error',cache:'no-store'});
    if (!response.ok || Number(response.headers.get('content-length'))>maxBytes)
      throw new Error('Board index unavailable');
    // A compressed or chunked response may omit the decoded length.
    const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
    let size=0, text='';
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>maxBytes) throw new Error('Board index too large');
      text+=decoder.decode(value,{stream:true});
    }
    return parseIndex(JSON.parse(text+decoder.decode()));
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort',stop);
    stop();
  }
}

function waitForPage(ms,signal) {
  return new Promise(resolve=>{
    const timer=setTimeout(finish,ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort',finish);
      resolve();
    }
    signal.addEventListener('abort',finish,{once:true});
  });
}

// Each page belongs to one submitted search. Employer refreshes and
// extension imports can finish independently without reviving an old query.
export function linkedInSearch(fetchLive,onDone) {
  const empty=phase=>({phase,jobs:[],pages:0,remaining:null,stop:null,canResume:false});
  let controller, paused, state=empty('idle');
  function clear() {
    controller?.abort();
    controller=null;
    paused=null;
    state=empty('idle');
  }
  function stop() {
    if (!controller) return;
    controller.abort();
    controller=null;
    state={...state,phase:'stopped',stop:'stopped'};
    onDone();
  }
  async function run({title,location,days,mode,radius},city) {
    // Only forward search fields. Exclusions, saved jobs and imports stay local.
    const query={title,location,days,mode,radius:city?radius:null};
    // Refreshing during Retry-After must not discard the pages already shown.
    if (paused && state.retryAt>Date.now() && Object.keys(query).every(key=>query[key]===paused.query[key])) return;
    clear();
    state=empty('pending');
    return loadPages({query});
  }
  async function resume() {
    if (controller || !paused || !state.canResume || Date.now()<state.retryAt) return;
    const saved=paused;
    paused=null;
    const {retryAt,...previous}=state;
    state={...previous,phase:'pending',canResume:false};
    return loadPages(saved);
  }
  async function loadPages({query,offset=0,partial=false,repeats=0,unique=new Map()}) {
    controller=new AbortController();
    const {signal}=controller;
    if (offset) onDone();
    while (!signal.aborted) {
      let page;
      try {
        page=await fetchLive({...query,offset},signal);
        if (!Array.isArray(page.jobs) || (page.partial && !page.jobs.length)) throw new Error('Incomplete search');
      } catch (error) {
        if (signal.aborted) return;
        const phase=['rate_limited','timeout'].includes(error?.code)?error.code:'unavailable';
        state={...state,phase};
        if (phase==='rate_limited' && Number.isFinite(error.retryAt)) {
          state.retryAt=error.retryAt;
          state.canResume=unique.size>0;
          // Remember the failed position only for an explicit resume.
          paused={query,offset,partial,repeats,unique};
        }
        break;
      }
      if (signal.aborted) return;
      const before=unique.size;
      for (const job of page.jobs) {
        const key=cardId(job);
        if (!unique.has(key)) unique.set(key,job);
      }
      const added=unique.size-before;
      partial ||= page.partial;
      repeats=added ? 0 : repeats+1;
      const stop=page.stop || (repeats>=2?'stalled':null);
      const complete=stop==='exhausted' && !partial;
      const phase=stop ? (complete?'live':'partial') : 'pending';
      state={phase,jobs:[...unique.values()],pages:state.pages+1,updated:Date.now(),
        remaining:page.remaining??null,stop,canResume:false};
      if (stop) break;
      onDone();
      if (signal.aborted) return;
      // Keep JobSpy's minimum pause. Slow down on sparse or repeated pages.
      const delay=added===0 ? 12000 : added*2<page.nextOffset-offset ? 6000 : 3000;
      offset=page.nextOffset;
      await waitForPage(delay,signal);
    }
    if (signal.aborted) return;
    controller=null;
    onDone();
  }
  return {get state(){return state;},run,clear,stop,resume};
}

// Keep personal additions in their own map. In the web app the public index
// may still contain LinkedIn rows for desktop. Never mix them into a search.
export function combineCards(index,additions,now=Date.now(),linkedin) {
  const merged=new Map(additions), updated=new Map();
  if (linkedin?.updated) {
    updated.set('linkedin',linkedin.updated);
    for (const job of linkedin.jobs) {
      const key=cardId(job);
      if (!merged.has(key)) merged.set(key,job);
    }
  }
  for (const [key,{job,seen}] of index) {
    if ((linkedin && job.provider==='linkedin') || !recent(seen,now)) continue;
    if (!merged.has(key)) merged.set(key,job);
    updated.set(job.provider,Math.max(updated.get(job.provider)||0,seen));
  }
  return {rows:[...merged.values()],updated};
}

const sourceOf = job => Object.hasOwn(names,job.provider) ? job.provider : 'employer:'+job.company;
const sourcesOf = job => new Set([sourceOf(job), ...(job.also || []).map(sourceOf)]);
export const onSource = (job, key) => sourcesOf(job).has(key);

// One directory for the search screen, coverage dialog and downloaded report.
// A job can match several sources but only contributes once per source.
export function coverageRows(boards, responses, cards, matches, errors, reading=false, snapshot) {
  const counts=new Map(), totals=new Map();
  for (const job of cards) totals.set(job.provider,(totals.get(job.provider)||0)+1);
  for (const job of matches) {
    for (const key of sourcesOf(job)) counts.set(key,(counts.get(key)||0)+1);
  }
  const rows=boards.map(({company:name})=>{
    const result=responses.get(name);
    return {key:'employer:'+name,name,board:false,
      total:result && !result.error ? result.rows.length : null,
      status:result?.error || (result?'':'Checking…')};
  });
  for (const [key,name] of Object.entries(names)) {
    const updated=snapshot?.updated.get(key);
    if (key==='linkedin' && snapshot?.linkedin) {
      const {phase}=snapshot.linkedin;
      const status={idle:'Search to load',pending:'Searching…',live:'Live',partial:'Partial results',
        rate_limited:'Rate limited',timeout:'Timed out',unavailable:'Unavailable',stopped:'Stopped'}[phase];
      // Only a completed search can return a confirmed zero.
      rows.push({key,name,board:true,total:totals.get(key)??(updated?0:null),status,updated});
      continue;
    }
    const status=reading?'Reading…':errors.has(key)?'Check tab':updated?'':totals.has(key)?(snapshot?'Added here':''):
      snapshot ? snapshot.status || 'No recent data' : 'Not searched';
    rows.push({key,name,board:true,total:totals.get(key) ?? null,status,updated});
  }
  return rows.map(row=>({...row,matches:counts.get(row.key)||0}))
    .sort((a,b)=>a.name.localeCompare(b.name,'en'));
}

// JobSpy exports are local files. Read only fields used to identify a result.
// The CSV writer quotes embedded commas, newlines and double quotes.
function csvRows(text) {
  const rows=[];
  let fields=[], cell='', quoted=false;
  for(let i=0;i<=text.length;i++){
    const c=text[i] ?? '\n';
    if (c==='"') {
      if(quoted && text[i+1]==='"'){cell+='"';i++;}
      else quoted=!quoted;
    } else if(!quoted && (c===',' || c==='\n' || c==='\r')) {
      fields.push(cell);cell='';
      if(fields.length>256) throw new Error('Too many columns');
      if(c!==',') {
        if(fields.length>1) rows.push(fields);
        if(rows.length>3001) throw new Error('Too many jobs');
        fields=[];
        if(c==='\r' && text[i+1]==='\n') i++;
      }
    } else if(cell.length<3000) cell+=c;
  }
  if (quoted) throw new Error('Incomplete row');
  const header=rows.shift() || [];
  return rows.map(r=>Object.fromEntries(header.map((field,i)=>[field,r[i]])));
}
export function jobSpyRows(text,csv=false) {
  text=text.replace(/^\uFEFF/,'');
  const items=csv?csvRows(text):JSON.parse(text);
  if(!Array.isArray(items) || items.length>3000) throw new Error('Expected up to 3,000 jobs');
  return items.filter(r=>typeof r?.site==='string' && Object.hasOwn(names,r.site.toLowerCase()))
    .map(r=>({provider:r.site.toLowerCase(),url:r.job_url,title:r.title,company:r.company,location:r.location,
      date:r.date_posted,workplace:String(r.is_remote).toLowerCase()==='true'?'Remote':'',
      closed:r.closed,active:r.active}));
}
