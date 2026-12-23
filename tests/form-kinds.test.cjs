const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../src/app');

test('normalizeForm strips concrete verbs, tense and politeness to canonical forms',()=>{
  assert.equal(C.normalizeForm('grammar','読んでいました'),'〜ている');
  assert.equal(C.normalizeForm('grammar','食べたいです'),'〜たい');
  assert.equal(C.normalizeForm('grammar','行かなければならなかった'),'〜なければならない');
  assert.equal(C.normalizeForm('grammar','V-て形＋いる'),'〜ている');
  assert.equal(C.normalizeForm('pattern','〜たり〜たりする'),'〈VERB:た形〉り〈VERB:た形〉りする');
  assert.equal(C.normalizeForm('pattern','N1はN2です'),'〈NOUN1〉は〈NOUN2〉です');
  assert.equal(C.normalizeForm('expression','3本'),'〈NUM〉本');
  assert.equal(C.normalizeForm('expression','4月1日'),'〈NUM〉月〈NUM〉日');
});

test('validateFormKind accepts the four canonical shapes and rejects structural mismatches',()=>{
  for(const [kind,form,fn] of [['grammar','〜ている'],['grammar','〜が','逆接'],['collocation','写真を撮る'],
    ['collocation','〈NOUN〉に乗る'],['pattern','〈NOUN1〉は〈NOUN2〉より〈ADJ:い〉'],['expression','〈NUM〉本'],['expression','〈NUM〉月〈NUM〉日'],
    ['expression','お先に失礼します']])assert.equal(C.validateFormKind(kind,form,fn).ok,true,kind+' '+form);
  const bad=[['grammar','〜たり〜たりする','pattern'],['pattern','〜ている','grammar'],
    ['collocation','〜を撮る',null],['collocation','雨が降っています',null],['grammar','が',null],
    ['expression','〜本',null],['grammar','〜ている 表示进行',null]];
  for(const [kind,form,suggested] of bad){
    const check=C.validateFormKind(kind,form);
    assert.equal(check.ok,false,kind+' '+form);
    if(suggested)assert.equal(check.suggestedKind,suggested,kind+' '+form);
  }
  assert.equal(C.inferFormKind('写真を撮る'),'collocation');
  assert.equal(C.inferFormKind('〈NUM〉匹'),'expression');
});

function analysisData(grammar){
  return {summary:'',sentences:[{id:'s1',translation:'我拍了照片。',
    tokens:[{surface:'写真',lemma:'写真',reading:'しゃしん',pos:'名词',sense:'照片',meaning:'照片'},
      {surface:'を',lemma:'を',reading:'を',pos:'助词',sense:'宾格',meaning:'把'},
      {surface:'撮りました',lemma:'撮る',reading:'とる',pos:'动词',sense:'拍摄',meaning:'拍了'}],
    grammar}]};
}

test('analysis archives collocation, pattern and expression as distinct kinds',()=>{
  const s=C.freshState(),p=C.makeMaterial('t','写真を撮りました。');s.materials.push(p);
  C.applyAnalysis(s,p,analysisData([
    {kind:'collocation',surface:'写真を撮りました',form:'写真を撮る',meaning:'拍照',explanation:'撮る与写真的固定搭配，本句礼貌过去形。'},
    {kind:'pattern',surface:'写真を撮りました',form:'〈NOUN1〉は〈NOUN2〉です',meaning:'A是B',explanation:'框架示例。'},
    {kind:'expression',surface:'写真',form:'〈NUM〉本',meaning:'数细长物',explanation:'三本读さんぼん。'},
    {kind:'grammar',surface:'撮りました',form:'〜ます',connection:'VERB:ます形',meaning:'礼貌',explanation:'礼貌过去形。'}
  ]),['s1'],{requireComplete:true,requireGrammar:true});
  const kinds=Object.fromEntries(s.learning.filter(x=>C.isFormKind(x.kind)).map(x=>[x.lemma,x.kind]));
  assert.equal(kinds['写真を撮る'],'collocation');
  assert.equal(kinds['〈NOUN1〉は〈NOUN2〉です'],'pattern');
  assert.equal(kinds['〈NUM〉本'],'expression');
  assert.equal(kinds['〜ます'],'grammar');
  const collocation=s.learning.find(x=>x.kind==='collocation');
  assert.equal(collocation.pos,'搭配');assert.equal(collocation.sense,'');
  const ctx=C.buildLearningContext(s,'写真を撮りました。',{material:p,sentenceIds:['s1']});
  assert.ok(ctx.data.related.some(row=>row[1]==='collocation'));
});

test('invalid form retries three times in analyzeBatch, then waits in audit unarchived',async()=>{
  const s=C.freshState(),p=C.makeMaterial('t','写真を撮りました。');s.materials.push(p);
  let calls=0;
  const request=async()=>{calls++;return analysisData([
    {kind:'grammar',surface:'写真を撮りました',form:'〜たり〜たりする',meaning:'列举',explanation:'双槽位误标语法。'}]);};
  const result=await C.analyzeBatch(s,p,['s1'],{request,wait:async()=>{}});
  assert.equal(calls,3);
  assert.deepEqual(result.failed,['s1']);
  assert.equal(s.learning.some(x=>x.lemma.includes('たり')),false);
  const pending=s.history.formAudit.filter(x=>x.status==='pending');
  assert.equal(pending.length,1);
  assert.equal(pending[0].kind,'grammar');
  assert.ok(pending[0].issues.some(x=>x.includes('pattern')));
  // User final decision: confirm with corrected kind/form, origin stays AI-generated.
  const item=C.confirmFormAudit(s,pending[0].id,{kind:'pattern',form:'〈VERB:た形〉り〈VERB:た形〉りする'});
  assert.equal(item.kind,'pattern');assert.equal(item.origin,'ai-generated');assert.equal(item.status,'learning');
  assert.equal(s.history.formAudit[0].status,'confirmed');
  assert.throws(()=>C.confirmFormAudit(s,pending[0].id),/已处理/);
});

test('chat learning update with invalid form goes to audit, not the archive',()=>{
  const s=C.freshState(),p=C.makeMaterial('t','雨が降っています。');s.materials.push(p);
  const changed=C.applyLearningUpdates(s,p,{learning_updates:[
    {kind:'collocation',surface:'雨が降っています',lemma:'雨が降っています',meaning:'下雨',status:'learning',confidence:.9,reason:'问了下雨的说法'},
    {kind:'grammar',surface:'降っています',lemma:'〜ている',connection:'VERB:て形',meaning:'正在',status:'learning',confidence:.9,reason:'问了进行形'}
  ]},'雨が降っています。是什么意思',{eventId:'e1'});
  assert.equal(changed,1);
  assert.equal(s.learning.some(x=>x.kind==='collocation'),false);
  assert.equal(s.learning.some(x=>x.kind==='grammar'&&x.lemma==='〜ている'),true);
  assert.equal(s.history.formAudit.filter(x=>x.status==='pending').length,1);
  const rejected=C.rejectFormAudit(s,s.history.formAudit[0].id);
  assert.equal(rejected.status,'rejected');
});

test('legacy grammar records keep their kind and survive sanitize + audit round trip',()=>{
  const s=C.freshState();
  const legacy=C.upsertLearning(s,{kind:'grammar',lemma:'写真を撮る',pos:'语法',meaning:'拍照'});
  C.addFormAudit(s,{kind:'collocation',form:'風邪を引く',surface:'風邪を引いた',meaning:'感冒'},['示例问题'],'test');
  const back=C.sanitizeState(C.backupObject(s));
  assert.equal(back.learning.find(x=>x.id===legacy.id).kind,'grammar');
  assert.equal(back.history.formAudit.length,1);
  assert.equal(back.history.formAudit[0].status,'pending');
});

test('form never carries annotation; function field disambiguates identity',()=>{
  const check=C.validateFormKind('grammar','〜が（转折）');
  assert.equal(check.ok,true);assert.equal(check.form,'〜が');assert.equal(check.function,'逆接');
  assert.equal(C.normalizeForm('grammar','〜に（时间）'),'〜に');
  assert.equal(C.splitFormFunction('〜ように（比喻）').function,'比況');
  assert.equal(C.validateFormKind('grammar','〜が').ok,false);
  assert.equal(C.validateFormKind('grammar','〜が','主格').ok,true);
  assert.equal(C.validateFormKind('grammar','〜が','随便').ok,false);
  assert.notEqual(C.itemKey({kind:'grammar',lemma:'〜が',function:'主格'}),
    C.itemKey({kind:'grammar',lemma:'〜が',function:'逆接'}));
  const s=C.freshState();
  const a=C.upsertLearning(s,{kind:'grammar',lemma:'〜が（主格）',meaning:'主语'});
  const b=C.upsertLearning(s,{kind:'grammar',lemma:'〜が',function:'逆接',meaning:'转折'});
  assert.notEqual(a.id,b.id);assert.equal(a.lemma,'〜が');assert.equal(a.function,'主格');
  assert.equal(s.learning.filter(x=>x.lemma==='〜が').length,2);
});

test('UPOS slots validate; legacy slot and connection notation normalizes',()=>{
  // New UPOS slot set, feature suffixes and numbering (number before feature).
  for(const [kind,form] of [['grammar','〈ADJ:い〉くて'],['grammar','〈NOUN〉で'],
    ['pattern','〈NOUN1〉は〈NOUN2〉より〈ADJ:い〉'],['pattern','〈VERB1:て形〉から〈VERB2:て形〉'],
    ['pattern','〈PRON〉は〈PROPN〉へ〈VERB:辞書形〉'],['pattern','〈DET〉〈NOUN〉は〈ADV〉〈ADJ:な〉だ'],
    ['pattern','〈NOUN〉〈ADP〉〈NOUN〉へ〈PART〉〈AUX〉'],['pattern','〈INTJ〉〈NOUN〉は〈CCONJ〉〈NOUN〉'],
    ['pattern','〈NOUN〉が〈SCONJ〉〈VERB:ば形〉'],['collocation','〈NOUN〉に乗る'],
    ['expression','〈NUM〉時〈NUM〉分']])
    assert.equal(C.validateFormKind(kind,form).ok,true,kind+' '+form);
  // Unknown tags and mismatched features are rejected, not silently kept.
  for(const form of ['〈FOO〉は〈NOUN〉です','〈VERB:い〉くて','〈NOUN:て形〉は〈NOUN〉です','〈ADJ:て形〉は〈NOUN〉です'])
    assert.equal(C.validateFormKind('pattern',form).ok,false,form);
  assert.equal(C.validateFormKind('collocation','〈VERB〉に乗る').ok,false);
  assert.equal(C.validateFormKind('expression','〈NOUN〉本').ok,false);
  // Legacy bracketed and bare notation converts to UPOS slots.
  assert.equal(C.normalizeForm('pattern','〈N1〉は〈N2〉より〈A-い〉'),'〈NOUN1〉は〈NOUN2〉より〈ADJ:い〉');
  assert.equal(C.normalizeForm('pattern','〈V-た形〉り〈V-た形〉りする'),'〈VERB:た形〉り〈VERB:た形〉りする');
  assert.equal(C.normalizeForm('collocation','〈N〉に乗る'),'〈NOUN〉に乗る');
  assert.equal(C.normalizeForm('collocation','Nに乗る'),'〈NOUN〉に乗る');
  assert.equal(C.normalizeForm('expression','〈数〉本'),'〈NUM〉本');
  assert.equal(C.normalizeForm('expression','〈月〉月〈日〉日'),'〈NUM〉月〈NUM〉日');
  assert.equal(C.normalizeForm('expression','〈時〉時〈分〉分'),'〈NUM〉時〈NUM〉分');
  assert.equal(C.normalizeForm('grammar','〈A-い〉くて'),'〈ADJ:い〉くて');
  assert.equal(C.normalizeForm('grammar','A-なで'),'〈ADJ:な〉で');
  assert.equal(C.normalizeForm('grammar','〈V-ない形〉でください'),'〜ないでください');
  assert.equal(C.normalizeForm('pattern','V-ば形V-辞書形ほど'),'〈VERB:ば形〉〈VERB:辞書形〉ほど');
  assert.equal(C.inferFormKind('〈数〉匹'),'expression');
  // connection: UPOS form without brackets; legacy values convert.
  assert.equal(C.normalizeConnection('V-て形'),'VERB:て形');
  assert.equal(C.normalizeConnection('V-ます形'),'VERB:ます形');
  assert.equal(C.normalizeConnection('N'),'NOUN');
  assert.equal(C.normalizeConnection('A-い'),'ADJ:い');
  assert.equal(C.normalizeConnection('A-な'),'ADJ:な');
  assert.equal(C.normalizeConnection('数'),'NUM');
  assert.equal(C.normalizeConnection('VERB:て形'),'VERB:て形');
  assert.equal(C.normalizeConnection('普通形'),'普通形');
  // Ingestion paths convert connection too (analysis/chat/audit/manual).
  const s=C.freshState();
  const item=C.upsertLearning(s,{kind:'grammar',lemma:'〜ている',connection:'V-て形',meaning:'正在'});
  assert.equal(item.connection,'VERB:て形');
  const entry=C.addFormAudit(s,{kind:'grammar',form:'〜たい',connection:'V-ます形',meaning:'想'},['示例'],'test');
  assert.equal(entry.connection,'VERB:ます形');
  // Old and new slot spellings share one identity key.
  assert.equal(C.itemKey({kind:'pattern',lemma:'〈N1〉は〈N2〉です'}),
    C.itemKey({kind:'pattern',lemma:'〈NOUN1〉は〈NOUN2〉です'}));
});

test('graph UID lock accepts candidate sense uid and audits invented uid',async()=>{
  const candidates=[{surface:'写真',word_uid:'word:1',readings:['しゃしん'],senses:[{uid:'word:1:sense:1',gloss:'photograph',pos:'n'}]}];
  const s=C.freshState(),p=C.makeMaterial('t','写真を撮りました。');s.materials.push(p);
  const good=analysisData([{kind:'collocation',surface:'写真を撮りました',form:'写真を撮る',meaning:'拍照',explanation:'固定搭配。'}]);
  good.sentences[0].tokens[0].graph_uid='word:1:sense:1';
  C.applyAnalysis(s,p,good,['s1'],{requireComplete:true,requireGrammar:true,graphCandidates:candidates});
  assert.equal(s.learning.find(x=>x.lemma==='写真').graphMapping.uid,'word:1:sense:1');

  const s2=C.freshState(),p2=C.makeMaterial('t','写真を撮りました。');s2.materials.push(p2);
  let calls=0;
  const request=async()=>{calls++;const data=analysisData([{kind:'collocation',surface:'写真を撮りました',form:'写真を撮る',meaning:'拍照',explanation:'固定搭配。'}]);
    data.sentences[0].tokens[0].graph_uid='word:999:sense:1';return data;};
  const result=await C.analyzeBatch(s2,p2,['s1'],{request,wait:async()=>{},graphCandidates:candidates});
  assert.equal(calls,3);assert.deepEqual(result.failed,['s1']);
  const pending=s2.history.formAudit.filter(x=>x.status==='pending');
  assert.equal(pending.length,1);assert.equal(pending[0].kind,'vocabulary');assert.equal(pending[0].form,'写真');
});
