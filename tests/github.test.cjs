const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const C=require('../src/app'),A=require('../src/archive')(C),G=require('../src/github');
function host(isPrivate=true){
 const blob=text=>crypto.createHash('sha1').update('blob '+Buffer.byteLength(text)+'\0'+text).digest('hex');
 const bodies=new Map(),trees=new Map([['t0',{}]]),commits=new Map([['c0',{tree:{sha:'t0'},parents:[]}]]);let head='c0',seq=0,fail=null;
 const ok=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body});
 async function fetch(url,init){
  assert.equal(new URL(url).origin,'https://api.github.com');assert.ok(init.headers.Authorization==='Bearer test');
  const name=new URL(url).pathname.replace('/repos/learner/yomu-data',''),body=init.body&&JSON.parse(init.body);
  if(name==='/user')return ok(200,{id:7,login:'learner'});
  if(name==='')return ok(200,{owner:{id:7},private:isPrivate,default_branch:'main'});
  if(name==='/git/ref/heads/main')return ok(200,{object:{sha:head}});
  if(name.startsWith('/git/commits/'))return ok(200,commits.get(name.split('/').pop()));
  if(name.startsWith('/git/trees/'))return ok(200,{tree:Object.entries(trees.get(name.split('/').pop())).map(([path,sha])=>({path,sha,type:'blob'}))});
  if(name.startsWith('/git/blobs/'))return ok(200,{encoding:'base64',content:Buffer.from(bodies.get(name.split('/').pop())).toString('base64')});
  if(name==='/git/trees'){const t={...trees.get(body.base_tree)};for(const e of body.tree){t[e.path]=blob(e.content);bodies.set(t[e.path],e.content);}const id='t'+(++seq);trees.set(id,t);return ok(201,{sha:id});}
  if(name==='/git/commits'){const id='c'+(++seq);commits.set(id,{tree:{sha:body.tree},parents:body.parents});return ok(201,{sha:id});}
  if(name==='/git/refs/heads/main'){assert.equal(body.force,false);if(fail){const cb=fail;fail=null;await cb();}if(commits.get(body.sha).parents[0]!==head)return ok(422,{});head=body.sha;return ok(200,{});}
  throw Error(name);
 }
 return {fetch,race:fn=>{fail=fn;},count:()=>commits.size};
}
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
