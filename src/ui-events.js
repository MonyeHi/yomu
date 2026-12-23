function readSettingsForm(){
  const form=$('#settings-form');if(!form)return false;const f=new FormData(form),base=String(f.get('apiBase')||'').trim(),model=String(f.get('model')||'').trim();
  try{endpoint(base);}catch(error){toast(error.message,true);return false;}
  if(!model){toast('请填写模型名称。',true);return false;}
  sessionKey=String(f.get('apiKey')||'').trim();
  Object.assign(state.settings,{apiBase:base,model,rememberKey:f.has('rememberKey'),autoLearn:f.has('autoLearn')});
  rememberProvider('deepseek',sessionKey,f.has('rememberKey'));
  if(f.has('tursoToken'))rememberGraphToken(String(f.get('tursoToken')||''));
  state.settings.context=normalizeContextConfig(Object.fromEntries(Object.keys(CONTEXT_DEFAULTS).map(k=>[k,f.get('context_'+k)??state.settings.context[k]])));
  for(const key of Object.keys(PROMPTS))state.settings.prompts[key]=String(f.get('prompt_'+key)||'').trim()||PROMPTS[key];
  persist();return true;
}
async function handleAction(action,el){
  if(await boardAction(action,el))return;
  if(await exchangeAction(action,el))return;
  if(await handleDecisionAction(action,el))return;
  if(await handleV15Action(action,el))return;
  switch(action){
    case 'test-graph':await testGraphConnection();break;
    case 'new-material':newMaterialDialog();break;
    case 'reader-config':{ui.readerConfigOpen=!ui.readerConfigOpen;const panel=$('#reader-menu-config');if(panel)panel.hidden=!ui.readerConfigOpen;el.setAttribute('aria-expanded',String(ui.readerConfigOpen));break;}
    case 'show-reader-menu':setReaderMenuVisible(true);$('#reader-menu [data-action="reader-config"]')?.focus();break;
    case 'learning-page':{ui.learningPage=Number(el.dataset.page)||1;$('#learning-list').innerHTML=learningListHTML();$('#learning-list').scrollIntoView({block:'start'});break;}
    case 'word-record':wordRecordDialog(el.dataset.key);break;
    case 'word-add-sense':{const group=groupLearningRecords(state.learning).find(x=>x.key===el.dataset.key);if(group){ui.entry={raw:{...group.items[0]},pid:null,sid:'',id:null};editEntryDialog(false,true);}break;}
    case 'organize-words':saveEntryNotes();await organizeWordRecords(el.dataset.key||null);break;
    case 'review-word-groups':reviewWordGroups();break;
    case 'apply-word-groups':{const choices=[...document.querySelectorAll('[data-merge-choice]:checked')].map(input=>ui.mergePlan[Number(input.dataset.mergeChoice)]).filter(Boolean);if(!choices.length){toast('请先选择要应用的整理建议。');break;}for(const proposal of choices)applyWordGrouping(state,proposal);ui.mergePlan=[];await persist();closeModal();render(true);toast('词条已合并归组，每个义项的记录均已保留。');break;}
    case 'reset-word-group':resetWordGrouping(state,el.dataset.key);persist();closeModal();render(true);toast('已恢复按辞书形分组，义项记录已保留。');break;
    case 'entry-encoding':saveEntryNotes();encodingDialog();break;
    case 'generate-encoding':await generateEncoding();break;
    case 'open-codebook':closeModal();go('#settings');requestAnimationFrame(()=>$('#codebook-settings')?.scrollIntoView({behavior:'smooth'}));break;
    case 'codebook-template':{const input=$('#codebook-text');if(input?.value.trim()){toast('密码本已有内容，未覆盖。可按“假名＝形象”逐行补充。');break;}if(input){input.value='【假名／声音映射】\n假名＝形象（适用条件）\n\n【长音、促音、ん、浊音规则】\n\n【顺序与回忆规则】\n\n【宫殿站点（选填）】\n';input.focus();$('#codebook-count').textContent=input.value.length+' / 24,000 字符';}break;}
    case 'reset-context':for(const [k,v] of Object.entries(CONTEXT_DEFAULTS)){const input=$('#context-'+k);if(input)input.value=v;}toast('推荐配置已填入，保存 AI 设置后生效。');break;
    case 'history':enterConversation(el.dataset.id||null);break;
    case 'toggle-history':saveChatDraft();ui.historyOpen=!ui.historyOpen;renderChat();break;
    case 'history-scope':ui.historyScope=el.dataset.value;renderChat();break;
    case 'resume-draft':ui.historyOpen=false;renderChat();break;
    case 'new-chat':{const p=getMaterial(ui.chat?.pid||ui.readerId);if(p)openChat(p);else newChatDialog();break;}
    case 'new-chat-material':{const p=getMaterial(el.dataset.id);if(p)openChat(p);break;}
    case 'speak-material':{const p=getMaterial();if(p)await speakJapanese(p.text);break;}
    case 'speak-sentence':{const p=getMaterial(),sentence=p?.sentences.find(x=>x.id===el.dataset.sid);if(sentence)await speakJapanese(sentence.text);break;}
    case 'speak-selection':if(ui.selection)await speakJapanese(ui.selection.text);break;
    case 'speak-entry':{const entry=ui.entry,item=currentEntryRecord(false);if(!entry)break;const raw=entry.raw;const text=isFormKind(raw.kind)?(getMaterial(entry.pid)?.sentences.find(x=>x.id===entry.sid)?.text||raw.example||item?.examples[0]?.ja||raw.surface):(item?.reading||raw.reading||item?.lemma||raw.lemma);if(text)await speakJapanese(text);else toast('这条还没有可朗读的例句。');break;}
    case 'stop-speech':stopSpeech();break;
    case 'test-speech':await speakJapanese('こんにちは。今日も少しずつ日本語を読みましょう。');break;
    case 'use-online-speech':{const text=onlineSpeechOffer;state.settings.speechProvider='online';persist();refreshSpeechSettings();await speakOnlineJapanese(text);break;}
    case 'play-online-speech':if(onlineSpeechAudio){try{await onlineSpeechAudio.play();}catch{toast('请点击播放器中的播放按钮，或使用备用发音。',true);}}break;
    case 'close-modal':saveEntryNotes();closeModal();break;
    case 'confirm':ui.confirm?.();break;
    case 'shelf-filter':ui.filter=el.dataset.value;render(true);break;
    case 'material-options':materialOptions(el.dataset.id);break;
    case 'delete-material':deleteMaterialDialog(el.dataset.id);break;
    case 'clear-materials':clearMaterialsDialog();break;
    case 'rename-material':renameMaterialDialog(el.dataset.id);break;
    case 'review':saveEntryNotes();reviewDialog(el.dataset.id);break;
    case 'download-review':{const p=getMaterial(el.dataset.id);if(p){downloadFile(safeFilename(p.title)+'-复习册.html',Core.themedReview(state,p,$('#review-theme')?.value),'text/html;charset=utf-8');toast('复习册已生成。请在浏览器的下载记录中保存或打开。');}break;}
    case 'material-learning':materialLearningDialog(el.dataset.id);break;
    case 'material-entry':{const x=ui.materialItems?.[Number(el.dataset.index)];if(x)entryDialog(x,{pid:ui.materialItemsPid,id:x.id});break;}
    case 'toggle-display':{const k=el.dataset.key;if(['furigana','translations','hideKnown','readingOnly'].includes(k)){state.settings[k]=!state.settings[k];if(k==='translations')ui.transientTranslations.clear();persist();render(true);}break;}
    case 'font':state.settings.fontSize=Math.min(34,Math.max(18,state.settings.fontSize+Number(el.dataset.value)));persist();document.documentElement.style.setProperty('--jp-size',state.settings.fontSize+'px');break;
    case 'sentence-translation':{const sid=el.dataset.sid;if(state.settings.translations){state.settings.translations=false;ui.transientTranslations=new Set(getMaterial().analysis.sentences.map(x=>x.id).filter(x=>x!==sid));persist();}else if(ui.transientTranslations.has(sid))ui.transientTranslations.delete(sid);else ui.transientTranslations.add(sid);render(true);break;}
    case 'mark-sentence':{const p=getMaterial(),sid=el.dataset.sid;if(!p)break;if(p.readIds.includes(sid)){p.readIds=p.readIds.filter(x=>x!==sid);p.completedAt=null;p.updatedAt=now();toast('设为未读；累计足迹不会重复计算。');}else{const prior=state.history.passages.some(x=>x.id===p.id);creditSentence(state,p,sid);const pr=progress(p);if(pr.total&&pr.total===pr.done){markComplete(state,p);onReadFinished(p,prior);}}persist();render(true);break;}
    case 'complete':{const p=getMaterial(el.dataset.id);if(!p)break;if(p.completedAt){reviewDialog(p.id);break;}const prior=state.history.passages.some(x=>x.id===p.id);markComplete(state,p);persist();render(true);onReadFinished(p,prior);break;}
    case 'word':{if(!window.getSelection()?.isCollapsed)break;const p=getMaterial(),sid=el.dataset.sid,a=p?.analysis?.sentences.find(x=>x.id===sid),t=a?.tokens[Number(el.dataset.index)];if(t)entryDialog(tokenItem(t,{text:p.sentences.find(x=>x.id===sid)?.text,translation:a.translation}),{pid:p.id,sid,tokenIndex:Number(el.dataset.index)});break;}
    case 'grammar':{const p=getMaterial(),sid=el.dataset.sid,a=p?.analysis?.sentences.find(x=>x.id===sid),g=a?.grammar[Number(el.dataset.index)];if(g)entryDialog({...g,example:g.example||p.sentences.find(x=>x.id===sid)?.text,translation:g.translation||a.translation},{pid:p.id,sid,grammarIndex:Number(el.dataset.index)});break;}
    case 'learning-detail':{const item=findLearning(state,el.dataset.id);if(item)entryDialog(item,{id:item.id,pid:null});break;}
    case 'entry-status':setEntryStatus(el.dataset.value);break;
    case 'edit-entry':editEntryDialog();break;
    case 'add-learning':editEntryDialog(true);break;
    case 'add-sense':editEntryDialog(false,true);break;
    case 'delete-entry':{if(isWorking())break;const id=el.dataset.id,item=findLearning(state,id);if(!item)break;confirmDialog('删除这个学习条目？','<p class="review-intro">将移除「'+esc(displayForm(item.lemma))+'」的学习状态和个人笔记。文章原有的 AI 注释仍保留，今后再次分析或阅读时可能重新建立条目。</p>','删除条目',()=>{state.learning=state.learning.filter(x=>x.id!==id);persist();closeModal();render(true);toast('学习条目已删除。');});break;}
    case 'entry-chat':openEntryChat();break;
    case 'open-question':{saveEntryNotes();const p=getMaterial(el.dataset.pid),thread=p?.chats.find(x=>x.id===el.dataset.thread);if(thread?.messages.some(m=>m.id===el.dataset.message&&m.role==='user'))openChat(p,'','',thread.id,null,el.dataset.message);else toast('这轮对话已移除。');break;}
    case 'sentence-chat':{const p=getMaterial(),sent=p?.sentences.find(x=>x.id===el.dataset.sid);if(sent)openChat(p,sent.text.trim(),sent.id);break;}
    case 'open-chat':{const p=getMaterial(el.dataset.id);if(p)openChat(p);break;}
    case 'chat-thread':{const p=getMaterial(el.dataset.pid);if(p)openChat(p,'','',el.dataset.id);break;}
    case 'chat-suggestion':if($('#chat-input')){$('#chat-input').value=el.dataset.text;$('#chat-input').focus();}break;
    case 'retry-chat':{const message=ui.chat?.thread.messages.find(x=>x.id===el.dataset.message);if(message)await sendChat(message.content,message.id);break;}
    case 'selection-chat':{const chosen=ui.selection,p=getMaterial();if(chosen&&p)openChat(p,chosen.text,chosen.sid);break;}
    case 'clear-selection':window.getSelection()?.removeAllRanges();ui.selection=null;$('#selection-bar').hidden=true;break;
    case 'analyze':await analyzeMaterial(el.dataset.id);break;
    case 'cancel-job':job?.controller.abort();break;
    case 'learning-kind':ui.learningKind=el.dataset.value;ui.learningPage=1;render(true);break;
    case 'audit-confirm':{try{const item=confirmFormAudit(state,el.dataset.id);persist();render(true);toast('已确认建档：'+item.lemma+'（'+KIND_LABELS[item.kind]+'）');}catch(error){toast(error.message,true);}break;}
    case 'audit-reject':{try{rejectFormAudit(state,el.dataset.id);persist();render(true);toast('已驳回这条候选，未建档。');}catch(error){toast(error.message,true);}break;}
    case 'sense-replace':
    case 'sense-accept':
    case 'sense-accept-all':{
      try{
        const id=el.dataset.id||'';
        const before=id?findLearning(state,id):null;
        const chosen=action==='sense-replace'?arr(before?.graphMapping?.candidates).find(c=>c.uid===el.dataset.uid):null;
        const pendingCount=action==='sense-accept-all'?senseReviewEntries().length:0;
        if(ui.modal?.type==='entry')saveEntryNotes();
        if(action==='sense-replace'){
          if(typeof Core==='undefined'||typeof Core.replaceSense!=='function')throw new Error('义项更换功能尚未就绪。');
          Core.replaceSense(state,id,el.dataset.uid);
        }else{
          if(typeof Core==='undefined'||typeof Core.acceptSenseReview!=='function')throw new Error('义项回顾功能尚未就绪。');
          if(action==='sense-accept-all')Core.acceptSenseReview(state);else Core.acceptSenseReview(state,id);
        }
        persist();
        const entry=ui.modal?.type==='entry'?ui.entry:null;
        render(true);
        if(entry){const rec=id?findLearning(state,id):null;entryDialog(rec?{...entry.raw,...rec,surface:entry.raw.surface}:entry.raw,{...entry,id:rec?.id||entry.id});}
        toast(action==='sense-replace'?'已换成义项「'+(chosen?.gloss||findLearning(state,id)?.sense||'')+'」，之后按你的选择生效。'
          :action==='sense-accept-all'?'已接受全部 '+pendingCount+' 条 AI 已选义项。'
          :'已确认「'+(before?.lemma||'')+'」的义项。');
      }catch(error){toast(error.message,true);}
      break;
    }
    case 'show-key':{const input=$('#api-key');input.type=input.type==='password'?'text':'password';break;}
    case 'backup':exportBackup();break;
    case 'export-app':exportApp();break;
    case 'data-tools':dataTools();break;
    case 'import':if(!isWorking())$('#backup-file').click();break;
    case 'confirm-import':{if(isWorking())break;const prefs=!!$('#restore-preferences')?.checked;try{state=mergeBackup(state,ui.importState,prefs);ui.importState=null;closeModal();persist();if(ui.page==='reader'&&!getMaterial())go('#library');else render(true);toast('备份已合并，重复记录不会重复累计。');}catch(error){toast(error.message,true);}break;}
    case 'restore-demo':{if(!getMaterial('demo-rain-v1')){state.materials.push(demoMaterial());persist();}closeModal();go('#read/demo-rain-v1');toast('示例注释已内置，可以离线体验。');break;}
    case 'reset-prompts':{for(const k of Object.keys(PROMPTS)){const input=$('#prompt-'+k);if(input)input.value=PROMPTS[k];}toast('默认提示词已填入，点击“保存 AI 设置”后生效。');break;}

    case 'test-api':{
      if(!readSettingsForm())break;ui.lastError='';if($('#connection-result'))$('#connection-result').textContent='正在测试连接…';
      await runTask('正在测试 DeepSeek 连接',async signal=>{await callAI([{role:'user',content:'请只回复四个字：连接成功'}],{maxTokens:64,signal});ui.lastError='连接成功，可以开始生成讲解。';toast(ui.lastError);});
      if($('#connection-result'))$('#connection-result').textContent=ui.lastError||'测试已结束，未建立连接。';break;
    }
  }
}
document.addEventListener('change',event=>{if(event.target.id==='provider-import-file')importPersonalProviders(event.target.files[0]).catch(e=>toast(e.message,true));});
document.addEventListener('click',event=>{
  const target=event.target instanceof Element?event.target:null;if(!target)return;
  if(target.classList.contains('modal-backdrop')){saveEntryNotes();closeModal();return;}
  const el=target.closest('[data-action]');if(!el)return;event.preventDefault();
  Promise.resolve(handleAction(el.dataset.action,el)).catch(error=>toast('操作未完成：'+str(error.message,200),true));
});
document.addEventListener('submit',async event=>{
  const form=event.target;if(!(form instanceof HTMLFormElement))return;event.preventDefault();const f=new FormData(form);
  try{
    if(await exchangeForm(form))return;
    if(form.id==='new-material-form'){
      const text=normalizePassageText(String(f.get('text')||''),true);if(!text.trim()||!hasLetters(text)){toast('请先粘贴一段日语原文。',true);return;}
      const p=makeMaterial(String(f.get('title')||''),text);state.materials.push(p);persist();closeModal();go('#read/'+encodeURIComponent(p.id));
      if(f.has('analyze'))analyzeMaterial(p.id);else toast('原文已保存，可以随时继续阅读或分析。');
    }else if(form.id==='rename-form'){
      const p=getMaterial(form.dataset.id),title=String(f.get('title')||'').trim();if(p&&title){p.title=title.slice(0,160);p.updatedAt=now();for(const item of state.learning)for(const source of item.sources)if(source.id===p.id)source.title=p.title;persist();closeModal();render(true);toast('标题已更新。');}
    }else if(form.id==='profile-form'){
      state.profile={level:String(f.get('level')),language:String(f.get('language')),goal:String(f.get('goal')||'')};persist();toast('阅读偏好已保存，下次 AI 请求会使用新偏好。');render(true);
    }else if(form.id==='settings-form'){
      if(readSettingsForm()){ui.lastError='设置已保存。';toast('AI 设置已保存。');render(true);}
    }else if(form.id==='decision-settings-form'){
      if(readDecisionForm()){toast('Gemini 判断设置已保存。');render(true);}
    }else if(form.id==='codebook-form'){
      state.settings.codebook=String(f.get('codebook')||'').slice(0,24000);persist();toast('密码本已保存，仅在生成记忆编码时发送。');
    }else if(form.id==='output-setup-form'){
      await generateOutputTask();
    }else if(form.id==='output-answer-form'){
      await submitOutputAnswer(form.dataset.taskId);
    }else if(form.id==='entry-form'){
      const raw={kind:String(f.get('kind')),lemma:String(f.get('lemma')||'').trim(),reading:String(f.get('reading')||'').trim(),pos:posName(String(f.get('pos')||'')),sense:String(f.get('sense')||'').trim(),meaning:String(f.get('meaning')||''),explanation:String(f.get('explanation')||''),notes:String(f.get('notes')||''),status:String(f.get('status')||'learning'),jlpt:String(f.get('jlpt')||''),function:String(f.get('function')||'')};
      if(!raw.lemma||!hasLetters(raw.lemma)){toast('请填写词语或语法形式。',true);return;}if(isFormKind(raw.kind)){raw.pos=KIND_LABELS[raw.kind];raw.reading='';raw.lemma=normalizeForm(raw.kind,raw.lemma);}
      if(!isFormKind(raw.kind)&&!raw.sense){toast('请为这个意思填写简短的义项名称。',true);return;}
      const old=currentEntryRecord(false);const item=saveManualLearning(state,raw,{id:old?.id||null,material:getMaterial(ui.entry?.pid),annotation:f.has('furigana')?{pid:ui.entry.pid,sid:ui.entry.sid,tokenIndex:ui.entry.tokenIndex,surface:ui.entry.raw.surface,furigana:String(f.get('furigana'))}:null});if(!item)throw new Error('无法保存条目。');
      if(ui.pendingSenseAssignment){assignAnnotationSense(state,ui.pendingSenseAssignment,item.id);ui.pendingSenseAssignment=null;}
      persist();closeModal();render(true);toast('学习条目已保存，你编辑的内容优先保留。');
    }else if(form.id==='flashcard-start-form'){
      startFlashcards(String(f.get('mode')||'due'),Number(f.get('limit'))||20);
    }else if(form.id==='chat-form'){
      const question=String(f.get('question')||'');if(!question.trim())return;
      if(!job){$('#chat-input').value='';sendChat(question).catch(error=>toast(error.message,true));}
    }
  }catch(error){toast('未能保存：'+str(error.message,200),true);}
});
document.addEventListener('input',event=>{
  const el=event.target;if(handleV15Input(el))return;
  if(el.id==='output-answer'){saveOutputDraft();const count=$('#output-char-count');if(count)count.textContent=[...el.value].length+' 字 · 自动保存草稿';clearTimeout(outputDraftTimer);outputDraftTimer=setTimeout(()=>persist(),350);return;}
  if(el.id==='material-text')$('#material-count').textContent=[...el.value].length+' / 6,000';
  if(el.id==='codebook-text')$('#codebook-count').textContent=el.value.length+' / 24,000 字符';
  if(el.id==='chat-input'&&ui.chat){ui.chatDrafts.set(ui.chat.thread.id,el.value);resizeComposer();}
  if(el.id==='chat-search'){ui.historySearch=el.value;$('#chat-history-list').innerHTML=chatHistoryListHTML();}
  if(el.id==='shelf-search'){ui.search=el.value;$('#passage-list').innerHTML=passageListHTML();}
  if(el.id==='learning-search'){ui.learningSearch=el.value;ui.learningPage=1;$('#learning-list').innerHTML=learningListHTML();}
});
document.addEventListener('change',async event=>{
  const el=event.target;
  if(el.closest?.('#output-setup-form')){saveOutputSetup();return;}
  if(el.id==='output-external-help'||el.id==='output-answer'){saveOutputDraft();persist();return;}
  if(el.dataset.senseSource&&ui.senseMerge){const id=el.dataset.senseSource;ui.senseMerge.sourceIds=ui.senseMerge.sourceIds.filter(x=>x!==id);if(el.checked)ui.senseMerge.sourceIds.push(id);$('#merge-selected-count').textContent='已选择 '+ui.senseMerge.sourceIds.length+' 项。选择会保留，搜索不会清空。';return;}
  if(el.id==='learning-page-input'){ui.learningPage=Number(el.value)||1;$('#learning-list').innerHTML=learningListHTML();$('#learning-list').scrollIntoView({block:'start'});return;}
  if(el.id==='speech-provider'){state.settings.speechProvider=el.value==='system'?'system':'online';stopSpeech();persist();refreshSpeechSettings();return;}
  if(el.id==='speech-voice'){state.settings.speechVoiceURI=el.value;stopSpeech();persist();return;}
  if(el.id==='speech-rate'){state.settings.speechRate=Math.max(0.6,Math.min(1.3,Number(el.value)||0.9));stopSpeech();persist();return;}
  if(el.id==='entry-notes'){saveEntryNotes();return;}
  if(el.id==='learning-status-filter'){ui.learningStatus=el.value;ui.learningPage=1;$('#learning-list').innerHTML=learningListHTML();return;}
  if(el.dataset.learningStatus){const item=findLearning(state,el.dataset.learningStatus);if(item&&Object.hasOwn(STATUS,el.value)){item.status=el.value;item.manualStatus=true;item.updatedAt=now();item.evidence.push({at:now(),type:'manual',text:'我将掌握程度设为“'+STATUS[el.value]+'”。'});item.evidence=item.evidence.slice(-25);persist();render(true);toast('已更新，你确认的状态优先保留。');}return;}
  if(el.id==='backup-file'){
    const file=el.files?.[0];el.value='';if(!file)return;if(file.size>25*1024*1024){toast('备份超过 25 MB，请先缩小文件。',true);return;}
    try{const data=JSON.parse(await file.text());if(['yomu-update','yomu-news','yomu-replies'].includes(data?.format))exchangeConfirm(file,data);else importDialog(file,data);}catch(err){toast(err.message||'无法读取 JSON 文件。',true);}
  }
});
document.addEventListener('keydown',event=>{
  if(event.target?.id==='learning-page-input'&&event.key==='Enter'){event.preventDefault();ui.learningPage=Number(event.target.value)||1;$('#learning-list').innerHTML=learningListHTML();$('#learning-list').scrollIntoView({block:'start'});return;}
  if(event.target?.id==='chat-input'&&event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229&&(event.ctrlKey||event.metaKey||window.matchMedia?.('(pointer: fine)').matches)){
    event.preventDefault();if(!job&&event.target.value.trim())$('#chat-form').requestSubmit();return;
  }
  if(event.key==='Escape'&&ui.modal){saveEntryNotes();closeModal();return;}
  if(event.key==='Escape'&&ui.page==='reader'){setReaderMenuVisible(!ui.readerMenuVisible);return;}
  if(event.target instanceof Element&&event.target.matches('.token')&&['Enter',' '].includes(event.key)){event.preventDefault();event.target.click();return;}
  if(event.key==='Tab'&&ui.modal){
    const focusable=[...$('.modal').querySelectorAll('button:not(:disabled),input,textarea,select,a[href],[tabindex="0"]')].filter(x=>x.getClientRects().length);
    const first=focusable[0],last=focusable.at(-1);
    if(!first){event.preventDefault();return;}
    if(event.shiftKey&&(document.activeElement===first||document.activeElement===$('.modal'))){event.preventDefault();last.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  }
});
let selectionTimer;
document.addEventListener('selectionchange',()=>{clearTimeout(selectionTimer);selectionTimer=setTimeout(()=>{
  if(ui.modal||ui.page!=='reader'){return;}
  const selection=window.getSelection(),reader=$('#reader-content');
  if(!selection||selection.isCollapsed||!selection.rangeCount||!reader){ui.selection=null;$('#selection-bar').hidden=true;return;}
  const range=selection.getRangeAt(0);
  if(!reader.contains(range.startContainer)||!reader.contains(range.endContainer)){ui.selection=null;$('#selection-bar').hidden=true;return;}
  const fragment=range.cloneContents();fragment.querySelectorAll('rt,.sentence-bottom,.grammar-links').forEach(x=>x.remove());const text=fragment.textContent.trim().slice(0,2000);
  if(!text){$('#selection-bar').hidden=true;return;}
  const start=range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement;
  ui.selection={text,sid:start.closest('[data-sid]')?.dataset.sid||''};
  $('#selection-bar').innerHTML='<span>'+esc(text)+'</span><button data-action="selection-chat">'+icon('chat')+'提问</button><button data-action="speak-selection" aria-label="朗读选中内容">'+icon('volume')+'朗读</button>'+ (text.length<=80?'<a class="selection-dictionary" href="'+esc(dictionaryLinks(text)[0].url)+'" target="_blank" rel="noopener noreferrer">查词</a>':'')+'<button data-action="clear-selection" aria-label="取消选择">'+icon('close')+'</button>';$('#selection-bar').hidden=false;
},180);});
let lastInteraction=Date.now();
function trackActivity(force=false){
  const time=Date.now(),seconds=Math.min(30,Math.max(0,Math.floor((time-activityAt)/1000)));activityAt=time;
  if(!state||ui.page!=='reader'||(!force&&document.hidden)||time-lastInteraction>90000||!seconds)return;
  let item=state.history.activity.find(x=>x.id===activityId);if(!item){item={id:activityId,at:now(),seconds:0};state.history.activity.push(item);}item.seconds+=seconds;persist();
}
['pointerdown','keydown','scroll'].forEach(type=>document.addEventListener(type,()=>{lastInteraction=Date.now();},{passive:true}));
let positionTimer;
window.addEventListener('scroll',()=>{clearTimeout(positionTimer);positionTimer=setTimeout(()=>{
  rememberReadingPosition();
},600);},{passive:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden){rememberReadingPosition();saveOutputDraft();if(ui.page==='output')persist();trackActivity(true);}else activityAt=Date.now();});
window.addEventListener('hashchange',()=>{rememberReadingPosition();trackActivity();route();});
window.addEventListener('pagehide',()=>{rememberReadingPosition();saveOutputDraft();if(ui.page==='output')persist();trackActivity(true);if(db.mode==='local'&&state){try{localStorage.setItem(db.scope==='guest'?'yomu-reader-state-v1':'yomu-reader-state:'+db.scope,JSON.stringify(state));}catch{}}});
setInterval(()=>trackActivity(),10000);

async function boot(){
  const privateKeys=readPrivateKeys();
  const clean=document.documentElement.cloneNode(true);clean.querySelector('#yomu-private-keys')?.remove();clean.querySelector('#yomu-seed')?.remove();pristineHTML='<!doctype html>\n'+clean.outerHTML;
  let embedded=null;try{const el=$('#yomu-seed');if(el)embedded=sanitizeState(JSON.parse(el.textContent));}catch{ui.storageError='应用副本中的数据无法读取，请导入 JSON 备份。';}
  await db.open();let existing=null,savedExchange=null;try{const id=localStorage.getItem('yomu-active-profile-v1');if(/^github:\d+$/.test(id||''))db.scope=id;}catch{}
  try{const raw=await db.load();if(raw){existing=sanitizeState(raw);savedExchange=raw.exchange;}}catch{db.mode='memory';ui.storageError='无法读取已有本地数据。为避免覆盖，当前以临时模式打开；请导入可用备份。';}
  state=existing||embedded||freshState(true);
  restoreProviders(privateKeys);loadExchange(savedExchange);captureExchange(savedExchange?.rows?.length?undefined:existing||embedded?'unknown':'bootstrap');const restoredOutputDraft=restoreOutputDraft(),restoredReading=restoreReadingPosition();showStorageStatus();route();if(!existing||restoredOutputDraft||restoredReading)persist();restoreGithubConnection();
}
installReaderInteractions();
boot().catch(error=>{$('#main').innerHTML='<div class="empty-state"><h3>启动未完成</h3><p>'+esc(error.message)+'</p><p>请用 Chrome 重新打开文件，或导入备份恢复。</p></div>';});
