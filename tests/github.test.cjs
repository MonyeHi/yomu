const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../src/app'),A=require('../src/archive')(C),G=require('../src/github');
const host=require('./mock-github.cjs');
test('rejects public archives, checks owner and isolates model-free data from tokens',async()=>{
 await assert.rejects(()=>G(A,host(false).fetch).connect('test'),/私有/);
 const s=C.freshState();const rows=new Map();s.settings.apiKey='not-an-actual-secret';A.capture(rows,new Map(),s,'alpha');
 assert.ok(!JSON.stringify(A.packet(rows)).includes('not-an-actual-secret'));
});
test('concurrent fast-forward rejection reconciles both writers; next sync writes zero additional commits',async()=>{
 const h=host(),first=await G(A,h.fetch).connect('test'),second=await G(A,h.fetch).connect('test');
 const base=C.freshState(),index=(m,id)=>A.index(A.materialize(m,base),id,m);
 const a=new Map(),b=new Map();
 A.capture(a,new Map(),base,'a');const prior=structuredClone(A.project(base));
 const init=await first.sync(a,{},index);for(const [k,v] of init.map)b.set(k,structuredClone(v));
 const as=A.materialize(a,base),bs=A.materialize(b,base);as.settings.study.finished='读完啦';bs.settings.study.schedule='周一';
 A.capture(a,prior,as,'a');A.capture(b,prior,bs,'b');
 h.race(()=>second.sync(b,init.hashes,index));
 const both=await first.sync(a,init.hashes,index);const shared=A.materialize(both.map,base);
 assert.equal(shared.settings.study.finished,'读完啦');assert.equal(shared.settings.study.schedule,'周一');
 const n=h.count();await first.sync(both.map,both.hashes,index);assert.equal(h.count(),n);
});
