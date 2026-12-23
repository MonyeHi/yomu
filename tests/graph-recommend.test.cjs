const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFile}=require('node:child_process');
const C=require('../src/app');

const rowsFor=(uid,rank,population=10000)=>[
  {word_uid:uid,kind:'frequency-newspaper',rank,population:2501},
  {word_uid:uid,kind:'frequency-web',rank,population},
  {word_uid:uid,kind:'frequency-subtitles',rank,population:8598},
];
function stateWith(learning){
  const s=C.sanitizeState({...C.freshState(),learning});
  s.profile={level:'N5',language:'zh',goal:''};
  return s;
}
const item=(id,lemma,status,wordUid,extra={})=>({id,lemma,reading:'よみ',meaning:lemma+'义',sense:lemma+'义',status,kind:'vocabulary',seenCount:1,
  ...(wordUid?{graphMapping:{uid:wordUid+':sense:1',wordUid,source:'turso:yomu-graph',origin:'graph'}}:{}),...extra});

test('frequency utility follows register weights and missing-register default',()=>{
  const full=C.graphFrequencyUtility(rowsFor('word:1',1));
  assert.ok(full.utility>.8&&full.coverage>.7); // missing wikipedia register defaults to 0.35
  const none=C.graphFrequencyUtility([]);
  assert.ok(Math.abs(none.utility-.35)<1e-9);assert.equal(none.coverage,0);
  const rare=C.graphFrequencyUtility(rowsFor('word:1',10000));
  assert.ok(rare.utility<full.utility);
  assert.equal(C.graphFrequencyUtility([{word_uid:'word:1',kind:'frequency-unknown',rank:1,population:10}]).coverage,0);
});

test('graph recommend ranks by state, frequency and connections; known and unmapped stay out',()=>{
  const s=stateWith([
    item('1','写真','learning','word:10'),
    item('2','経済','encountered','word:20'),
    item('3','既知','known','word:30'),
    item('4','無印','learning',null),
    item('5','友達','known','word:50'),
  ]);
  s.exchange={connections:{links:[['1','5','linked',1]],signals:[]}};
  s.history.reviews=[{itemId:'2',at:new Date().toISOString(),grade:'again',dueAt:new Date().toISOString()}];
  const graphRows=[...rowsFor('word:10',50),...rowsFor('word:20',9000),...rowsFor('word:30',1),...rowsFor('word:50',1)];
  const ranked=C.graphRecommend(s,{graphRows,limit:4});
  assert.deepEqual(ranked.map(r=>r.item.id).sort(),['1','2']);
  const byId=Object.fromEntries(ranked.map(r=>[r.item.id,r]));
  assert.ok(byId['2'].reasons.includes('recent-miss'));
  assert.ok(byId['1'].reasons.includes('connection'));
  assert.equal(byId['1'].uid,'word:10:sense:1');
  s.history.reviews=[];
  const withoutMiss=C.graphRecommend(s,{graphRows,limit:4}).find(r=>r.item.id==='2');
  assert.ok(byId['2'].score>withoutMiss.score);
  const dup=stateWith([item('1','わかる','learning','word:10'),item('2','わかる','learning','word:10')]);
  assert.equal(C.graphRecommend(dup,{graphRows:rowsFor('word:10',10)}).length,1);
  assert.deepEqual(C.graphRecommend(s,{graphRows:null}),[]);
  assert.deepEqual(C.graphRecommend(s,{graphRows:[]}),[]);
});

test('newsPlan puts graph targets first and states non-mandatory priority; legacy unchanged without rows',()=>{
  const s=stateWith([
    item('1','朝食','learning','word:10'),
    item('2','朝ご飯','known','word:20'),
    item('3','食事','learning',null),
    item('4','食べる','known',null),
  ]);
  s.exchange={connections:{links:[['1','2','linked',1],['3','4','semantic',.9]],signals:[]}};
  const ctx=C.buildLearningContext(s,'');
  const legacy=C.newsPlan(s,ctx,'');
  assert.equal(legacy.items[0].target[0],'朝食');
  assert.ok(!('source' in legacy)&&!('source' in legacy.items[0]));
  assert.deepEqual(C.newsPlan(s,ctx,'',null),legacy);
  assert.deepEqual(C.newsPlan(s,ctx,'',[]),legacy);
  const plan=C.newsPlan(s,ctx,'',rowsFor('word:10',20));
  assert.equal(plan.source,'graph+connections');
  assert.equal(plan.items[0].source,'graph');
  assert.equal(plan.items[0].target[0],'朝食');
  assert.equal(plan.items[0].uid,'word:10:sense:1');
  assert.ok(plan.guidance.includes('最高优先级但非强制')&&plan.guidance.includes('自然性可覆盖'));
  assert.ok(plan.items.some(x=>x.source==='connections'&&x.target[0]==='食事'));
});

test('newsPlan works from graph alone and text mode only recommends matched targets',()=>{
  const s=stateWith([item('1','写真','learning','word:10'),item('2','経済','learning','word:20')]);
  const graphRows=[...rowsFor('word:10',10),...rowsFor('word:20',10)];
  const plan=C.newsPlan(s,C.buildLearningContext(s,''),'',graphRows);
  assert.equal(plan.source,'graph');assert.equal(plan.items.length,2);
  const textPlan=C.newsPlan(s,C.buildLearningContext(s,'写真を撮る'),'写真を撮る',graphRows);
  assert.deepEqual(textPlan.items.map(x=>x.target[0]),['写真']);
  assert.equal(C.newsPlan(s,C.buildLearningContext(s,''),''),undefined);
});

test('weak_words follow graph recommend order only when rows are supplied',()=>{
  const s=stateWith([
    item('1','古い','learning','word:10',{seenCount:9}),
    item('2','新しい','learning','word:20',{seenCount:0}),
  ]);
  const config={...C.CONTEXT_DEFAULTS,weakWords:2};
  const legacy=C.buildLearningContext(s,'今日は晴れです',{config});
  assert.equal(legacy.data.weak_words[0][2],'新しい');
  const graph=C.buildLearningContext(s,'今日は晴れです',{config,graphRows:[...rowsFor('word:10',5),...rowsFor('word:20',9999)]});
  assert.equal(graph.data.weak_words[0][2],'古い');
});

function runCli(dir,env){
  return new Promise((resolve,reject)=>{
    execFile(process.execPath,[path.join(__dirname,'..','skills','study-with-yomu','scripts','yomu.cjs'),'--dir',dir,'prepare-news'],
      {env:{...process.env,...env}},(error,stdout,stderr)=>error?reject(new Error(stderr||error.message)):resolve(JSON.parse(stdout)));
  });
}

test('prepare-news falls back without token and uses graph rows with one',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yomu-graph-'));
  const s=stateWith([item('1','写真','learning','word:10')]);
  fs.writeFileSync(path.join(dir,'backup.json'),JSON.stringify(C.backupObject(s)));
  await new Promise((resolve,reject)=>execFile(process.execPath,
    [path.join(__dirname,'..','skills','study-with-yomu','scripts','yomu.cjs'),'--dir',dir,'import',path.join(dir,'backup.json')],
    (error,stdout,stderr)=>error?reject(new Error(stderr||error.message)):resolve(stdout)));
  const noToken=await runCli(dir,{YOMU_TURSO_TOKEN:''});
  assert.equal(noToken.graph_recommend.status,'no-token');
  assert.equal(noToken.plan,undefined);
  const server=http.createServer((req,res)=>{
    let body='';req.on('data',c=>body+=c);req.on('end',()=>{
      assert.equal(req.headers.authorization,'Bearer test-token');
      const cols=['word_uid','kind','rank','data'].map(name=>({name}));
      const row=['word:10','frequency-newspaper','3',JSON.stringify({rank:3,rank_population:2501})]
        .map(value=>({type:'text',value}));
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({results:[{type:'ok',response:{result:{cols,rows:[row]}}}]}));
    });
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{
    const url='http://127.0.0.1:'+server.address().port+'/v2/pipeline';
    const withGraph=await runCli(dir,{YOMU_TURSO_TOKEN:'test-token',YOMU_TURSO_URL:url});
    assert.equal(withGraph.graph_recommend.status,'ok');
    assert.equal(withGraph.plan.items[0].source,'graph');
    assert.equal(withGraph.plan.items[0].target[0],'写真');
    const broken=await runCli(dir,{YOMU_TURSO_TOKEN:'test-token',YOMU_TURSO_URL:'http://127.0.0.1:1/v2/pipeline'});
    assert.equal(broken.graph_recommend.status,'error');
    assert.equal(broken.plan,undefined);
    assert.ok(!JSON.stringify(broken).includes('test-token'));
  }finally{server.close();}
});
