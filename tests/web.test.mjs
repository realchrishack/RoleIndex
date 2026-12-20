import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {boards, search, scan, suggestions, areaFor, cityIndex, normalize,
  publicURL, plain, description, DAY} from '../app/search.js';

const now = Date.parse('2026-12-20T12:00:00Z');
const gh = boards.find(b => b.provider === 'greenhouse');
const ash = boards.find(b => b.provider === 'ashby');
const raw = {id:72, title:'Quality Engineer', location:{name:'Austin, TX'},
  first_published:'2026-12-19T12:00:00Z', absolute_url:'https://example.org/jobs/72?utm_source=search'};
const job = normalize(raw, gh, now);
const places = cityIndex(readFileSync(new URL('../app/places.csv', import.meta.url),'utf8'));
const all = areaFor('',0,places);
const defaults = {skip:[],mode:'',title:'',days:4,sort:'date'};
const find = (rows, f={}) => search(rows, {...defaults,...f}, all, now);

test('each board maps to one employer and a supported feed', () => {
  assert.equal(boards.length,49);
  assert.equal(new Set(boards.map(b=>b.company)).size,49);
  assert.ok(boards.every(b=>b.slug && ['greenhouse','ashby'].includes(b.provider)));
});
test('Greenhouse uses the first posting date, not the update time', () => {
  assert.equal(job.date, now-DAY);
  assert.equal(job.url,'https://example.org/jobs/72');
  const updated = normalize({...raw,first_published:null,updated_at:raw.first_published},gh,now);
  assert.equal(updated.date,null);
  assert.equal(find([updated]).length,0);
  assert.equal(find([updated],{days:0}).length,1);
  assert.equal(normalize({...raw,first_published:'2027-01-01T01:00:00Z'},gh,now).date,null);
});
test('Ashby includes secondary locations, workplace type and compensation', () => {
  const role=normalize({title:raw.title, location:'Boston, MA', jobUrl:raw.absolute_url,
    publishedAt:raw.first_published, workplaceType:'Hybrid',secondaryLocations:[{location:'Austin, TX'}],
    compensation:{compensationTierSummary:'$90k'}},ash,now);
  assert.equal(role.mode,'Hybrid');
  assert.equal(role.pay,'$90k');
  assert.equal(role.place,'Boston, MA / Austin, TX');
  assert.ok(areaFor('TX',0,places).match(role));
});
test('closed, hidden, expired and incomplete listings are excluded', () => {
  for(const change of [{active:false},{isListed:false},{status:'closed'},{internal_job_id:null},
    {application_deadline:'2026-02-02'},{title:' '},{absolute_url:null}])
    assert.equal(normalize({...raw,...change},gh,now),null);
});
test('public links reject non-HTTPS, credentials and private query data', () => {
  for(const link of ['http://example.org/job','javascript:void(0)','https://x@example.org/path',
    'https://example.org/path?access_token=demo','https://example.org/path#session_id=demo'])
    assert.equal(publicURL(link),'');
  assert.equal(publicURL('https://example.org/path?gh_src=1&gh_jid=2'),'https://example.org/path?gh_jid=2');
  assert.equal(plain('&lt;p&gt;Pay &amp; hours&lt;/p&gt;<script>noop()</script>'),'Pay & hours');
});
test('the search groups identical URLs, titles at a place, and requisitions', () => {
  const second={...job,url:job.url+'b'};
  assert.equal(find([job,job,second]).length,1);
  assert.equal(find([{...job,req:'AB1'},{...second,req:'ab1',place:'Dallas, TX'}]).length,1);
  assert.equal(find([{...job,req:'a'},{...second,req:'b'}]).length,2);
});
test('title choices, date cutoff, work setup and exclusions combine', () => {
  assert.equal(find([job],{title:'marketing, engineer',days:1}).length,1);
  assert.equal(find([job],{title:'design'}).length,0);
  assert.equal(find([job],{mode:'Remote'}).length,0);
  assert.equal(find([job],{skip:[job.company]}).length,0);
  assert.equal(find([{...job,date:now-4*DAY-1}]).length,0);
});
test('state searches require state evidence, including cities with shared names', () => {
  const tx = areaFor('texas',25,places);
  assert.equal(tx.state,'TX');
  assert.ok(tx.match(job));
  assert.ok(!tx.match({place:'Cleveland'}));
  assert.ok(!areaFor('WA',0,places).match({place:'Washington, D.C.'}));
  assert.ok(areaFor('DC',0,places).match({place:'Washington, D.C.'}));
  assert.ok(!areaFor('VA',0,places).match({place:'West Virginia'}));
  assert.ok(!areaFor('KS',0,places).match({place:'Kansas City, MO'}));
  assert.ok(!areaFor('CA',0,places).match({place:'Toronto, CA'}));
});
test('US remote matches require the remote filter and respect state restrictions', () => {
  const remote = {mode:'Remote',place:'Remote - United States'};
  assert.ok(!areaFor('TX',25,places).match(remote));
  const txRemote=areaFor('TX',25,places,true);
  assert.ok(txRemote.match(remote));
  assert.ok(!txRemote.match({mode:'Remote',place:'US - CA only'}));
  assert.ok(!txRemote.match({mode:'Hybrid',place:'US'}));
});
test('city suggestions, full names, distance and city-only scopes', () => {
  assert.ok(suggestions('dallas',places).includes('Dallas, TX'));
  assert.ok(suggestions('TX',places).includes('Texas'));
  const area=areaFor('Dallas, Texas',25,places);
  assert.ok(area.match({place:'Plano, TX'}));
  assert.ok(!area.match({place:'Dallas, GA'}));
  assert.ok(!area.match(job));
  assert.ok(!areaFor('Dallas, TX',0,places).match({place:'Plano, TX'}));
  assert.ok(areaFor('London',25,null).match({place:'London, UK'}));
});
test('one failed board does not suppress successful boards or share credentials', async t => {
  const results=[];
  const stub=t.mock.method(globalThis,'fetch',async (url, opts)=>{
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.referrerPolicy,'no-referrer');
    return url.includes('greenhouse') ? Response.json({jobs:[raw]}) : new Response('',{status:503});
  });
  await scan([gh,ash],new AbortController().signal,r=>results.push(r));
  assert.equal(results.length,2);
  assert.equal(results.find(r=>r.error).error,'HTTP 503');
  assert.equal(results.find(r=>!r.error).rows.length,1);
  const aborted = new AbortController();
  aborted.abort();
  await scan([gh],aborted.signal,r=>results.push(r));
  assert.equal(stub.mock.callCount(),2);
});
test('details only load for configured boards and matching IDs', async t => {
  const stub=t.mock.method(globalThis,'fetch',async()=>Response.json({id:55,content:'Another job'}));
  assert.equal(await description({...job,slug:'unrelated'}),'');
  assert.equal(await description(job),'');
  assert.equal(stub.mock.callCount(),1);
});
