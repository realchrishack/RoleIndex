import '../connect/reader.js?v=0.4.1';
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

const sourceOf = job => Object.hasOwn(names,job.provider) ? job.provider : 'employer:'+job.company;
const sourcesOf = job => new Set([sourceOf(job), ...(job.also || []).map(sourceOf)]);
export const onSource = (job, key) => sourcesOf(job).has(key);

// One directory for the search screen, coverage dialog and downloaded report.
// A job can match several sources but only contributes once per source.
export function coverageRows(boards, responses, cards, matches, errors, reading=false) {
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
    rows.push({key,name,board:true,total:totals.get(key) ?? null,
      status:reading?'Reading…':errors.has(key)?'Check tab':totals.has(key)?'':'Not searched'});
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
