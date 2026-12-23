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
  assert.equal(byId['2'].category,'mistake');assert.equal(byId['2'].categoryLabel,'错题');
  assert.ok(byId['2'].reasons.includes('mistake:近期错题'));
  assert.equal(byId['1'].category,'review');
  assert.ok(byId['1'].reasons.some(r=>r.startsWith('connection:')));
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

test('weak_words always follow the v2 engine; frequency rows refine utility',()=>{
  const s=stateWith([
    item('1','古い','learning','word:10',{seenCount:9}),
    item('2','新しい','learning','word:20',{seenCount:0}),
  ]);
  const config={...C.CONTEXT_DEFAULTS,weakWords:2};
  const legacy=C.buildLearningContext(s,'今日は晴れです',{config});
  assert.equal(legacy.data.weak_words.length,2); // v2 order even without rows (utility defaults to .35)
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
    assert.equal(withGraph.plan.items[0].category,'review');
    assert.ok(withGraph.plan.items[0].reasons.some(r=>r.includes('学习中')));
    const broken=await runCli(dir,{YOMU_TURSO_TOKEN:'test-token',YOMU_TURSO_URL:'http://127.0.0.1:1/v2/pipeline'});
    assert.equal(broken.graph_recommend.status,'error');
    assert.equal(broken.plan,undefined);
    assert.ok(!JSON.stringify(broken).includes('test-token'));
  }finally{server.close();}
});

test('v2 memory model fuses mistake, due review, learning and frequency into one ranking with categories and reasons',()=>{
  const day=86400000,at=offset=>new Date(Date.now()+offset*day).toISOString();
  const s=stateWith([
    item('1','経済','encountered','word:10'),
    item('2','写真','learning','word:20'),
    item('3','新聞','encountered','word:30'),
    item('4','俳句','learning','word:40'),
    item('5','昔話','encountered','word:50'),
  ]);
  s.history.reviews=[
    {itemId:'1',at:at(-2),grade:'again',dueAt:at(-1)},   // recent mistake + due
    {itemId:'2',at:at(-10),grade:'good',dueAt:at(-3)},   // due review, 3 days overdue
    {itemId:'5',at:at(-60),grade:'again',dueAt:at(30)},  // old mistake, not due: no mistake boost
  ];
  const graphRows=[...rowsFor('word:10',9000),...rowsFor('word:20',50),...rowsFor('word:30',5),...rowsFor('word:40',9999),...rowsFor('word:50',9000)];
  const ranked=C.graphRecommend(s,{graphRows,limit:5});
  // mistake > due review > high-frequency new word > long-forgotten word
  // (recall decayed to ~0, relearn value) > rare learning word still recalled
  assert.deepEqual(ranked.map(r=>r.item.lemma),['経済','写真','新聞','昔話','俳句']);
  assert.deepEqual(ranked.map(r=>r.category),['mistake','review','new','new','review']);
  assert.deepEqual(ranked.map(r=>r.categoryLabel),['错题','复习','新词','新词','复习']);
  const byLemma=Object.fromEntries(ranked.map(r=>[r.item.lemma,r]));
  assert.ok(byLemma['経済'].reasons.includes('mistake:近期错题'));
  assert.ok(byLemma['経済'].reasons.some(r=>r.startsWith('review:到期复习')));
  assert.ok(byLemma['写真'].reasons.includes('review:到期复习（逾期3天）'));
  assert.ok(byLemma['写真'].reasons.includes('learning:学习中'));
  assert.ok(byLemma['新聞'].reasons.some(r=>r.startsWith('new:新词')));
  assert.ok(byLemma['新聞'].reasons.some(r=>r.includes('高频覆盖')));
  assert.ok(byLemma['経済'].scoreBreakdown.errorUrgency>0); // recent mistake enters via BKT + error urgency
  assert.ok(byLemma['写真'].scoreBreakdown.dueUrgency>0); // due: recall below the .5 review target
  assert.ok(byLemma['経済'].recall<byLemma['写真'].recall); // incorrect 2d ago decays below correct 10d ago
  assert.equal(byLemma['経済'].memory.memoryMappingVersion,C.MEMORY_MAPPING_VERSION);
  assert.ok(ranked.every(r=>r.reasons.length>=2));
  // plan items carry the same category/reasons/score (web and CLI share this)
  const plan=C.newsPlan(s,C.buildLearningContext(s,''),'',graphRows);
  assert.deepEqual(plan.items.map(x=>x.category),['mistake','review','new','new']);
  assert.ok(plan.items.every(x=>Number.isFinite(x.recall)&&x.memoryMappingVersion===C.MEMORY_MAPPING_VERSION));
  assert.ok(plan.items.every(x=>x.categoryLabel&&x.reasons.length&&Number.isFinite(x.score)));
  assert.equal(plan.items[0].dueAt,s.history.reviews[0].dueAt);
});

test('recent output mistake counts, a later correct use clears it',()=>{
  const s=stateWith([item('1','経済','encountered','word:10'),item('2','新聞','encountered','word:20')]);
  const attempt=(id,verdict,at)=>({id,taskId:'t1',answer:'x',createdAt:at,updatedAt:at,reviewedAt:at,
    targets:[{ref:'T1',recordId:'1',lemma:'経済',sense:'経済义'}],
    review:{verdict,confidence:.9,targets:[{ref:'T1',verdict,confidence:.9}]}});
  s.output.tasks=[{id:'t1',title:'t',instruction:'x',createdAt:new Date().toISOString(),targets:[]}];
  const rows=[...rowsFor('word:10',9000),...rowsFor('word:20',5)];
  s.output.attempts=[attempt('a1','needs_work',new Date(Date.now()-86400000).toISOString())];
  let ranked=C.graphRecommend(s,{graphRows:rows,limit:2});
  assert.equal(ranked[0].item.lemma,'経済');assert.equal(ranked[0].category,'mistake');
  s.output.attempts.push(attempt('a2','correct',new Date().toISOString()));
  ranked=C.graphRecommend(s,{graphRows:rows,limit:2});
  assert.equal(ranked.find(r=>r.item.id==='1').category,'new');
});

test('context budget reserves a quota for newsPlan so related rows cannot squeeze it out',()=>{
  // Regression: related rows used to fill the whole 6000-char budget and
  // newsPlan then trimmed itself to nothing (plan === undefined).
  const filler=(id,lemma)=>({id,lemma,reading:'よみ',meaning:'义'.repeat(140),sense:'义'.repeat(140),status:'encountered',kind:'vocabulary',seenCount:5});
  const learning=[item('t','写真','learning','word:10',{seenCount:1,meaning:'照片',sense:'照片'})];
  for(let i=0;i<80;i++)learning.push(filler('f'+i,'語彙'+i+'番'));
  const s=stateWith(learning);
  const text=learning.map(x=>x.lemma).join('と');
  const rows=[{word_uid:'word:10',kind:'frequency-newspaper',rank:3,population:2501}];
  assert.equal(C.planReserveChars(6000),1500);
  const ctx=C.buildLearningContext(s,text,{graphRows:rows});
  assert.equal(ctx.maxChars,6000);assert.equal(ctx.planReserve,1500);
  assert.ok(ctx.characters<=ctx.contextLimit&&ctx.contextLimit===4500);
  assert.ok(ctx.data.related.length>=15); // related still fills its own quota
  const plan=C.newsPlan(s,ctx,text,rows);
  assert.ok(plan&&plan.items.length>=1);
  assert.equal(plan.items[0].target[0],'写真');
  assert.equal(plan.items[0].category,'review');
  assert.ok(ctx.characters+JSON.stringify(plan).length<=6000);
  // Legacy connection plan gets the same protection without graph rows.
  const legacyState=stateWith([...learning,item('k','撮る','known',null)]);
  legacyState.exchange={connections:{links:[['t','k','linked',1]],signals:[]}};
  const legacyCtx=C.buildLearningContext(legacyState,text);
  const legacyPlan=C.newsPlan(legacyState,legacyCtx,text);
  assert.ok(legacyPlan&&legacyPlan.items.some(x=>x.target[0]==='写真'));
  assert.ok(legacyCtx.characters+JSON.stringify(legacyPlan).length<=6000);
});

test('forgetting curve: recall decays with elapsed time, BKT updates mastery and half-life',()=>{
  const day=86400000,at=offset=>new Date(Date.now()+offset*day).toISOString();
  const mk=(id,lemma,reviews)=>{const s=stateWith([item(id,lemma,'learning','word:10')]);s.history.reviews=reviews;return s;};
  const fresh=mk('1','写真',[{itemId:'1',at:at(-1),grade:'good',dueAt:at(6)}]);
  const stale=mk('1','写真',[{itemId:'1',at:at(-10),grade:'good',dueAt:at(-3)}]);
  const mFresh=C.memoryFor(fresh.learning[0],C.reviewSignals(fresh));
  const mStale=C.memoryFor(stale.learning[0],C.reviewSignals(stale));
  assert.ok(mFresh.recall>mStale.recall); // same word, longer elapsed -> lower predicted recall
  assert.ok(mFresh.mastery>.8); // BKT correct raises mastery from the .45 learning prior
  assert.ok(Math.abs(mFresh.halfLifeDays-4.8)<1e-9); // correct stretches half-life 3d x1.6
  const wrong=mk('1','写真',[{itemId:'1',at:at(-1),grade:'again',dueAt:at(0)}]);
  const mWrong=C.memoryFor(wrong.learning[0],C.reviewSignals(wrong));
  assert.ok(mWrong.mastery<mFresh.mastery&&mWrong.halfLifeDays===1.5); // incorrect: BKT down, half-life halved
  assert.ok(C.bktProbability(.3,true)>.8&&C.bktProbability(.3,false)<.1);
  // stale due word outranks the same word freshly reviewed
  const rows=rowsFor('word:10',50);
  assert.ok(C.graphRecommend(stale,{graphRows:rows})[0].score>C.graphRecommend(fresh,{graphRows:rows})[0].score);
});

test('every recommendation entry uses the v2 engine',()=>{
  const day=86400000,at=o=>new Date(Date.now()+o*day).toISOString();
  const s=stateWith([
    item('1','経済','learning','word:10'),
    item('2','写真','learning','word:20'),
    item('3','新聞','encountered','word:30'),
  ]);
  s.history.reviews=[
    {itemId:'1',at:at(-2),grade:'again',dueAt:at(-1)},
    {itemId:'2',at:at(-10),grade:'good',dueAt:at(-3)},
  ];
  // review queue: v2 order, mistake before due review
  assert.deepEqual(C.flashcardQueue(s,s.learning,{limit:3}).slice(0,2),['1','2']);
  // connections ordering in newsPlan carries v2 recall
  s.exchange={connections:{links:[['2','3','semantic',.9]],signals:[]}};
  const plan=C.newsPlan(s,C.buildLearningContext(s,''),'');
  assert.ok(plan.items.every(x=>Number.isFinite(x.recall)&&x.memoryMappingVersion===C.MEMORY_MAPPING_VERSION));
  // output candidates ranked by v2 score
  const out=C.outputCandidates(s);
  assert.ok(out.rows.length>=1);
  // v2Rank/v2Evaluate are the shared engine
  const ranked=C.v2Rank(s,s.learning);
  assert.equal(ranked[0].item.id,'1');
  assert.ok(C.v2Evaluate(s.learning[0],C.reviewSignals(s)).score>0);
});
