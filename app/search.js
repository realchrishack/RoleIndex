import { providers, states } from './boards.js';

export const boards = Object.entries(providers).flatMap(([provider, names]) =>
  Object.entries(names).map(([slug, company]) => ({ provider, slug, company })));
export const DAY = 86400000;
const words = value => ' ' + normal(value) + ' ';
export function normal(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\d+#]+/gu, ' ').trim();
}
const trim = (value, cap = 300) => typeof value === 'string' ?
  value.replace(/\s+/gu, ' ').trim().slice(0, cap) : '';
const privateKeys = new Set('token idtoken accesstoken refreshtoken password passwd apikey authorization auth secret code session sessionid signature xamzsignature email applicantid candidateid ticket'.split(' '));
export function publicURL(raw) {
  if (typeof raw !== 'string' || !/^https:\/\/[a-z\d.-]+\.[a-z]{2,}\//i.test(raw) ||
      /[\s\\\x00-\x1f]/.test(raw) || raw.length > 3000) return '';
  try {
    const url = new URL(raw);
    const keys = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1).split('?').pop()).keys()];
    for (const k of keys) {
      if (privateKeys.has(k.toLowerCase().replace(/[^a-z0-9]/g, ''))) return '';
      if (/^(utm_.+|gh_src|refid|trackingid|trk|fbclid|gclid)$/i.test(k)) url.searchParams.delete(k);
    }
    return url.href;
  } catch { return ''; }
}

export function plain(text) {
  // Keep descriptions as inert text. Never insert job HTML in the page.
  const decode = s => s.replace(/&(#\d+|#x[\da-f]+|amp|lt|gt|quot|apos|nbsp|rsquo|lsquo|ldquo|rdquo|ndash|mdash);/gi,
    (literal, name) => {
      if (name[0] !== '#') return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',
        rsquo:'’',lsquo:'‘',ldquo:'“',rdquo:'”',ndash:'–',mdash:'–'})[name.toLowerCase()] || literal;
      const n = Number(name.slice(1).replace(/^x/i, '0x'));
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    });
  return trim(decode(decode(String(text || '').slice(0, 75000))
    .replace(/<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
    .replace(/<[^>]{1,1000}>/g, ' ')), 2000);
}

export function normalize(job, board, now = Date.now()) {
  if (!job || job.isListed === false || job.active === false || job.closed ||
      job.isClosed || job.closedAt || job.closed_at || job.internal_job_id === null ||
      /^(closed|expired|inactive|archived|unpublished)$/i.test(job.status) ||
      Date.parse(job.application_deadline) < now) return null;
  const ash = board.provider === 'ashby';
  const url = publicURL(ash ? job.jobUrl : job.absolute_url);
  const title = trim(job.title);
  if (!title || !url) return null;
  const locations = ash ? [job.location, ...(Array.isArray(job.secondaryLocations) ?
    job.secondaryLocations.map(item => item?.location) : [])] : [job.location?.name];
  const place = [...new Set(locations.map(p => trim(p)).filter(Boolean))].join(' / ');
  const field = job.workplaceType || (Array.isArray(job.metadata) ? job.metadata.filter(m =>
    /workplace|work (?:type|model|arrangement|location)|remote/i.test(m?.name)).map(m => m.value).join(' ') : '');
  const hint = field || place;
  const mode = /\bhybrid\b/i.test(hint) ? 'Hybrid' : /\b(on[ -]?site|in[ -]?office|in[ -]?person)\b/i.test(hint)
    ? 'On-site' : job.isRemote === true || /\bremote\b/i.test(hint) ? 'Remote' : '';
  const stamp = ash ? job.publishedAt : job.first_published;
  const time = /T.+(Z|[+-]\d\d:?\d\d)$/.test(stamp) ? Date.parse(stamp) : NaN;
  const date = time <= now ? time : null;
  const pay = trim(job.compensation?.compensationTierSummary || job.compensation?.scrapeableCompensationSalarySummary);
  const summary = trim(job.descriptionPlain, 1600) || plain(job.content || job.descriptionHtml);
  return { ...board, url, title, place, mode, date, pay, summary,
    id: /^\d+$/.test(job.id) ? String(job.id) : '',
    req: trim(String(job.requisition_id ?? '')), department: trim(job.department),
    type: trim(job.employmentType).replace(/([a-z])([A-Z])/g, '$1 $2'),
    application: publicURL(job.applyUrl) };
}

function endpoint(board) {
  return board.provider === 'ashby'
    ? 'https://api.ashbyhq.com/posting-api/job-board/' + encodeURIComponent(board.slug) + '?includeCompensation=true'
    : 'https://boards-api.greenhouse.io/v1/boards/' + encodeURIComponent(board.slug) + '/jobs';
}
async function download(url, parent, ms) {
  const control = new AbortController();
  const stop = () => control.abort();
  if (parent?.aborted) stop();
  parent?.addEventListener('abort', stop, {once: true});
  const timeout = setTimeout(stop, ms);
  try {
    const response = await fetch(url, { signal: control.signal, credentials: 'omit',
      referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    if (Number(response.headers.get('content-length')) > 48 * 1024 * 1024) throw new Error('Board too large');
    return await response.json();
  } finally {
    clearTimeout(timeout);
    parent?.removeEventListener('abort', stop);
  }
}
export async function description(row, signal) {
  if (row.summary || row.provider !== 'greenhouse' || !/^\d+$/.test(row.id)) return row.summary;
  if (!boards.some(b => b.slug === row.slug && b.provider === row.provider)) return '';
  const detail = await download(endpoint(row) + '/' + row.id, signal, 9000);
  return String(detail.id) === row.id ? plain(detail.content) : '';
}
export async function scan(selected, signal, progress, concurrency = 6) {
  const pending = [...selected];
  async function worker() {
    while (pending.length && !signal.aborted) {
      const board = pending.shift();
      let rows = [], error = '';
      try {
        const {jobs} = await download(endpoint(board), signal, 30000);
        if (!Array.isArray(jobs)) throw new Error('Unexpected reply');
        rows = jobs.map(j => normalize(j, board)).filter(Boolean);
      } catch (e) {
        error = e.name === 'AbortError' ? 'Timed out' : /^HTTP \d+$/.test(e.message) ? e.message : 'Unavailable';
      }
      if (!signal.aborted) progress({board, rows, error});
    }
  }
  await Promise.all(Array.from({length: Math.min(pending.length, concurrency)}, worker));
}

const stateCode = new Map(Object.entries(states).flatMap(([abbr, name]) =>
  [[normal(abbr), abbr], [normal(name), abbr]]));
export function cityIndex(csv) {
  const cities = [], pairs = new Map(), byName = new Map();
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const parts = line.split(','), lon = Number(parts.pop()), lat = Number(parts.pop()), abbr = parts.pop();
    if (!states[abbr] || !Number.isFinite(lat+lon)) continue;
    const name = parts.join(',').replace(/^"|"$/g, '');
    const key = normal(name), label = name + ', ' + abbr;
    const city = {name, abbr, label, lat, lon, key, match: normal(label)};
    cities.push(city);
    pairs.set(city.match, city);
    pairs.set(key + ' ' + normal(states[abbr]), city);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(city);
  }
  return {cities, pairs, byName};
}
export function suggestions(input, index) {
  const key = normal(input);
  if (!key) return [];
  const starts = Object.values(states).filter(s => normal(s).startsWith(key) || stateCode.get(key) === stateCode.get(normal(s)));
  const cities = index ? (index.byName.get(key) || []).concat(index.cities.filter(c => c.match.startsWith(key)))
    .sort((a,b) => (a.key !== key)-(b.key !== key) || a.match.length-b.match.length || a.label.localeCompare(b.label)) : [];
  return [...new Set([...starts, ...cities.map(c => c.label)])].slice(0, 9);
}
function miles(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat-a.lat)*rad/2)**2 + Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lon-a.lon)*rad/2)**2;
  return 7918 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function hasState(text, code) {
  // LinkedIn uses this region in place of a city and postal abbreviation.
  if (code==='TX' && /^dallas (?:fort|ft) worth metroplex(?: (?:on site|onsite|remote|hybrid))?$/.test(normal(text))) return true;
  text = text.replace(/\bD\.\s*C\./gi, 'DC');
  if (code === 'WA') text = text.replace(/\bWashington\s*,?\s*(?:DC|District of Columbia)\b/gi, 'DC');
  if (code === 'VA') text = text.replace(/\bWest Virginia\b/gi, 'WV');
  if (code === 'NV') text = text.replace(/\bNevada City\b/gi, '');
  if (code === 'KS') text = text.replace(/\bKansas City\b/gi, '');
  if (code === 'CA') text = text.replace(/\b(?:Canada|Toronto|Vancouver|Ottawa|Montreal)\s*,\s*CA\b/gi, '');
  return words(text).includes(words(states[code])) || new RegExp('(?:^|[ ,()/;-])' + code + '(?=$|[ ,()/;-])').test(text);
}
function usRemote(place) {
  return /\b(united states|usa|u\.s\.a?|us)\b/i.test(place) &&
    !/\b(except|exclud|not available|only in|outside|restricted)/i.test(place) &&
    !Object.keys(states).some(code => hasState(place, code));
}
export function areaFor(input, radius, index, remote = false) {
  const key = normal(input);
  if (!key) return {match: () => true};
  const code = stateCode.get(key);
  if (code) {
    return {state: code, match: job => hasState(job.place, code) ||
      (remote && job.mode === 'Remote' && usRemote(job.place))};
  }
  const center = index?.pairs.get(key);
  if (!center) return {match: job => words(job.place).includes(' '+key+' ')};
  const near = new Map();
  for (const city of index.cities) {
    if (city !== center && (!radius || Math.abs(city.lat-center.lat) > radius/68 || miles(center,city) > radius)) continue;
    if (!near.has(city.key)) near.set(city.key, new Set());
    near.get(city.key).add(city.abbr);
  }
  return {city: center, match: job => job.place.split(/\s*(?:\/|;|\||•)\s*/).some(part => {
    const name = words(part);
    for (const [city, codes] of near) {
      if (!name.includes(' ' + city + ' ')) continue;
      if ([...codes].some(c => hasState(part,c))) return true;
      if (index.byName.get(city).length === 1 && !Object.keys(states).some(c => hasState(part,c))) return true;
    }
    return false;
  })};
}
const employer = name => normal(name.replace(/&/g,' and ').replace(/[.’']/g,''))
  .replace(/(?: (?:inc|incorporated|corp|corporation|llc|ltd|limited|plc|llp))+$/,'');
const site = place => normal(place.replace(/\b(?:united states(?: of america)?|usa)\b/ig,'')
  .replace(/\((?:remote|hybrid|on[ -]?site)\)/ig,''));
export function search(records, filters, area, now = Date.now()) {
  const terms = filters.title.split(',').map(normal).filter(Boolean);
  const seen = new Set(), grouped = new Map(), hits = [], byPlace = new Map();
  const skip = new Set(filters.skip.map(employer));
  const isPrimary = j => ['indeed','glassdoor','linkedin'].includes(j.provider);
  const ordered = records.some(isPrimary)
    ? [...records.filter(j=>!isPrimary(j)), ...records.filter(isPrimary)] : records;
  for (const job of ordered) {
    if ((skip.size && skip.has(employer(job.company))) || (filters.mode && job.mode !== filters.mode)) continue;
    if (filters.days && (job.date === null || (job.oldest ?? job.date) < now - filters.days * DAY)) continue;
    if (terms.length && !terms.some(t => normal(job.title).includes(t))) continue;
    if (!area.match(job) || seen.has(job.url)) continue;
    seen.add(job.url);
    const co=employer(job.company), key=[co,normal(job.title),site(job.place)].join('|');
    // Employer records come first. Keep different requisitions distinct, even
    // at the same location. A board copy may lack a requisition altogether.
    let target=key;
    if (job.req) {
      target=co+'|req|'+job.req.toLowerCase();
      if (!byPlace.has(key)) byPlace.set(key,target);
    } else if (byPlace.has(key)) target=byPlace.get(key);
    const existing=grouped.get(target);
    if (existing!==undefined) {
      const hit=hits[existing];
      if (hit.provider!==job.provider && !hit.also?.some(src=>src.url===job.url)) {
        const also=[...(hit.also||[]),{provider:job.provider,url:job.url,company:job.company}];
        hits[existing]={...hit,also};
      }
      continue;
    }
    grouped.set(target,hits.length);
    hits.push(job);
  }
  return hits.sort((a,b) => (filters.sort === 'company' && a.company.localeCompare(b.company))
    || (b.date || 0)-(a.date || 0) || a.title.localeCompare(b.title));
}
