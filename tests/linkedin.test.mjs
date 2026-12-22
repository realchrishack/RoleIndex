import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readLinkedIn,fetchLinkedIn} from '../app/linkedin.js';
import {linkedInSearch} from '../app/primary.js';
import {search,areaFor} from '../app/search.js';

const card={id:'1234567890',title:'C++ Engineer',company:'Test',location:'Austin, TX, USA',date:'2025-01-23'};
const filters={title:'C++ Engineer',location:'TX',days:0,mode:'Hybrid',radius:null,skip:['Private company']};
const end={jobs:[],partial:false,nextOffset:null,stop:'exhausted',remaining:0};
const page={jobs:[card],partial:false,nextOffset:10,stop:null,remaining:null};
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('one uncached POST per page with five filters, offset and no local state',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(url,'https://roleindex-linkedin.onrender.com/api/linkedin');
    assert.equal(opts.method,'POST');
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.cache,'no-store');
    assert.equal(opts.referrerPolicy,'no-referrer');
    assert.deepEqual(JSON.parse(opts.body),{title:'C++ Engineer',location:'Texas',days:0,mode:'Hybrid',radius:null,offset:0});
    return Response.json(page);
  });
  for (let i=0;i<2;i++) {
    const {jobs,partial}=await fetchLinkedIn(filters,new AbortController().signal);
    assert.equal(partial,false);
    assert.equal(search(jobs,filters,areaFor('TX',0)).length,1);
  }
  assert.equal(mock.mock.callCount(),2);
});

test('only a validated LinkedIn ID can create a link, duplicates count once',()=>{
  const duplicate={...card,url:'https://example.com',provider:'other'};
  const {jobs,partial}=readLinkedIn({...page,jobs:[card,duplicate,{...card,id:'../other'}]});
  assert.equal(partial,true);
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].url,'https://www.linkedin.com/jobs/view/1234567890/');
  assert.equal(jobs[0].provider,'linkedin');
  assert.equal(jobs[0].posted_day,card.date);
});

test('a malformed response cannot become a valid empty result',()=>{
  for(const payload of [null,{}, {jobs:[],partial:true},{jobs:[{}],partial:false},
    {jobs:Array(21).fill(card),partial:false},{jobs:[]},{jobs:[{...card,company:''}],partial:false}])
    assert.throws(()=>readLinkedIn(payload));
  assert.deepEqual(readLinkedIn(end),end);
  assert.equal(readLinkedIn({...page,partial:true}).partial,true);
});

test('an older service cannot imply a complete search or silently reset pagination',()=>{
  const old={jobs:[card],partial:false};
  const result=readLinkedIn(old);
  assert.equal(result.jobs.length,1);
  assert.equal(result.partial,true);
  assert.equal(result.stop,'legacy');
  assert.equal(result.remaining,null);
  assert.equal(result.nextOffset,null);
  assert.throws(()=>readLinkedIn(old,'',10));
});

test('validate page boundaries and never turn missing counts into zero',()=>{
  for (const nextOffset of [null,0,9,10,10.1,31,'20',1000])
    assert.throws(()=>readLinkedIn({...page,nextOffset},'',10));
  for (const remaining of [-1,0.5,'12',Number.MAX_SAFE_INTEGER+1])
    assert.throws(()=>readLinkedIn({...page,remaining}));
  for (const data of [{...page,stop:'exhausted'},{...page,jobs:[]},{...end,stop:'other'},
    {...page,jobs:[card,card],nextOffset:1},{...page,nextOffset:null},{...end,partial:true}])
    assert.throws(()=>readLinkedIn(data));
  assert.equal(readLinkedIn({...page,remaining:undefined}).remaining,null);
  assert.equal(readLinkedIn({...page,remaining:12}).remaining,12);
  assert.throws(()=>readLinkedIn({...page,nextOffset:1000},'',990));
  assert.throws(()=>readLinkedIn({...end,stop:'source_limit',jobs:[card,card]},'',999));
});

test('pages beyond 20 arrive progressively with unique IDs, raw offsets and adaptive pauses',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const cards=Array.from({length:25},(_,i)=>({...card,id:String(100000+i)}));
  const pages=[
    {...page,jobs:cards.slice(0,10),remaining:31},
    {...page,jobs:cards.slice(8,18),nextOffset:20,remaining:21},
    {...page,jobs:cards.slice(14,24),nextOffset:30},
    {...page,jobs:cards.slice(0,10),nextOffset:40},
    {...end,jobs:cards.slice(24)}
  ];
  const offsets=[], states=[];
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    offsets.push(JSON.parse(opts.body).offset);
    return Response.json(pages.shift());
  });
  const client=linkedInSearch(fetchLinkedIn,()=>states.push(client.state));
  const request=client.run(filters,false);
  await flush();
  for (const delay of [3000,3000,3000,12000]) {
    const count=offsets.length;
    t.mock.timers.tick(delay-1);
    await flush();
    assert.equal(offsets.length,count);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(offsets.length,count+1);
  }
  await request;
  assert.deepEqual(offsets,[0,10,20,30,40]);
  assert.deepEqual(states.map(s=>s.phase),['pending','pending','pending','pending','live']);
  assert.deepEqual(states.map(s=>s.jobs.length),[10,18,24,24,25]);
  assert.deepEqual(states.map(s=>s.remaining),[31,21,null,null,0]);
  assert.deepEqual(states.map(s=>s.pages),[1,2,3,4,5]);
  assert.equal(client.state.stop,'exhausted');
  assert.ok(states.every(s=>s.updated));
});

test('a late rate limit keeps the previous page and never schedules a retry',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const replies=[Response.json({...page,partial:true}),new Response('',{status:429,headers:{'Retry-After':'60'}})];
  const mock=t.mock.method(globalThis,'fetch',async()=>replies.shift());
  const client=linkedInSearch(fetchLinkedIn,()=>{});
  const request=client.run(filters,false);
  await flush();
  const initial=client.state;
  t.mock.timers.tick(5999);
  await flush();
  assert.equal(mock.mock.callCount(),1);
  t.mock.timers.tick(1);
  await request;
  assert.ok(client.state.retryAt>Date.now());
  assert.deepEqual(client.state,{...initial,phase:'rate_limited',retryAt:client.state.retryAt,canResume:true});
  t.mock.timers.tick(120000);
  await flush();
  assert.equal(mock.mock.callCount(),2);
});

test('manual resume retries exactly the failed position and preserves earlier pages and skips',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.parse('2026-12-20T10:00:00Z')});
  const nextCard={...card,id:'1234567891'};
  const replies=[
    Response.json({...page,partial:true,remaining:2}),
    new Response('',{status:429,headers:{'Retry-After':'60'}}),
    Response.json({...end,jobs:[card,nextCard]})
  ];
  const queries=[], updates=[];
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    queries.push(JSON.parse(opts.body));
    return replies.shift();
  });
  const client=linkedInSearch(fetchLinkedIn,()=>updates.push(client.state));
  const request=client.run({...filters,radius:25},true);
  await flush();
  t.mock.timers.tick(6000);
  await request;
  const limited=client.state;
  assert.equal(limited.canResume,true);
  t.mock.timers.tick(59999);
  await client.resume();
  assert.equal(client.state,limited);
  t.mock.timers.tick(1);
  assert.equal(queries.length,2);
  const resumed=client.resume();
  assert.equal(client.state.phase,'pending');
  assert.equal(client.state.canResume,false);
  assert.equal(client.state.retryAt,undefined);
  assert.equal(client.state.jobs,limited.jobs);
  assert.equal(client.state.pages,1);
  assert.equal(client.state.remaining,2);
  await Promise.all([resumed,client.resume()]);
  await client.resume();
  assert.deepEqual(queries.map(query=>query.offset),[0,10,10]);
  assert.deepEqual(queries[2],queries[1]);
  assert.deepEqual(updates.map(s=>s.phase),['pending','rate_limited','pending','partial']);
  assert.equal(client.state.stop,'exhausted');
  assert.equal(client.state.pages,2);
  assert.equal(client.state.jobs.length,2);
  assert.equal(client.state.remaining,0);
});

test('the last guest page preserves jobs without implying full coverage',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({
    ...page,partial:true,nextOffset:null,stop:'source_limit'
  }));
  const result=await fetchLinkedIn({...filters,offset:990},new AbortController().signal);
  assert.equal(result.stop,'source_limit');
  assert.equal(result.jobs.length,1);
  assert.equal(result.remaining,null);
  await assert.rejects(fetchLinkedIn({...filters,offset:1000},new AbortController().signal),{code:'unavailable'});
});

test('a blank follow-up page stops with unknown coverage and keeps earlier results',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const blank={...end,stop:'empty',remaining:null};
  assert.throws(()=>readLinkedIn(blank));
  assert.throws(()=>readLinkedIn({...blank,jobs:[card]},'',10));
  assert.throws(()=>readLinkedIn({...blank,remaining:0},'',10));
  const replies=[page,blank];
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json(replies.shift()));
  const client=linkedInSearch(fetchLinkedIn,()=>{});
  const request=client.run(filters,false);
  await flush();
  t.mock.timers.tick(6000);
  await request;
  assert.equal(client.state.phase,'partial');
  assert.equal(client.state.stop,'empty');
  assert.equal(client.state.remaining,null);
  assert.equal(client.state.jobs.length,1);
  assert.equal(mock.mock.callCount(),2);
});

test('rate limits, timeouts and unavailable service stay distinct',async t=>{
  const mock=t.mock.method(globalThis,'fetch');
  for(const [status,code] of [[429,'rate_limited'],[504,'timeout'],[503,'unavailable'],[200,'unavailable']]){
    mock.mock.mockImplementation(async()=>new Response('Error',{status}));
    await assert.rejects(fetchLinkedIn(filters,new AbortController().signal),{code});
  }
});

test('rate limits include a local retry time without automatically resending a query',async t=>{
  t.mock.method(Date,'now',()=>1000);
  const mock=t.mock.method(globalThis,'fetch',async()=>new Response('',{status:429,headers:{'Retry-After':'80'}}));
  const client=linkedInSearch(fetchLinkedIn,()=>{});
  await client.run(filters,false);
  assert.equal(client.state.phase,'rate_limited');
  assert.equal(client.state.retryAt,81000);
  assert.equal(client.state.canResume,false);
  await client.resume();
  assert.equal(mock.mock.callCount(),1);
  client.clear();
  assert.equal(client.state.retryAt,undefined);
});

test('superseding a query aborts its upstream request',async t=>{
  const control=new AbortController();
  t.mock.method(globalThis,'fetch',(_,opts)=>new Promise((resolve,reject)=>
    opts.signal.addEventListener('abort',()=>reject(opts.signal.reason))));
  const first=fetchLinkedIn(filters,control.signal);
  control.abort();
  await assert.rejects(first,{name:'AbortError'});
  await assert.rejects(fetchLinkedIn(filters,control.signal),{name:'AbortError'});
});

test('the web page permits only the fixed LinkedIn service endpoint on Render',()=>{
  const page=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const sources=page.match(/connect-src ([^;]+)/)[1].split(' ');
  assert.deepEqual(sources.filter(s=>s.includes('onrender.com')),['https://roleindex-linkedin.onrender.com/api/linkedin']);
  assert.ok(!sources.some(s=>s.includes('*')));
});
