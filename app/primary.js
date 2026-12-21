import '../connect/reader.js';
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
