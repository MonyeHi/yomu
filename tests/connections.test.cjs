const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../src/app'),A=require('../src/archive')(C),G=require('../src/github');
const project=G(A).projectLinks,account='github:7';
const rows=['朝食','朝ご飯','食事','食べる'].map((lemma,i)=>({id:String(i+1),lemma,meaning:'meal '+i,status:i?'known':'learning',kind:'vocabulary'}));
const nodes=rows.map((data,i)=>({id:i+1,title:data.lemma,body:data.meaning,children:[],yomu:{id:data.id,account,data}}));
const board={format:'lichtung',version:1,graph:{purpose:'Learning',nodes,edges:[[1,2,'private label','both']]}};
const edge=(a,b,score=.91)=>({a,b,score,kind:'semantic'});
const derived={edges:[edge('1','3'),edge('2','4',.7)]};
test('manual links support teaching, suggestions only aid planning, disabled notes stay out',()=>{
 const s=C.sanitizeState({...C.freshState(),learning:rows});
 s.exchange={connections:project(board,derived,account)};
 assert.equal(C.teachingLinks(s).length,2);
 const ctx=C.buildLearningContext(s,'朝食と朝ご飯と食事');
 assert.equal(ctx.data.connections.pairs.length,1);
 const plan=C.newsPlan(s,C.buildLearningContext(s,''),'');
 assert.equal(plan.items[0].target[0],'朝食');
 assert.equal(plan.items[0].context[0],'朝ご飯');
 assert(!JSON.stringify([plan,ctx,s.exchange]).includes('private label'));
 s.learning[1].contextEnabled=false;
 assert.equal(C.buildLearningContext(s,'朝食と朝ご飯と食事').data.connections,undefined);
 s.learning[0].contextEnabled=false;
 assert.equal(C.newsPlan(s,ctx,''),undefined);
});
test('dismissed and merged identities stay out, other boards cannot override',()=>{
 const w=structuredClone(board);
 w.graph.nodes[0].rejected=[JSON.stringify(['1','3','semantic','key'])];
 w.graph.nodes[0].mergedYomuIds=['4'];
 w.graph.boards=[{...board.graph,purpose:'Design',edges:[[2,3]]}];
 assert.deepEqual(project(w,{edges:[...derived.edges,edge('1','4')]},account).links,[['1','2','linked',1]]);
 assert.equal(project(board,null,'github:99').links.length,0);
});
test('graph-only sync refreshes cache, stale discovery ignored, zero extra commits',async()=>{
 const h=require('./mock-github.cjs')(),s=C.freshState(),map=new Map();
 A.capture(map,new Map(),s,'alpha');
 let version=1,reads=0;
 const fetch=async(url,init)=>{
   if(url.includes('/git/blobs/graph')||url.endsWith('/git/blobs/derived')){
     reads++;
     const data=url.endsWith('derived')?{...derived,version:1,parts:{stale:1}}:version===1?board:{...board,graph:{...board.graph,edges:[]}};
     return {ok:true,json:async()=>({encoding:'base64',content:Buffer.from(JSON.stringify(data)).toString('base64')})};
   }
   const res=await h.fetch(url,init);
   if(url.includes('/git/trees/')){
     const tree=await res.json();
     tree.tree.push({type:'blob',path:'lichtung/graph.json',sha:'graph'+version},{type:'blob',path:'derived/knowledge-v1.json',sha:'derived'});
   }
   return res;
 };
 const client=await G(A,fetch).connect('test'),index=(m,id)=>A.index(A.materialize(m,s),id,m);
 let out=await client.sync(map,{},index);
 const count=h.count();
 assert.equal(out.connections.links.length,1);
 const again=()=>client.sync(out.map,out.hashes,index,undefined,out.connections);
 out=await again();assert.equal(reads,2);
 version++;out=await again();assert.equal(out.connections.links.length,0);
 assert.equal(h.count(),count);
});
