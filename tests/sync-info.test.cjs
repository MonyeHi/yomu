const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const C=require('../src/app'),A=require('../src/archive')(C),G=require('../src/github');
const cli=path.resolve(__dirname,'../skills/study-with-yomu/scripts/yomu.cjs');
const plugin=path.resolve(__dirname,'../plugins/yomu/skills/study-with-yomu/scripts/yomu.cjs');
test('sync-info reads only the summary; a plugin query preserves the skill writer, then a plugin write changes it',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yomu-origin-'));
 const run=(entry,...args)=>JSON.parse(execFileSync(process.execPath,[entry,'--dir',dir,...args],{encoding:'utf8',env:{...process.env,YOMU_SOURCE:''}}));
 try{
   const empty=run(cli,'sync-info');assert.equal(empty.lastUpdate,null);assert.deepEqual(fs.readdirSync(dir),[]);
   run(cli,'init');assert.equal(run(cli,'sync-info').lastUpdate,null);
   run(cli,'config','finished','刚读了 {words} 词');const first=run(cli,'sync-info');assert.equal(first.lastUpdate.source,'skill');
   assert.equal(first.remoteChecked,false);assert.equal(first.localPending,true);assert.equal(first.lastSyncedAt,null);
   assert.deepEqual(run(plugin,'sync-info'),first);run(plugin,'config','finished','已经读了 {passages} 篇');
   assert.equal(run(cli,'sync-info').lastUpdate.source,'plugin');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('remote status reads the private summary without creating a commit',async()=>{
 const remote=require('./mock-github.cjs')(),client=await G(A,remote.fetch).connect('test');
 assert.deepEqual(await client.peek(),{hash:null,lastUpdate:null});
 const s=C.freshState(),rows=new Map();A.capture(rows,new Map(),s,A.writerId('local-web','device'));
 const stored=await client.sync(rows,{},(map,account)=>A.index(A.materialize(map,s),account,map));const commits=remote.count();
 const info=await client.peek();assert.equal(info.hash,stored.hashes['archive/v1/index.json']);assert.equal(info.lastUpdate.source,'local-web');
 assert.equal(remote.count(),commits);
});
test('bootstrap clocks cannot overwrite imported preferences and passive viewing preserves their author',()=>{
 const s=C.freshState(),rows=new Map();
 const base=A.capture(rows,new Map(),s,A.writerId('bootstrap','new'));assert.equal(A.latestUpdate(rows),null);
 s.settings.study.finished='读完了';A.capture(rows,base,s,A.writerId('github-pages','writer'));const packet=A.packet(rows);
 const dest=new Map(),local=C.freshState();A.capture(dest,new Map(),local,A.writerId('bootstrap','another'));A.applyPacket(dest,packet);
 const restored=A.materialize(dest,local);assert.equal(restored.settings.study.finished,'读完了');assert.equal(A.latestUpdate(dest).source,'github-pages');
 assert.equal(A.latestUpdate(dest).at,packet.lastUpdate.at);
});
