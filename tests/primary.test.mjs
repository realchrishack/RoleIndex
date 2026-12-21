import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {primaryJob,exchange,queries} from '../app/primary.js';
import {search,areaFor} from '../app/search.js';

const now=Date.parse('2026-12-21T22:00:00Z');
const raw={company:'Example LLC',title:'Engineer',location:'Dallas, TX',date:'3 hours ago'};
const make=(provider,url,other={})=>primaryJob({...raw,provider,url,...other},now);
const indeed=make('indeed','https://www.indeed.com/viewjob?jk=0123456789ABCDEF&trackingid=demo');
const glass=make('glassdoor','https://www.glassdoor.com/job-listing/engineer.htm?jl=123456789&ref=demo');
const linked=make('linkedin','https://www.linkedin.com/jobs/view/engineer-at-example-1122334455/?trk=test');
const find=(rows,f={})=>search(rows,{title:'',skip:[],days:4,...f},areaFor('Texas',0),now);

test('only individual listings for the intended board are accepted',()=>{
  assert.equal(indeed.url,'https://www.indeed.com/viewjob?jk=0123456789abcdef');
  assert.equal(glass.url,'https://www.glassdoor.com/job-listing/engineer.htm?jl=123456789');
  assert.equal(linked.url,'https://www.linkedin.com/jobs/view/1122334455/');
  for(const [site,url] of [['linkedin','https://www.linkedin.com/jobs/search/?location=Texas'],
      ['indeed','https://www.indeed.com.invalid/viewjob?jk=0123456789ABCDEF'],
      ['glassdoor','javascript:alert(2)'],['linkedin',indeed.url],['indeed',glass.url]])
    assert.equal(make(site,url),null);
  assert.equal(make('linkedin',linked.url,{closed:true}),null);
  assert.equal(make('linkedin',linked.url,{company:''}),null);
});
test('one total keeps source links and separate employer requisitions',()=>{
  const employer={...linked,company:'Example',provider:'greenhouse',req:'A',url:'https://example.org/one'};
  const row=find([glass,indeed,linked,indeed,employer]);
  assert.equal(row.length,1);
  assert.equal(row[0].url,employer.url);
  assert.deepEqual(row[0].also.map(j=>j.provider).sort(),['glassdoor','indeed','linkedin']);
  assert.equal(find([employer,{...employer,url:employer.url+'2',req:'B'},glass]).length,2);
  assert.equal(find([indeed],{skip:['Example Inc.']}).length,0);
  assert.equal(find([glass],{title:'design'}).length,0);
  assert.equal(find([{...glass,place:'Austin, MN'}]).length,0);
});
test('export preserves evidence without turning old relative labels into dates',()=>{
  const dated=exchange(indeed);
  assert.equal(dated.hours_ago,3);
  assert.equal(dated.posted_at,undefined);
  assert.equal(dated.source,'Indeed');
  const saved=primaryJob({...raw,url:indeed.url,provider:'indeed'},now,false);
  assert.equal(saved.date,null);
  assert.equal(find([saved]).length,0);
  assert.equal(find([saved],{days:0}).length,1);
  assert.equal(make('linkedin',linked.url,{date:'2035-10-10'}).date,null);
  assert.equal(make('glassdoor',glass.url,{date:'3d'}).range,24);
  assert.equal(make('glassdoor',glass.url,{date:'30+ days ago'}).date,null);
});
test('query strings keep search text in parameters',()=>{
  const links=queries('C++ & QA','Texas');
  assert.equal(new URL(links.indeed).searchParams.get('q'),'C++ & QA');
  assert.equal(new URL(links.glassdoor).searchParams.get('locId'),'1347');
  assert.equal(new URL(links.linkedin).searchParams.get('location'),'Texas');
});
const read=file=>readFileSync(new URL('../connect/'+file,import.meta.url),'utf8');
test('connector only accepts the RoleIndex page and only re-reads tabs that it opened',async()=>{
  const store={},tabs=[],seen=[];
  let listen;
  const chrome={runtime:{id:'extension',onMessage:{addListener:fn=>{listen=fn;}}},
    tabs:{onRemoved:{addListener(){}},create:async opts=>{tabs.push(opts);return {id:tabs.length};}},
    storage:{session:{get:async key=>({[key]:store[key]}),set:async val=>Object.assign(store,val)}},
    scripting:{executeScript:async({target})=>{
      seen.push(target.tabId);
      const provider=Object.keys(queries('',''))[target.tabId-1];
      return [{result:{provider,rows:provider==='indeed'?[]:[{provider}]}}];
    }}};
  const ctx=vm.createContext({chrome,URL,URLSearchParams,setTimeout:fn=>fn(),importScripts:()=>{}});
  vm.runInContext(read('reader.js'),ctx);
  vm.runInContext(read('worker.js'),ctx);
  const sender={id:'extension',url:'https://realchrishack.github.io/RoleIndex/',frameId:0,tab:{id:12}};
  const q={read:false,title:'Engineer',place:'Dallas, TX'};
  for(const bad of [{url:'https://example.org/'},{frameId:1},{url:sender.url+'unrelated/'}])
    assert.equal(listen(q,{...sender,...bad},()=>assert.fail()),undefined);
  const res=await new Promise(resolve=>listen(q,sender,resolve));
  assert.equal(tabs.length,3);
  assert.ok(tabs.every(t=>!t.active && t.openerTabId===12));
  assert.ok(res[0].error);
  assert.equal(res[1].rows[0].provider,'glassdoor');
  assert.ok(!JSON.stringify(store).includes(q.title));
  await new Promise(resolve=>listen({...q,read:true},sender,resolve));
  assert.equal(tabs.length,3);
  assert.ok(seen.every(id=>[1,2,3].includes(id)));
});
