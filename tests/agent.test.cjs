const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../src/app'),A=require('../src/archive')(C);
const replies=(s,r,data)=>C.acceptReplies(s,{format:'yomu-replies',version:1,replies:[{id:r.id,data}]});
function queueAnswer(r){return {tasks:r.input.slots.map(slot=>({slot,type:'reply',title:['名字','今天天气','住处'][slot],instruction:['用日语介绍自己的名字。','用日语说明今天的天气。','用日语介绍自己的住处。'][slot],target_refs:r.input.candidates.slice(slot,slot+1).map(x=>x.ref),hints:['关键词','结构提示','____ です。']}))};}
test('three tasks survive restart, one successful submission replaces one slot, failed or duplicate attempts never earn a pass',()=>{
 const s=C.freshState();C.ensureQueue(s);const r=s.requests[0];
 assert.equal(replies(s,r,queueAnswer(r)),1);assert.equal(replies(s,r,{}),0);
 let bank=C.queueSlots(s).map(n=>n.pending);assert.equal(bank.length,3);assert.ok(bank.every(t=>t.origin==='agent'));
 const chosen=bank[0];C.revealOutputHint(s,chosen.id);
 const unsuccessful=C.createOutputAttempt(s,chosen.id,'はい。'),first=C.askGrade(s,unsuccessful.id);
 replies(s,first,{verdict:'needs_work',confidence:.95,feedback:'可以说明自己的名字。',revised_answer:'ユキです。',targets:[]});
 assert.equal(C.queueSlots(s)[0].pending.id,chosen.id);
 const a=C.createOutputAttempt(s,chosen.id,'ユキです。'),g=C.askGrade(s,a.id);
 let pack={verdict:'correct',confidence:.97,feedback:'意思清楚。',revised_answer:a.answer,targets:[]};
 replies(s,g,pack);replies(s,g,pack);const back=C.sanitizeState(C.backupObject(s));bank=C.queueSlots(back).map(x=>x.pending);
 assert.equal(bank[0],null);assert.equal(bank[1].id,C.queueSlots(s)[1].pending.id);assert.equal(back.output.attempts.length,2);assert.equal(back.output.attempts[1].hintLevel,1);
 assert.deepEqual(back.requests.find(x=>!x.doneAt&&x.type==='queue').input.slots,[0]);assert.equal(C.outputStats(back).passedSubmissions,1);
 const refill=back.requests.find(x=>x.type==='queue'&&!x.doneAt);replies(back,refill,queueAnswer(refill));assert.notEqual(C.queueSlots(back)[0].pending.id,chosen.id);
});
test('offline drafts and graded answers win over unstarted placeholder replacement',()=>{
 const s=C.freshState();C.localQueue(s);C.ensureQueue(s);const r=s.requests[0],initial=C.queueSlots(s)[0].pending;initial.draft='わたしは';
 replies(s,r,queueAnswer(r));assert.equal(C.queueSlots(s)[0].pending.id,initial.id);assert.equal(initial.draft,'わたしは');
});
test('one finished passage, one event, editable progress instruction with actual counts',()=>{
 const s=C.freshState(true),p=s.materials[0];s.settings.study.finished='读了 {words} 词次，连续 {streak} 天。';
 C.markComplete(s,p);C.markComplete(s,p);assert.equal(s.history.finishHooks.length,1);const e=s.history.finishHooks[0];
 assert.match(e.instruction,/连续 1 天/);assert.ok(e.metrics.words>0);const r=C.askFinish(s,e);replies(s,r,{reply:'已经坚持一天啦。'});assert.equal(C.askFinish(s,e),null);
 const review=C.themedReview(s,p,'indigo');assert.ok(review.includes(e.reply));assert.ok(review.includes('#141b30'));
});
test('round two stays in the original thread and the request includes the selected sentence',()=>{
 const s=C.freshState(true),p=s.materials[0],sentence=p.sentences.find(x=>C.hasLetters(x.text)),t={sentenceId:sentence.id,selection:'',messages:[]};
 const first=C.askChat(s,p,t,'这句怎么理解？');replies(s,first,{answer:[{type:'paragraph',text:'先看句末。'}],learning_updates:[]});
 const next=C.askChat(s,p,t,'那它是什么时态？');
 assert.equal(next.input.selected_sentence,sentence.text);assert.ok(next.input.history.length);
 replies(s,next,{answer:[{type:'paragraph',text:'这里是过去时。'}],learning_updates:[]});
 assert.equal(p.chats.length,1);assert.equal(s.history.chats.length,2);
});
test('incremental archive merges two device edits, prevents cross-owner imports and honors deletions',()=>{
 const s=C.freshState(true),prior=s.materials[0],initial=new Map();A.capture(initial,new Map(),s,'A');
 const work=writer=>{const m=A.fromRows(initial.values());const state=A.materialize(m,s);const base=structuredClone(A.project(state));return {m,state,base,writer};};
 const a=work('one'),b=work('two');a.state.settings.study.finished='Hi';C.markComplete(b.state,b.state.materials[0]);A.capture(a.m,a.base,a.state,a.writer);A.capture(b.m,b.base,b.state,b.writer);
 const pack=A.packet(b.m,'github:1');assert.throws(()=>A.applyPacket(a.m,pack,'github:2'));A.applyPacket(a.m,pack,'github:1');A.applyPacket(a.m,pack,'github:1');
 const x=A.materialize(a.m,s);assert.equal(x.settings.study.finished,'Hi');assert.equal(x.history.passages.length,1);
 const before=structuredClone(A.project(x));C.deleteMaterials(x,[prior.id]);A.capture(a.m,before,x,'one');A.applyPacket(a.m,A.packet(initial));assert.equal(A.materialize(a.m,s).materials.length,0);assert.ok(A.materialize(a.m,s).learning.length);
});
