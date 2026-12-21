import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readLinkedIn,fetchLinkedIn} from '../app/linkedin.js';
import {linkedInSearch} from '../app/primary.js';
import {search,areaFor} from '../app/search.js';

const card={id:'1234567890',title:'C++ Engineer',company:'Test',location:'Austin, TX, USA',date:'2025-01-23'};
const filters={title:'C++ Engineer',location:'TX',days:0,mode:'Hybrid',radius:null,skip:['Private company']};

test('one uncached POST per search with exactly five fields and no local state',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(url,'https://roleindex-linkedin.onrender.com/api/linkedin');
    assert.equal(opts.method,'POST');
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.cache,'no-store');
    assert.equal(opts.referrerPolicy,'no-referrer');
    assert.deepEqual(JSON.parse(opts.body),{title:'C++ Engineer',location:'Texas',days:0,mode:'Hybrid',radius:null});
    return Response.json({jobs:[card],partial:false});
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
  const {jobs,partial}=readLinkedIn({jobs:[card,duplicate,{...card,id:'../other'}],partial:false});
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
  assert.deepEqual(readLinkedIn({jobs:[],partial:false}),{jobs:[],partial:false});
  assert.equal(readLinkedIn({jobs:[card],partial:true}).partial,true);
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
