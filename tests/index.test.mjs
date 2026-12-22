import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseIndex,fetchIndex,combineCards,primaryJob,cardId,coverageRows,onSource,linkedInSearch} from '../app/primary.js';
import {areaFor,search} from '../app/search.js';

const now=Date.parse('2026-12-20T10:00:00Z'), hour=3600000;
const ago=h=>new Date(now-h*hour).toISOString();
const indeed={provider:'indeed',company:'Acme',title:'Designer',location:'Dallas, TX',
  url:'https://www.indeed.com/viewjob?jk=0123456789abcdef',seen:ago(8),date:'2 hours ago'};
const glass={...indeed,provider:'glassdoor',url:'https://www.glassdoor.com/job-listing/designer.htm?jl=123456789',date:''};
const linked={...indeed,provider:'linkedin',url:'https://www.linkedin.com/jobs/view/1122334455/',seen:'2026-12-20T01:00:00+00:00'};
const indexOf=rows=>parseIndex({version:1,rows},now);

test('relative dates use the source observation, and undated listings stay undated',()=>{
  const {rows,updated}=combineCards(indexOf([indeed,glass,linked]),new Map(),now);
  assert.equal(rows[0].date,now-10*hour);
  assert.equal(rows[0].oldest,now-11*hour);
  assert.equal(rows[1].date,null);
  assert.equal(updated.get('linkedin'),now-9*hour);
  assert.equal(updated.get('indeed'),now-8*hour);
});

test('rejects invalid, stale, closed and off-site records without losing good rows',()=>{
  const timestamps=[null,'','recent',34,ago(73),ago(-1),'2026-12-20','2026-12-20T09:59:59','2026-12-20T24:00:00Z'];
  const rows=timestamps.map(seen=>({...indeed,seen}));
  rows.push(null,{...indeed,provider:'other'},{...indeed,closed:true},{...indeed,active:false},
    {...indeed,url:'https://other.invalid/?jk=0123456789abcdef'},glass);
  const index=indexOf(rows);
  assert.equal(index.size,1);
  assert.ok(index.has('glassdoor:123456789'));
  assert.equal(combineCards(index,new Map(),now+65*hour).rows.length,0);
  assert.throws(()=>parseIndex({version:2,rows}));
  assert.throws(()=>indexOf({}));
  assert.throws(()=>indexOf(Array(6001).fill(indeed)));
});

test('latest observation wins and a personal addition overrides the same posting until cleared',()=>{
  const index=indexOf([{...glass,seen:ago(3),title:'Newer'},glass]);
  const job=primaryJob({...glass,title:'My copy',
    url:'https://www.glassdoor.com/partner/jobListing.htm?jobListingId=123456789'},now);
  const manual=new Map([[cardId(job),job]]);
  const merged=combineCards(index,manual,now);
  assert.deepEqual(merged.rows,[job]);
  assert.equal(merged.updated.get('glassdoor'),now-3*hour);
  manual.clear();
  assert.equal(combineCards(index,manual,now).rows[0].title,'Newer');
});

test('cross-listed jobs count once overall and once on each matching board',()=>{
  const {rows,updated}=combineCards(indexOf([indeed,glass,linked]),new Map(),now);
  const hits=search(rows,{title:'Designer',skip:[],days:0},areaFor('Texas',0),now);
  assert.equal(hits.length,1);
  const coverage=coverageRows([],new Map(),rows,hits,new Map(),false,{updated,status:''});
  assert.equal(coverage.length,3);
  assert.ok(coverage.every(r=>r.total===1 && r.matches===1 && r.updated && onSource(hits[0],r.key)));
});

test('a missing source is never a reporting source or a zero-match search',()=>{
  for (const status of ['Checking…','Unavailable','']) {
    const coverage=coverageRows([],new Map(),[],[],new Map(),false,{status,updated:new Map()});
    assert.ok(coverage.every(r=>r.total===null && r.status===(status||'No recent data')));
  }
});

test('one public file loads without search terms or credentials and tabs default to off',async t=>{
  const page=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const url='https://raw.githubusercontent.com/realchrishack/RoleIndex/public-index/listings.json';
  assert.ok(page.includes(url+';'));
  assert.doesNotMatch(page.match(/<input[^>]*id="includeBoards"[^>]*>/)[0],/\bchecked\b/);
  const stub=t.mock.method(globalThis,'fetch',async (resource,opts)=>{
    assert.equal(resource,url);
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.referrerPolicy,'no-referrer');
    assert.equal(opts.redirect,'error');
    return Response.json({version:1,rows:[{...indeed,seen:new Date().toISOString()}]},
      {headers:{'content-type':'text/plain'}});
  });
  assert.equal((await fetchIndex(new AbortController().signal)).size,1);
  assert.equal(stub.mock.callCount(),1);
});

test('rejects outages and oversized responses with or without a declared length',async t=>{
  const payloads=[new Response('',{status:503}),
    new Response('{}',{headers:{'content-length':'4000001'}}),new Response(' '.repeat(4000001))];
  t.mock.method(globalThis,'fetch',async()=>payloads.shift());
  for (const reason of [/unavailable/,/unavailable/,/too large/])
    await assert.rejects(fetchIndex(new AbortController().signal),reason);
});

const submitted={title:'Engineer',location:'Dallas, TX',radius:25,days:7,mode:'Hybrid',skip:['Private'],sort:'date'};
const liveJob=primaryJob({...linked,title:'Engineer',workplace:'Hybrid'},now);
const end={jobs:[],partial:false,nextOffset:null,remaining:0,stop:'exhausted'};
const first={jobs:[liveJob],partial:false,nextOffset:1,remaining:null,stop:null};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function liveCoverage(linkedin,additions=new Map()) {
  const {rows,updated}=combineCards(indexOf([indeed,glass,linked]),additions,now,linkedin);
  const hits=search(rows,{title:'Engineer',skip:[],days:0},areaFor('Texas',0),now);
  const coverage=coverageRows([],new Map(),rows,hits,new Map(),false,{updated,linkedin});
  return {rows,updated,board:coverage.find(row=>row.key==='linkedin')};
}

test('no LinkedIn sample appears before a search, during a request or on a live failure',async()=>{
  for (const [code,label] of [['timeout','Timed out'],['rate_limited','Rate limited'],['other','Unavailable']]) {
    const client=linkedInSearch(async()=>{throw Object.assign(new Error('hidden'),{code});},()=>{});
    assert.equal(liveCoverage(client.state).board.status,'Search to load');
    assert.equal(liveCoverage(client.state).rows.length,2);
    const request=client.run(submitted,true);
    assert.equal(liveCoverage(client.state).board.status,'Searching…');
    assert.equal(liveCoverage(client.state).board.total,null);
    await request;
    const {rows,board,updated}=liveCoverage(client.state);
    assert.equal(board.status,label);
    assert.equal(board.total,null);
    assert.equal(updated.has('linkedin'),false);
    assert.deepEqual(rows.map(j=>j.provider),['indeed','glassdoor']);
  }
});

test('each search issues a fresh query and only sends relevant filter fields',async()=>{
  const calls=[];
  const client=linkedInSearch(async query=>{calls.push(query);return end;},()=>{});
  assert.equal(calls.length,0);
  await client.run(submitted,true);
  await client.run(submitted,true);
  await client.run({...submitted,radius:0},true);
  await client.run({...submitted,location:'Texas'},false);
  assert.equal(calls.length,4);
  assert.deepEqual(calls[0],{title:'Engineer',location:'Dallas, TX',radius:25,days:7,mode:'Hybrid',offset:0});
  assert.deepEqual(calls[0],calls[1]);
  assert.equal(calls[2].radius,0);
  assert.equal(calls[3].radius,null);
  const {board,rows}=liveCoverage(client.state);
  assert.equal(board.total,0);
  assert.equal(board.status,'Live');
  assert.ok(board.updated);
  assert.equal(rows.length,2);
});

test('late replies and errors cannot overwrite a newer search or reset',async()=>{
  const requests=[];
  let updates=0;
  const client=linkedInSearch((query,signal)=>new Promise((resolve,reject)=>{
    requests.push({signal,resolve,reject});
  }),()=>updates++);
  const old=client.run(submitted,true);
  const current=client.run({...submitted,title:'Designer'},true);
  assert.equal(requests[0].signal.aborted,true);
  requests[1].resolve(end);
  await current;
  requests[0].resolve(first);
  await old;
  assert.equal(client.state.phase,'live');
  assert.equal(client.state.jobs.length,0);
  const third=client.run(submitted,true);
  client.clear();
  assert.equal(requests[2].signal.aborted,true);
  requests[2].reject(new Error('late'));
  await third;
  assert.equal(client.state.phase,'idle');
  assert.equal(updates,1);
});

test('partial live pages count distinct jobs, keep local additions and distinguish missing data',async()=>{
  const client=linkedInSearch(async()=>({...end,jobs:[liveJob,liveJob],partial:true}),()=>{});
  await client.run(submitted,true);
  const {board,rows}=liveCoverage(client.state);
  assert.equal(board.status,'Partial results');
  assert.equal(board.total,1);
  assert.equal(board.matches,1);
  assert.equal(rows.length,3);
  const manual={...liveJob,title:'Local engineer'};
  const additions=new Map([[cardId(manual),manual]]);
  assert.deepEqual(liveCoverage(client.state,additions).rows.filter(j=>j.provider==='linkedin'),[manual]);
  client.clear();
  assert.deepEqual(liveCoverage(client.state,additions).rows.filter(j=>j.provider==='linkedin'),[manual]);
  const incomplete=linkedInSearch(async()=>({...end,partial:true}),()=>{});
  await incomplete.run(submitted,true);
  assert.equal(liveCoverage(incomplete.state).board.total,null);
});

test('stopping during a pause keeps the jobs, cancels the timer and updates coverage',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const fetcher=t.mock.fn(async()=>first);
  const updates=[];
  const client=linkedInSearch(fetcher,()=>updates.push(client.state.phase));
  const request=client.run(submitted,true);
  await flush();
  assert.equal(liveCoverage(client.state).board.total,1);
  client.stop();
  client.stop();
  await request;
  t.mock.timers.tick(60000);
  assert.equal(fetcher.mock.callCount(),1);
  assert.deepEqual(updates,['pending','stopped']);
  assert.equal(client.state.stop,'stopped');
  assert.deepEqual(client.state.jobs,[liveJob]);
  assert.equal(liveCoverage(client.state).board.status,'Stopped');
  client.clear();
  assert.deepEqual(client.state,{phase:'idle',jobs:[],pages:0,remaining:null,stop:null,canResume:false});
});

test('a new search aborts the next page in flight and ignores its late reply',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let later;
  const client=linkedInSearch(async({offset,title},signal)=>{
    if (offset) return new Promise(resolve=>{later={signal,resolve};});
    return title===submitted.title?first:end;
  },()=>{});
  const old=client.run(submitted,true);
  await flush();
  t.mock.timers.tick(3000);
  await flush();
  await client.run({...submitted,title:'Designer'},true);
  assert.equal(later.signal.aborted,true);
  later.resolve(first);
  await old;
  assert.equal(client.state.phase,'live');
  assert.equal(client.state.jobs.length,0);
  assert.equal(client.state.pages,1);
});

test('late errors preserve jobs, counts and timestamps',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for (const code of ['timeout','unavailable']) {
    const client=linkedInSearch(async({offset})=>{
      if (offset) throw Object.assign(new Error('hidden'),{code});
      return {...first,remaining:2};
    },()=>{});
    const request=client.run(submitted,true);
    await flush();
    const prior=client.state;
    t.mock.timers.tick(3000);
    await request;
    assert.deepEqual(client.state,{...prior,phase:code});
    assert.equal(liveCoverage(client.state).board.total,1);
  }
});

test('refresh during Retry-After keeps the same search intact until a manual retry is allowed',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now});
  const limited=Object.assign(new Error('limit'),{code:'rate_limited',retryAt:now+60000});
  const replies=[first,limited,end,limited,end];
  const fetcher=t.mock.fn(async()=>{
    const page=replies.shift();
    if (page===limited) throw page;
    return page;
  });
  const client=linkedInSearch(fetcher,()=>{});
  const request=client.run(submitted,true);
  await flush();
  t.mock.timers.tick(3000);
  await request;
  const result=client.state;
  assert.equal(result.phase,'rate_limited');
  assert.deepEqual(result.jobs,[liveJob]);
  t.mock.timers.tick(56999);
  await client.run({...submitted,skip:[],sort:'company'},true);
  assert.equal(client.state,result);
  assert.equal(fetcher.mock.callCount(),2);
  t.mock.timers.tick(1);
  assert.equal(fetcher.mock.callCount(),2);
  await client.run(submitted,true);
  assert.equal(client.state.phase,'live');
  assert.equal(fetcher.mock.callCount(),3);

  limited.retryAt=Date.now()+60000;
  await client.run(submitted,true);
  assert.equal(client.state.phase,'rate_limited');
  await client.run({...submitted,days:1},true);
  assert.equal(client.state.phase,'live');
  assert.equal(fetcher.mock.callCount(),5);
});

test('skipped rows, source limits and repeated pages cannot imply complete coverage',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for (const [stop,pages] of [
    ['exhausted',[{...first,partial:true},end]],
    ['source_limit',[{...first,nextOffset:null,stop:'source_limit'}]],
    ['stalled',[first,{...first,nextOffset:2},{...first,nextOffset:3}]]
  ]) {
    const client=linkedInSearch(async({offset})=>pages[offset],()=>{});
    const request=client.run(submitted,true);
    for(let i=1;i<pages.length;i++) {
      await flush();
      t.mock.timers.tick(12000);
    }
    await request;
    assert.equal(client.state.phase,'partial');
    assert.equal(client.state.stop,stop);
    assert.equal(client.state.pages,pages.length);
    assert.deepEqual(client.state.jobs,[liveJob]);
  }
});

test('resume cannot restart a cleared search or a rate limit without a retry time',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now});
  for (const known of [true,false]) {
    const fetcher=t.mock.fn(async({offset})=>{
      if (!offset) return first;
      throw {code:'rate_limited',retryAt:known?Date.now()+60000:undefined};
    });
    const client=linkedInSearch(fetcher,()=>{});
    const request=client.run(submitted,true);
    await flush();
    t.mock.timers.tick(3000);
    await request;
    assert.equal(client.state.canResume,known);
    if (known) client.clear();
    t.mock.timers.tick(60000);
    await client.resume();
    assert.equal(fetcher.mock.callCount(),2);
    assert.equal(client.state.phase,known?'idle':'rate_limited');
  }
});

test('manual resume keeps the count of consecutive repeated pages',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now});
  let limited=false;
  const fetcher=t.mock.fn(async({offset})=>{
    if (offset===2 && !limited) {
      limited=true;
      throw {code:'rate_limited',retryAt:Date.now()+60000};
    }
    return {...first,nextOffset:offset+1};
  });
  const client=linkedInSearch(fetcher,()=>{});
  const request=client.run(submitted,true);
  await flush();
  t.mock.timers.tick(3000);
  await flush();
  t.mock.timers.tick(12000);
  await request;
  assert.equal(client.state.canResume,true);
  t.mock.timers.tick(60000);
  await client.resume();
  assert.equal(client.state.stop,'stalled');
  assert.equal(client.state.pages,3);
  assert.equal(fetcher.mock.callCount(),4);
});
