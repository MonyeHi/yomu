// Agent and reader share these operations. Replies are data and never executable code.
function createAgentDesk(C, schema) {
  const names={analysis:'逐句注释',chat:'阅读提问',review:'输出批改',queue:'补充待做题',task:'专项出题',finish:'读后回应',encoding:'记忆编码',senses:'义项查重',groups:'词条归组'};
  const time=()=>new Date().toISOString();
  const uuid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  const clone=x=>JSON.parse(JSON.stringify(x));
  function cleanRequests(rows){
    return (Array.isArray(rows)?rows:[]).filter(x=>x&&Object.hasOwn(names,x.type)&&typeof x.id==='string'&&x.id.length<=150&&x.meta&&typeof x.meta==='object'&&(x.doneAt||x.input&&typeof x.input==='object')).map(x=>({id:x.id,type:x.type,key:String(x.key||'').slice(0,1500),at:String(x.at||'').slice(0,40),doneAt:String(x.doneAt||'').slice(0,40),meta:clone(x.meta),refs:x.doneAt?{}:clone(x.refs||{}),input:x.doneAt?null:clone(x.input),result:x.result||null}));
  }
  function add(s,type,key,meta,input,refs={}) {
    const prior=s.requests.find(x=>!x.doneAt&&x.type===type&&x.key===key);
    if(prior)return prior;
    const r={id:uuid(),type,key,at:time(),doneAt:'',meta:clone(meta),input:clone(input),refs:clone(refs),result:null};
    s.requests.push(r);return r;
  }
  function format(s,r){
    if(!r||r.doneAt)throw Error('这项 Agent 待办已结束或不存在。');
    const p=s.settings.prompts;
    const rules={
      analysis:[p.analysis,schema.ANALYSIS_SCHEMA,C.BOARD_RULES+' 将 board 放在每个 sentences 元素中。'],chat:[p.chat,p.learning,schema.ANSWER_SCHEMA,schema.LEARNING_SCHEMA,...(r.input.selected_sentence?[C.BOARD_RULES+' 板书说明针对本轮问题。']:[])],
      encoding:[p.encoding,schema.ANSWER_SCHEMA],review:[p.outputReview,schema.OUTPUT_REVIEW_SCHEMA],
      task:[s.settings.study.practice,p.outputTask,schema.OUTPUT_TASK_SCHEMA,schema.OUTPUT_VARIANT_RULES],
      queue:[s.settings.study.practice,p.outputTask,schema.OUTPUT_TASK_SCHEMA,'返回 {"tasks":[...]}。每个 slots 编号恰好一题，题上附 slot；无候选时 target_refs=[]。三级提示依次给关键词、结构、留空骨架。'],
      finish:['遵循 instruction，按 facts 回应读者，只返回 {"reply":"你的回应"}。'],
      senses:['找同一核心意思的重复义项。混合义和单义不能整体合并，只提出建议。返回 {"merges":[{"keep_ref":"S1","merge_refs":["S2"],"confidence":0.95,"reason":"同义依据"}]}，没有则为空。'],
      groups:['给同一个词的不同写法归组，分别保留多个义项。返回 {"groups":[{"refs":["M1","M2"],"lemma":"词条","reading":"读音","confidence":0.95,"reason":"依据"}]}，没有则为空。']
    };
    return {id:r.id,type:r.type,instructions:rules[r.type].join('\n'),input:r.input};
  }
  function askAnalysis(s,p,ids=null,force=false){
    const sentences=p.sentences.filter(x=>C.hasLetters(x.text)&&(!ids||ids.includes(x.id))&&(force||!C.sentenceSupportComplete(x,p.analysis?.sentences.find(a=>a.id===x.id))));
    return sentences.map(x=>{
      const ctx=C.buildLearningContext(s,x.text,{material:p,sentenceIds:[x.id],reservePlanChars:0});
      const confirmed=Object.entries(ctx.refs).map(([ref,id])=>({ref,item:C.findLearning(s,id)}))
        .filter(({item})=>item&&C.isFormKind(item.kind))
        .map(({ref,item})=>({learning_ref:ref,kind:item.kind,form:item.lemma,function:item.function||'',graph_uid:item.graphUid||''}));
      return add(s,'analysis',p.id+'/'+x.id,{pid:p.id,sid:x.id},{title:p.title,profile:s.profile,sentences:[{id:x.id,text:x.text}],learning_context:ctx.data,
        grammar_context:{confirmed,rule:'kind=grammar 只能复用 confirmed 的 learning_ref 与原 form；没有匹配的已确认条目时不要发明新语法，确需讲解可返回但 graph_uid 填 none，应用会放进 audit 待用户终审、不直接建档。每句 grammar 1–3 项、最多 4 项，同 form+function 只一次。'}},ctx.refs);
    });
  }
  function askChat(s,p,thread,question,retryId){
    if(!p||!question.trim())throw Error('请提供文章和问题。');
    let c=p.chats.find(x=>x.id===thread.id);
    if(!c){c=thread;c.id=c.id||uuid();c.messages=c.messages||[];c.createdAt=c.createdAt||time();p.chats.push(c);}
    let user=retryId&&c.messages.find(x=>x.id===retryId&&x.role==='user');
    if(!user){user={id:uuid(),role:'user',content:question.trim().slice(0,10000),at:time(),learningDone:false,error:''};c.messages.push(user);}
    if(!c.title)c.title=(c.selection||question).slice(0,32);c.updatedAt=p.updatedAt=time();
    const key=c.id+'|'+user.id,scope=C.chatLearningScope(p,c,user.content);
    const allow=s.settings.autoLearn&&C.isLearningQuestion(user.content),targets=C.questionTargets(s,p,c,user.content);
    if(allow)for(const t of targets)C.recordQuestionItem(s,p,t,key,'直接询问：'+user.content);
    const ctx=C.buildLearningContext(s,scope.learningText||scope.text,{material:p,sentenceIds:scope.learningSentenceIds||scope.sentenceIds,personalOnly:true,targetIds:targets.map(x=>C.findLearning(s,x)?.id).filter(Boolean),reservePlanChars:0});
    const history=C.boundedChatHistory(c.contextEnabled===false?[]:c.messages.slice(0,c.messages.indexOf(user)),s.settings.context);
    return add(s,'chat',key,{pid:p.id,tid:c.id,mid:user.id,allow},{profile:s.profile,...(scope.full?{passage:p.text}:{}),...scope.context,selected_text:c.selection||'',target:c.target?C.aiTarget(s,c.target):null,question:user.content,history,learning_context:ctx.data,update_learning:allow},ctx.refs);
  }
  function askGrade(s,id,recheck=false){
    const a=s.output.attempts.find(x=>x.id===id);if(!a)throw Error('找不到提交的答案。');
    if(a.review&&!recheck)throw Error('这份答案已有反馈。');
    if(a.targets.some(x=>C.findLearning(s,x.recordId)?.contextEnabled===false||!C.findLearning(s,x.recordId)))throw Error('题目目标已停用或删除。');
    if(recheck&&!a.disputed)C.disputeOutputReview(s,id,'重新核对');
    C.setOutputAttemptStatus(s,id,'pending');return add(s,'review',id,{aid:id,recheck},C.outputReviewPayload(s,a));
  }
  function askFinish(s,event){
    if(!event.instruction||event.answeredAt)return null;
    return add(s,'finish',event.id,{pid:event.id},{title:s.materials.find(p=>p.id===event.id)?.title||'',instruction:event.instruction,facts:event.metrics});
  }
  function askTask(s,focus=[],opts={}){
    const source=s.output.tasks.find(t=>t.id===opts.sourceTaskId);
    const ctx=C.outputCandidates(s,{focusIds:focus,prefs:opts.mode==='variant'&&source?{...s.settings.outputPrefs,type:source.type,difficulty:source.difficulty}:s.settings.outputPrefs});
    return add(s,'task',JSON.stringify([source?.id||'',opts.mode||'new',focus]),{sourceId:source?.id||'',mode:opts.mode||'new',type:ctx.type,difficulty:ctx.difficulty,focusRefs:ctx.focusRefs},{profile:s.profile,type:ctx.type,difficulty:ctx.difficulty,candidates:ctx.rows,focus_refs:ctx.focusRefs,generation_mode:opts.mode,previous_task:source?{title:source.title,instruction:source.instruction,source_ja:source.source_ja}:null},ctx.refs);
  }
  function askEncoding(s,item,pid='',sid=''){
    const p=s.materials.find(x=>x.id===pid),ctx=C.buildLearningContext(s,item.lemma,{targetIds:[item.id],reservePlanChars:0});
    const r=add(s,'encoding',item.id,{record:item.id,pid:pid||'',sid:sid||''},{profile:s.profile,target:C.aiTarget(s,item),example:p?.sentences.find(x=>x.id===sid)?.text||'',codebook:s.settings.codebook,learning_context:ctx.data},ctx.refs);
    if(s.settings.autoLearn)C.recordQuestionItem(s,p,item,'encoding|'+r.id,'主动请求记忆编码。');return r;
  }
  function askOrganize(s,type,focus){
    const ctx=type==='senses'?C.duplicateSenseCandidates(s,{focusId:focus}):C.wordMergeCandidates(s,focus);
    const rows=ctx.rows.filter(x=>C.findLearning(s,ctx.refs[x.ref])?.contextEnabled!==false);
    return add(s,type,String(focus||'all'),{}, {records:rows},Object.fromEntries(rows.map(x=>[x.ref,ctx.refs[x.ref]])));
  }
  function replaceable(s,task){
    return task?.origin==='local'&&!task.draft&&!task.hintLog.length&&!C.outputAttempts(s,task.id).length;
  }
  function needsQueue(s){
    return C.queueSlots(s).filter(n=>!n.pending||replaceable(s,n.pending));
  }
  function ensureQueue(s,pid=''){
    const needs=needsQueue(s);
    const requests=s.requests.filter(r=>r.type==='queue'&&!r.doneAt);
    const validPlan=(slot,n)=>slot.id===n.id&&(slot.old||'')===(n.pending?.id||'');
    const reusable=requests.filter(r=>r.meta.slots?.length&&r.meta.slots.every(slot=>needs.some(n=>validPlan(slot,n))));
    // Completed elsewhere or practiced in a legacy placeholder.
    for(const r of requests)if(!reusable.includes(r)){r.doneAt=time();r.input=null;r.refs={};}
    const plans=needs.filter(n=>!reusable.some(r=>r.meta.slots.some(slot=>validPlan(slot,n))));
    if(plans.length){
      const ctx=C.queueContext(s,pid);
      const slots=plans.map(n=>({slot:n.slot,round:n.round,id:n.id,old:n.pending?.id||''}));
      const r=add(s,'queue',plans.map(n=>n.id).join('|'),{pid,slots,type:ctx.type,difficulty:ctx.difficulty},{profile:s.profile,prompt:s.settings.study.practice,type:ctx.type,difficulty:ctx.difficulty,candidates:ctx.rows,slots:plans.map(n=>n.slot),recent:s.output.tasks.filter(t=>t.origin!=='local').slice(-3).map(t=>t.instruction)},ctx.refs);
      reusable.push(r);
    }
    return reusable;
  }
  function apply(s,r,data,origin){
    if(!r)throw Error('此档案中找不到对应的 Agent 待办。');
    if(r.doneAt)return false;
    if(!data||typeof data!=='object')throw Error('Agent 回复需要 JSON 对象。');
    const m=r.meta,refs=r.refs,at=time(),p=s.materials.find(x=>x.id===m.pid);
    if(r.type==='analysis'){
      if(!p||!data.sentences?.[0]?.translation?.trim())throw Error('文章不存在或缺少译文。');
      C.applyAnalysis(s,p,data,[m.sid],{refs,requireComplete:true,requireRuby:true,requireGrammar:true,grammarCandidates:[]});
    } else if(r.type==='chat'){
      const c=p?.chats.find(x=>x.id===m.tid),u=c?.messages.find(x=>x.id===m.mid);if(!u)throw Error('原对话已删除。');
      const a=C.parseChatResponse(data);
      const sid=C.chatSentenceContext(p,c).sentence_id;
      const sentence=p.sentences.find(x=>x.id===sid);
      if(sid&&!c.sentenceId)c.sentenceId=sid;
      const board=sentence&&C.saveBoard(data.board,sentence.text,p.analysis?.sentences.find(x=>x.id===sentence.id)?.tokens);
      if(!c.messages.some(x=>x.replyTo===u.id))c.messages.splice(c.messages.indexOf(u)+1,0,{id:r.id,role:'assistant',replyTo:u.id,content:C.answerPlainText(a.blocks),blocks:a.blocks,...(board?{board}:{}),at});
      if(m.allow&&s.settings.autoLearn&&!u.learningDone)C.applyLearningUpdates(s,p,a,u.content+'\n'+(c.selection||''),{refs,eventId:r.key,allow:true,grammarCandidates:[]});
      u.learningDone=true;u.error='';c.updatedAt=p.updatedAt=at;
      if(!s.history.chats.some(x=>x.id===r.key))s.history.chats.push({id:r.key,pid:p.id,at});
    } else if(r.type==='review'){
      const a=C.applyOutputReview(s,m.aid,data,{recheck:!!m.recheck}),t=s.output.tasks.find(x=>x.id===a.taskId);
      if(t?.status==='finished'&&Number.isInteger(t.queueSlot))ensureQueue(s,t.materialId);
    } else if(r.type==='finish'){
      const e=s.history.finishHooks.find(x=>x.id===m.pid);if(!e||!String(data.reply||'').trim())throw Error('缺少读后回应。');
      e.reply=String(data.reply).slice(0,3000);e.answeredAt=at;
    } else if(r.type==='encoding'){
      const item=C.findLearning(s,m.record);if(!item)throw Error('原义项已删除。');const a=C.parseChatResponse(data);
      item.encodings=[...(item.encodings||[]),{id:r.id,at,blocks:a.blocks,codebookUsed:!!r.input.codebook}];item.updatedAt=at;
      if(p){const q={id:'q-'+r.id,role:'user',content:'请为「'+item.lemma+'」生成记忆编码。',at,learningDone:true};p.chats.push({id:r.id,title:'记忆编码 · '+item.lemma,selection:item.lemma,sentenceId:m.sid,createdAt:at,updatedAt:at,messages:[q,{id:'a-'+r.id,role:'assistant',replyTo:q.id,content:C.answerPlainText(a.blocks),blocks:a.blocks,at}]});s.history.chats.push({id:r.id+'|'+q.id,pid:p.id,at});}
    } else if(r.type==='queue'){
      if(!Array.isArray(data.tasks)||data.tasks.length!==m.slots.length||new Set(data.tasks.map(x=>x.slot)).size!==m.slots.length||data.tasks.some(x=>!m.slots.some(n=>n.slot===x.slot)))throw Error('每个待补位置需要恰好一道题。');
      const usable=m.slots.filter(n=>{const t=C.queueSlots(s)[n.slot].pending;return C.queueSlots(s)[n.slot].id===n.id&&(n.old?t?.id===n.old&&replaceable(s,t):!t);});
      if(usable.length){
        const draft={...s,output:{...s.output,tasks:s.output.tasks.filter(t=>!usable.some(n=>n.old===t.id))}};
        C.installQueue(draft,usable,{refs,type:m.type,difficulty:m.difficulty,allowUntargeted:!Object.keys(refs).length},data.tasks.filter(x=>usable.some(n=>n.slot===x.slot)),m.pid,origin);
        s.output.tasks=draft.output.tasks;
      }
    } else if(r.type==='task'){
      const prev=s.output.tasks.find(x=>x.id===m.sourceId);C.assertDifferentOutputTask(data,prev);
      const t=C.makeOutputTask(s,data,{...m,refs,allowUntargeted:!Object.keys(refs).length});if(prev){t.previousTaskId=prev.id;t.generationMode=m.mode;if(m.mode==='next')prev.nextTaskId=t.id;}r.result={taskId:t.id};
    } else {
      const list=r.type==='senses'?'merges':'groups';if(!Array.isArray(data[list]))throw Error('缺少整理建议清单。');
      r.result=r.type==='senses'?C.normalizeSenseMergeSuggestions(data,refs,s):C.normalizeWordGroupSuggestions(data,refs,s);
    }
    r.doneAt=at;r.input=null;r.refs={};return true;
  }
  function acceptReplies(s,pack,account='',origin='agent'){
    if(pack?.format!=='yomu-replies'||pack.version!==1||!Array.isArray(pack.replies)||pack.replies.length>1000)throw Error('不支持的 Agent 回复包。');
    if(pack.account&&account&&pack.account!==account)throw Error('回复属于另一个账号。');
    // Callers pass a disposable copy and commit only after the whole packet validates.
    let changed=0;for(const {id,data} of pack.replies)changed+=Number(apply(s,s.requests.find(x=>x.id===id),data,origin));return changed;
  }
  return {agentNames:names,cleanRequests,agentRequest:format,askAnalysis,askChat,askGrade,askEncoding,askOrganize,askTask,askFinish,replaceable,needsQueue,ensureQueue,acceptReplies};
}
if(typeof module!=='undefined')module.exports=createAgentDesk;
