import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseIndex,fetchIndex,combineCards,primaryJob,cardId,coverageRows,onSource} from '../app/primary.js';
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
