import {primaryJob} from './primary.js?v=0.7.0';
import {states} from './boards.js';

// The public site uses a single fixed service. Local development serves
// /api/linkedin on the same origin as the preview.
const endpoint=['127.0.0.1','localhost','[::1]'].includes(globalThis.location?.hostname)
  ? '/api/linkedin' : 'https://roleindex-linkedin.onrender.com/api/linkedin';
function failure(code='unavailable') {
  return Object.assign(new Error('LinkedIn search failed'),{code});
}

// These bounds apply to a single response and LinkedIn's guest search window.
const pageSizeLimit=20, positionLimit=1000;
export function readLinkedIn(data,mode='',offset=0) {
  if (!Array.isArray(data?.jobs) || data.jobs.length>pageSizeLimit ||
      offset+data.jobs.length>positionLimit || typeof data.partial!=='boolean')
    throw failure();
  const {nextOffset,stop,remaining=null}=data;
  const legacy=offset===0 && !('nextOffset' in data || 'stop' in data || 'remaining' in data);
  if (!legacy) {
    if (remaining!==null && (!Number.isSafeInteger(remaining) || remaining<0)) throw failure();
    if (stop===null) {
      // Advance by the raw positions consumed, including discarded cards.
      if (!data.jobs.length || !Number.isSafeInteger(nextOffset) || nextOffset>=positionLimit ||
          nextOffset-offset<data.jobs.length || nextOffset-offset>pageSizeLimit) throw failure();
    } else {
      if (nextOffset!==null || !['exhausted','source_limit','empty'].includes(stop)) throw failure();
      if (stop==='source_limit' && !data.jobs.length) throw failure();
      // A blank follow-up page can also mean a temporary upstream block.
      if (stop==='empty' && (!offset || data.jobs.length || remaining!==null)) throw failure();
    }
  }
  const unique=new Map();
  let partial=data.partial;
  for (const card of data.jobs) {
    if (typeof card?.id!=='string' || !/^[0-9]{6,18}$/.test(card.id) ||
        typeof card.location!=='string' || !card.location.trim()) {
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
  const jobs=[...unique.values()];
  // During a rolling deploy an older service can return a single capped batch.
  if (legacy) return {jobs,partial:!!jobs.length,nextOffset:null,remaining:null,stop:jobs.length?'legacy':'exhausted'};
  return {jobs,partial,nextOffset,remaining,stop};
}

export async function fetchLinkedIn({title,location,mode,days,radius,offset=0},signal) {
  signal.throwIfAborted();
  if (!Number.isSafeInteger(offset) || offset<0 || offset>=positionLimit) throw failure();
  const control=new AbortController();
  const abort=()=>control.abort();
  signal.addEventListener('abort',abort,{once:true});
  const timeout=setTimeout(abort,90000);
  try {
    const state=states[location.toUpperCase()];
    const response=await fetch(endpoint,{method:'POST',signal:control.signal,
      cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({title,location:state||location,mode,days,radius,offset})});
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
    const result=readLinkedIn(await response.json(),mode,offset);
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
