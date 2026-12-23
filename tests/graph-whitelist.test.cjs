const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../src/app');

const GRAMMAR_ROWS=[
  {uid:'grammar:te-imasu-progressive',label:'Verb-て + います',data:{level:'N5',meaning_en:'progressive'}},
  {uid:'grammar:tai-desire',label:'Verb stem + たい',data:{level:'N5',meaning_en:'want to'}},
  {uid:'grammar:nakereba-naranai',label:'Verb-ない + ければならない',data:{level:'N4',meaning_en:'must'}},
  {uid:'grammar:te-shimau',label:'Verb-て + しまう',data:{level:'N4',meaning_en:'end up'}},
  {uid:'grammar:particle-ga-subject',label:'X + が',data:{level:'N5',meaning_en:'subject'}},
  {uid:'grammar:ni-kataku-nai',label:'Noun / V dict + に難くない',data:{level:'N1',meaning_en:'easy to imagine'}}
];
function data(grammar,tokens){
  return {summary:'',sentences:[{id:'s1',translation:'译文',
    tokens:tokens||[{surface:'写真',lemma:'写真',reading:'しゃしん',pos:'名词',sense:'照片',meaning:'照片'},
      {surface:'を',lemma:'を',reading:'を',pos:'助词',sense:'宾格',meaning:'把'},
      {surface:'撮っています',lemma:'撮る',reading:'とる',pos:'动词',sense:'拍摄',meaning:'正在拍'}],
    grammar}]};
}

test('invented grammar without graph uid waits in audit, displays, never archives',()=>{
  const s=C.freshState(),p=C.makeMaterial('t','写真を撮っています。');s.materials.push(p);
  const candidates=C.matchGrammarCandidates(GRAMMAR_ROWS,'写真を撮っています。');
  C.applyAnalysis(s,p,data([
    {kind:'grammar',surface:'撮っています',form:'〜ことをアピールしたい',meaning:'想宣传',explanation:'新造的说法。'}
  ]),['s1'],{requireComplete:true,requireGrammar:true,grammarCandidates:candidates});
  const shown=p.analysis.sentences[0].grammar[0];
  assert.equal(shown.lemma,'〜ことをアピールしたい');
  assert.equal(shown.auditPending,true);
  assert.equal(s.learning.some(x=>x.lemma==='〜ことをアピールしたい'),false);
  const pending=s.history.formAudit.filter(x=>x.status==='pending');
  assert.equal(pending.length,1);
  assert.match(pending[0].issues[0],/未带 graph_uid/);
  // Reading the sentence must not archive it either.
  C.creditSentence(s,p,'s1');
  assert.equal(s.learning.some(x=>x.lemma==='〜ことをアピールしたい'),false);
  assert.equal(C.materialItems(s,p).some(x=>x.lemma==='〜ことをアピールしたい'),false);
  // User confirms item by item: archives and clears the annotation flag.
  const item=C.confirmFormAudit(s,pending[0].id);
  assert.equal(item.lemma,'〜ことをアピールしたい');
  assert.equal(p.analysis.sentences[0].grammar[0].auditPending,false);
  assert.equal(p.analysis.sentences[0].grammar[0].learningId,item.id);
});

test('grammar with matching graph uid archives; mismatched uid goes to audit',()=>{
  const candidates=C.matchGrammarCandidates(GRAMMAR_ROWS,'写真を撮っています。買いたい。');
  const s=C.freshState(),p=C.makeMaterial('t','写真を撮っています。');s.materials.push(p);
  C.applyAnalysis(s,p,data([
    {kind:'grammar',surface:'撮っています',form:'〜ている',connection:'VERB:て形',graph_uid:'grammar:te-imasu-progressive',meaning:'正在',explanation:'进行中。'}
  ]),['s1'],{requireComplete:true,requireGrammar:true,grammarCandidates:candidates});
  const item=s.learning.find(x=>x.kind==='grammar'&&x.lemma==='〜ている');
  assert.ok(item);assert.equal(item.graphUid,'grammar:te-imasu-progressive');
  assert.equal(s.history.formAudit.length,0);
  assert.equal(p.analysis.sentences[0].grammar[0].auditPending,false);
  // Same uid borrowed for an invented form is rejected to audit.
  const s2=C.freshState(),p2=C.makeMaterial('t','写真を撮っています。');s2.materials.push(p2);
  C.applyAnalysis(s2,p2,data([
    {kind:'grammar',surface:'撮っています',form:'〜ことをアピールしたい',graph_uid:'grammar:tai-desire',meaning:'想宣传',explanation:'借用たい的 uid。'}
  ]),['s1'],{requireComplete:true,requireGrammar:true,grammarCandidates:candidates});
  assert.equal(s2.learning.some(x=>x.lemma==='〜ことをアピールしたい'),false);
  assert.match(s2.history.formAudit[0].issues[0],/形式不一致/);
  // Invented uid not among candidates also waits.
  const s3=C.freshState(),p3=C.makeMaterial('t','写真を撮っています。');s3.materials.push(p3);
  C.applyAnalysis(s3,p3,data([
    {kind:'grammar',surface:'撮っています',form:'〜ている',graph_uid:'grammar:invented',meaning:'正在',explanation:'编的 uid。'}
  ]),['s1'],{requireComplete:true,requireGrammar:true,grammarCandidates:candidates});
  assert.equal(s3.learning.some(x=>x.lemma==='〜ている'),false);
  assert.match(s3.history.formAudit[0].issues[0],/不在图谱 grammar 候选/);
});

test('confirmed archive grammar reuses via learning_ref or exact record',()=>{
  const s=C.freshState(),p=C.makeMaterial('t','写真を撮っています。');s.materials.push(p);
  const existing=C.upsertLearning(s,{kind:'grammar',lemma:'〜ている',connection:'VERB:て形',meaning:'正在'});
  const ctx=C.buildLearningContext(s,'写真を撮っています。',{material:p,sentenceIds:['s1']});
  const ref=Object.keys(ctx.refs).find(k=>ctx.refs[k]===existing.id);
  assert.ok(ref);
  C.applyAnalysis(s,p,data([
    {kind:'grammar',surface:'撮っています',form:'〜ている',learning_ref:ref,meaning:'正在',explanation:'复用。'}
  ]),['s1'],{requireComplete:true,requireGrammar:true,refs:ctx.refs,grammarCandidates:[]});
  assert.equal(s.history.formAudit.length,0);
  assert.equal(s.learning.filter(x=>x.lemma==='〜ている').length,1);
  // Exact existing record without a ref is also confirmed reuse, not new.
  const s2=C.freshState(),p2=C.makeMaterial('t','写真を撮っています。');s2.materials.push(p2);
  C.upsertLearning(s2,{kind:'grammar',lemma:'〜ている',meaning:'正在'});
  C.applyAnalysis(s2,p2,data([
    {kind:'grammar',surface:'撮っています',form:'〜ている',meaning:'正在',explanation:'已有。'}
  ]),['s1'],{requireComplete:true,requireGrammar:true,grammarCandidates:[]});
  assert.equal(s2.history.formAudit.length,0);
});

test('grammar dedupes by canonical form+function and caps at four per sentence',()=>{
  const s=C.freshState(),p=C.makeMaterial('t','写真を撮っています。');s.materials.push(p);
  const item=(form,extra={})=>({kind:'grammar',surface:'撮っています',form,meaning:'意思',explanation:'说明。',...extra});
  C.applyAnalysis(s,p,data([
    item('〜ている'),item('〜ている'),item('〜たい'),item('〜ます'),item('〜です'),item('〜が',{function:'主格'}),item('〜が',{function:'逆接'})
  ]),['s1'],{requireComplete:true,requireGrammar:true});
  const grammar=p.analysis.sentences[0].grammar;
  assert.equal(grammar.length,4);
  assert.equal(grammar.filter(g=>g.lemma==='〜ている').length,1);
});

test('fuzzy trigger matching recalls contractions, variants and near tails',()=>{
  const find=(text,uid)=>C.matchGrammarCandidates(GRAMMAR_ROWS,text).find(c=>c.uid===uid);
  const nakya=find('早く食べなきゃ。','grammar:nakereba-naranai');
  assert.ok(nakya);assert.equal(nakya.matchMethod,'contraction');assert.ok(nakya.matchScore>=.9);
  assert.ok(find('行かなくちゃ。','grammar:nakereba-naranai'));
  const shimau=find('本を読んじゃった。','grammar:te-shimau');
  assert.ok(shimau);assert.equal(shimau.matchMethod,'contraction');
  assert.equal(find('食べてしまった。','grammar:te-shimau').matchMethod,'exact');
  assert.equal(find('本を読んで居る。','grammar:te-imasu-progressive').matchMethod,'variant');
  assert.equal(find('雨が降ってる。','grammar:te-imasu-progressive').matchMethod,'contraction');
  assert.equal(find('写真を撮っています。','grammar:te-imasu-progressive').form,'〜ている');
  // Unrelated text does not recall the N1 point.
  assert.equal(find('猫が寝ています。','grammar:ni-kataku-nai'),undefined);
  // Trigger regex is derived from the tail with inflection variants.
  assert.match(C.grammarTriggerRegex({label:'Verb-て + います'}).source,/ている/);
  assert.equal(C.grammarFormMatchesCandidate('〜なければならない',{label:'Verb-ない + ければならない',tails:['ければならない']}),true);
  assert.equal(C.grammarFormMatchesCandidate('〜ことをアピールしたい',{label:'Verb stem + たい',tails:['たい']}),false);
});

test('candidate windows include single-kanji words and inflected surfaces',()=>{
  const windows=C.graphSurfaceWindows('猫が本を読んでいました。');
  for(const w of ['猫','本','読んで','読んでいました'.slice(0,8),'猫が'])assert.ok(windows.includes(w),w);
  assert.ok(!windows.includes('が')); // single hiragana particle is not a word window
  assert.ok(windows.length>40);
});

test('candidate selection caps at 500 and respects the prompt budget',()=>{
  const text='猫が写真を撮っています。';
  const many=Array.from({length:900},(_,i)=>({surface:'写真'+i,lemma:'写真'+i,word_uid:'word:'+i,aliasKind:'writing',
    readings:['しゃしん'],forms:['写真'],senses:[{uid:'word:'+i+':sense:1',gloss:'photograph '.repeat(4),pos:'n'}]}));
  many.push({surface:'猫',lemma:'猫',word_uid:'word:cat',aliasKind:'writing',common:true,readings:['ねこ'],forms:['猫'],
    senses:[{uid:'word:cat:sense:1',gloss:'cat',pos:'n'}]});
  const capped=C.selectGraphCandidates(many,text,{cap:500,maxChars:1000000});
  assert.equal(capped.length,500);
  const budgeted=C.selectGraphCandidates(many,text,{cap:500,maxChars:4000});
  assert.ok(budgeted.length<100);
  assert.ok(JSON.stringify(C.compactGraphContext(budgeted)).length<=4200);
  // Boundary-aligned single-kanji word outranks spurious long substrings.
  assert.ok(C.graphCandidateScore(many.at(-1),text)>0);
});

test('inflected alias candidate matches token by lemma and assigns uid',()=>{
  const s=C.freshState(),p=C.makeMaterial('t','本を読んでいました。');s.materials.push(p);
  const candidates=[{surface:'読んで',surfaces:['読んで'],lemma:'読む',word_uid:'word:1456360',aliasKind:'generated_inflection',
    readings:['よむ'],forms:['読む'],senses:[{uid:'word:1456360:sense:1',gloss:'to read',pos:'v'}]}];
  C.applyAnalysis(s,p,{summary:'',sentences:[{id:'s1',translation:'读了书。',tokens:[
    {surface:'本',lemma:'本',reading:'ほん',pos:'名词',sense:'书',meaning:'书'},
    {surface:'を',lemma:'を',reading:'を',pos:'助词',sense:'宾格',meaning:'把'},
    {surface:'読んでいました',lemma:'読む',reading:'よむ',pos:'动词',sense:'读',meaning:'读了',graph_uid:'word:1456360:sense:1',graph_confidence:'high',graph_reason:'读书'}],
    grammar:[{kind:'grammar',surface:'読んでいました',form:'〜ている',graph_uid:'grammar:te-imasu-progressive',meaning:'正在',explanation:'过去进行。'}]}]},
    ['s1'],{requireComplete:true,requireGrammar:true,graphCandidates:candidates,
      grammarCandidates:C.matchGrammarCandidates(GRAMMAR_ROWS,'本を読んでいました。')});
  const token=p.analysis.sentences[0].tokens.find(t=>t.lemma==='読む');
  assert.equal(token.graphUid,'word:1456360:sense:1');
  assert.equal(token.graphReview,'accepted');
  assert.ok(s.learning.some(x=>x.lemma==='〜ている'&&x.graphUid==='grammar:te-imasu-progressive'));
});

test('chat learning updates enforce the grammar whitelist and vocab uid',()=>{
  const s=C.freshState(),p=C.makeMaterial('t','写真を撮っています。');s.materials.push(p);
  const grammarCandidates=C.matchGrammarCandidates(GRAMMAR_ROWS,'写真を撮っています。買いたい。');
  const graphCandidates=[{surface:'写真',lemma:'写真',word_uid:'word:1',senses:[{uid:'word:1:sense:1',gloss:'photograph',pos:'n'}]}];
  const changed=C.applyLearningUpdates(s,p,{learning_updates:[
    {kind:'grammar',surface:'撮っています',lemma:'〜ことをアピールしたい',meaning:'想宣传',status:'learning',confidence:.9,reason:'问了这个说法'},
    {kind:'grammar',surface:'撮っています',lemma:'〜ている',graph_uid:'grammar:te-imasu-progressive',meaning:'正在',status:'learning',confidence:.9,reason:'问了进行形'},
    {kind:'vocabulary',surface:'写真',lemma:'写真',reading:'しゃしん',pos:'名词',sense:'照片',meaning:'照片',graph_uid:'word:1:sense:1',status:'learning',confidence:.9,reason:'问了照片'}
  ]},'写真を撮っています。是什么意思',{eventId:'e1',graphCandidates,grammarCandidates});
  assert.equal(changed,2);
  assert.equal(s.learning.some(x=>x.lemma==='〜ことをアピールしたい'),false);
  assert.equal(s.history.formAudit.filter(x=>x.status==='pending').length,1);
  assert.ok(s.learning.some(x=>x.lemma==='〜ている'&&x.graphUid==='grammar:te-imasu-progressive'));
  assert.equal(s.learning.find(x=>x.lemma==='写真').graphMapping.uid,'word:1:sense:1');
});

test('audit-pending grammar and graph uid survive sanitize round trip',()=>{
  const s=C.freshState(),p=C.makeMaterial('t','写真を撮っています。');s.materials.push(p);
  C.applyAnalysis(s,p,data([
    {kind:'grammar',surface:'撮っています',form:'〜ことをアピールしたい',meaning:'想宣传',explanation:'新造。'},
    {kind:'grammar',surface:'撮っています',form:'〜ている',graph_uid:'grammar:te-imasu-progressive',meaning:'正在',explanation:'进行。'}
  ]),['s1'],{requireComplete:true,requireGrammar:true,
    grammarCandidates:C.matchGrammarCandidates(GRAMMAR_ROWS,'写真を撮っています。')});
  const back=C.sanitizeState(C.backupObject(s));
  const grammar=back.materials[0].analysis.sentences[0].grammar;
  assert.equal(grammar.find(g=>g.lemma==='〜ことをアピールしたい').auditPending,true);
  assert.equal(grammar.find(g=>g.lemma==='〜ている').graphUid,'grammar:te-imasu-progressive');
  assert.equal(back.learning.find(x=>x.lemma==='〜ている').graphUid,'grammar:te-imasu-progressive');
  assert.equal(back.history.formAudit.filter(x=>x.status==='pending').length,1);
});
