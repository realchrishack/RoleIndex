import {primaryJob} from './primary.js?v=0.6.1';
import {states} from './boards.js';

// The public site uses a single fixed service. Local development serves
// /api/linkedin on the same origin as the preview.
const endpoint=['127.0.0.1','localhost','[::1]'].includes(globalThis.location?.hostname)
  ? '/api/linkedin' : 'https://roleindex-linkedin.onrender.com/api/linkedin';
function failure(code='unavailable') {
  return Object.assign(new Error('LinkedIn search failed'),{code});
}

export function readLinkedIn(data,mode='') {
  if (!Array.isArray(data?.jobs) || data.jobs.length>20 || typeof data.partial!=='boolean') throw failure();
  const unique=new Map();
  let partial=data.partial;
  for (const card of data.jobs) {
    if (typeof card?.id!=='string' || !/^[0-9]{6,18}$/.test(card.id) || !card.location?.trim?.()) {
      partial=true;
      continue;
    }
    const job=primaryJob({provider:'linkedin',url:'https://www.linkedin.com/jobs/view/'+card.id+'/',
      title:card.title,company:card.company,location:card.location,date:card.date});
    if (!job) {partial=true;continue;}
    // The LinkedIn search includes a workplace filter. The card itself
    // may omit the work setup. Preserve any conflicting explicit indication.
    if (!job.mode && mode) job.mode=mode;
    unique.set(job.url,job);
  }
  if (!unique.size && partial) throw failure();
  return {jobs:[...unique.values()],partial};
}

export async function fetchLinkedIn({title,location,mode,days,radius},signal) {
  signal.throwIfAborted();
  const control=new AbortController();
  const abort=()=>control.abort();
  signal.addEventListener('abort',abort,{once:true});
  const timeout=setTimeout(abort,90000);
  try {
    const state=states[location.toUpperCase()];
    const response=await fetch(endpoint,{method:'POST',signal:control.signal,
      cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({title,location:state||location,mode,days,radius})});
    if (response.status===429) {
      const error=failure('rate_limited');
      const seconds=Number(response.headers.get('Retry-After'));
      if (Number.isSafeInteger(seconds) && seconds>0 && seconds<=31536000)
        error.retryAt=Date.now()+seconds*1000;
      throw error;
    }
    if (response.status===504) throw failure('timeout');
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')
      || Number(response.headers.get('content-length'))>160000) throw failure();
    const result=readLinkedIn(await response.json(),mode);
    control.signal.throwIfAborted();
    return result;
  } catch (error) {
    signal.throwIfAborted();
    if (control.signal.aborted) throw failure('timeout');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort',abort);
  }
}
