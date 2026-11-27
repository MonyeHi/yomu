function showModal(title,content,footer='',opts={}){
  if(!ui.modal)lastFocus=document.activeElement;
  if(ui.modal?.type==='chat'&&!opts.chat)rememberChatPosition();
  ui.modal={type:opts.type||'generic',...opts};
  $('#selection-bar').hidden=true;document.body.style.overflow='hidden';
  const header=opts.chat?'<div class="chat-title-wrap"><button class="icon-button history-toggle" data-action="toggle-history" aria-label="切换对话列表" aria-expanded="'+!!ui.historyOpen+'">'+icon('panel')+'</button><div><h2 id="dialog-title">'+esc(title)+'</h2><p class="chat-material-name">'+esc(getMaterial(ui.chat?.pid)?.title||'所有阅读对话')+'</p></div></div><div class="chat-header-actions"><button class="icon-button" data-action="new-chat" aria-label="新建对话" title="新建对话">'+icon('edit')+'</button><button class="icon-button" data-action="close-modal" aria-label="关闭窗口">'+icon('close')+'</button></div>':'<h2 id="dialog-title">'+esc(title)+'</h2><button class="icon-button" data-action="close-modal" aria-label="关闭窗口">'+icon('close')+'</button>';
  $('#modal-host').innerHTML='<div class="modal-backdrop"><section class="modal '+(opts.large?'large ':'')+(opts.chat?'chat-modal':'')+'" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1"><header class="modal-header">'+header+'</header><div class="modal-content '+(opts.chat?'chat-layout'+(ui.historyOpen?' show-history':''):'')+'">'+content+'</div>'+footer+'</section></div>';
  $('.modal').focus({preventScroll:true});
}
function closeModal(){if(ui.modal?.type==='chat')rememberChatPosition();saveChatDraft();ui.pendingSenseAssignment=null;ui.modal=null;$('#modal-host').innerHTML='';document.body.style.overflow='';ui.selection=null;$('#selection-bar').hidden=true;lastFocus?.focus?.({preventScroll:true});}
function modalFooter(buttons){return '<footer class="modal-footer">'+buttons+'</footer>';}
function confirmDialog(title,message,label,fn){ui.confirm=fn;showModal(title,message,modalFooter('<button class="button secondary" data-action="close-modal">取消</button><button class="button danger" data-action="confirm">'+label+'</button>'),{type:'confirm'});}
function isWorking(){if(!job)return false;toast('请先等待或取消当前 AI 任务。');return true;}
function newMaterialDialog(){
  showModal('给自己，添一页日语','<form id="new-material-form"><div class="field"><label for="material-title">短文标题 <span class="tiny-text">选填</span></label><input id="material-title" name="title" maxlength="160" placeholder="例如：雨の日の小さな楽しみ"></div><div class="field"><label for="material-text">粘贴日语原文</label><textarea class="material-text" id="material-text" name="text" maxlength="6000" required placeholder="ここに日本語の文章を貼り付けてください。"></textarea><div class="form-count"><span>建议每次 1,000 字以内，长文会分批分析</span><span id="material-count">0 / 6,000</span></div></div><label class="checkbox-row"><input type="checkbox" name="analyze" checked><span>保存后生成阅读讲解<small class="field-help" style="display:block">交给 Agent 生成读音、词义、译文和语法。</small></span></label><p class="field-help">无论 AI 是否成功，原文都会先保存。</p></form>',modalFooter('<button class="button secondary" data-action="close-modal">取消</button><button class="button" form="new-material-form" type="submit">'+icon('book')+'保存短文</button>'),{type:'new-material',large:true});
}
function materialOptions(id){const p=getMaterial(id);if(!p)return;
  showModal('管理这篇短文','<p class="review-intro" lang="ja" style="margin-bottom:17px">'+esc(p.title)+'</p><div class="more-options"><button data-action="review" data-id="'+esc(id)+'">'+icon('download')+'导出独立复习册</button><button data-action="rename-material" data-id="'+esc(id)+'">'+icon('edit')+'修改标题</button><button data-action="material-learning" data-id="'+esc(id)+'">'+icon('seed')+'查看这篇的词汇与语法</button><button class="danger" data-action="delete-material" data-id="'+esc(id)+'">'+icon('trash')+'删除文章及对话，保留学习档案</button></div>',modalFooter('<button class="button secondary" data-action="close-modal">完成</button>'),{type:'material-options'});
}
function deleteMaterialDialog(id){if(isWorking())return;const p=getMaterial(id);if(!p)return;
  confirmDialog('删除这篇阅读资料？','<p class="review-intro">将删除「'+esc(p.title)+'」的原文、文章注释、阅读位置和 '+p.chats.length+' 个对话。</p><div class="muted-box" style="margin-top:17px">会保留：学习档案中的词汇、语法、个人笔记、例句，以及累计阅读足迹。已导出的复习册不受影响。</div><div style="margin-top:15px"><button class="button secondary small" data-action="review" data-id="'+esc(id)+'">'+icon('download')+'先导出复习册</button></div>','删除文章及对话',()=>{deleteMaterials(state,[id]);persist();closeModal();if(ui.readerId===id)go('#library');else render(true);toast('文章及对话已删除，学习档案与累计足迹已保留。');});
}
function clearMaterialsDialog(){if(isWorking())return;
  if(!state.materials.length){toast('书架已经是空的。');return;}
  confirmDialog('清空书架，保留学习档案？','<p class="review-intro">将删除全部 '+state.materials.length+' 篇文章，以及它们的注释、进度和对话。</p><div class="muted-box" style="margin-top:17px">保留全部 '+state.learning.length+' 项学习条目、笔记、例句、累计足迹、阅读偏好和 AI 设置。</div><label class="checkbox-row delete-check"><input id="clear-confirm" type="checkbox"><span>我已导出需要保留的复习册或备份，确认清空书架。</span></label>','确认清空书架',()=>{if(!$('#clear-confirm')?.checked){toast('请先勾选确认清空书架。');return;}deleteMaterials(state,state.materials.map(x=>x.id));persist();closeModal();if(ui.page==='reader')go('#library');else render(true);toast('书架已清空，学习档案与累计足迹仍在。');});
}
function renameMaterialDialog(id){const p=getMaterial(id);if(!p)return;
  showModal('修改短文标题','<form id="rename-form" data-id="'+esc(id)+'"><div class="field"><label for="rename-title">标题</label><input id="rename-title" name="title" required maxlength="160" value="'+esc(p.title)+'"></div></form>',modalFooter('<button class="button secondary" data-action="material-options" data-id="'+esc(id)+'">返回</button><button class="button" type="submit" form="rename-form">保存标题</button>'),{type:'rename'});
}
function reviewDialog(id){const p=getMaterial(id);if(!p)return;const items=materialItems(state,p);
  showModal('把这一页，收进复习册','<p class="review-intro">「'+esc(p.title)+'」会生成一份排版固定、独立打开的 HTML 电子书。即使从书架删除这篇文章，也能保留这份复习资料。</p><div class="review-sections"><div>原文与中文译文<small>读音注释与句子顺序</small></div><div>阅读提示<small>AI 分析与句中讲解</small></div><div>词汇与语法<small>'+items.length+' 项条目、学习状态和个人笔记</small></div><div>阅读对话<small>'+p.chats.length+' 个对话，完整保留提问和回答</small></div></div>'+themePicker(Core.studyPrefs(state.settings.study).theme)+(!p.analysis?.completed?'<div class="notice amber">'+icon('info')+'<p>这篇尚未完成全部分析。复习册会收录现有内容，缺少的讲解会标注为未生成。</p></div>':'')+'<p class="field-help">不需要联网、不包含 API Key。学习状态是导出时的快照，复习册内的阅读不会修改主应用档案。</p>',modalFooter('<button class="button secondary" data-action="close-modal">返回</button><button class="button" data-action="download-review" data-id="'+esc(id)+'">'+icon('download')+'下载复习 HTML</button>'),{type:'review'});
}
function materialLearningDialog(id){const p=getMaterial(id);if(!p)return;ui.materialItems=materialItems(state,p);ui.materialItemsPid=id;
  showModal('这篇的词汇与语法',ui.materialItems.length?'<p class="tiny-text" style="margin-bottom:14px">点击条目查看讲解，标记自己的掌握程度。</p>'+ui.materialItems.map((x,i)=>'<button class="thread-button" style="margin-bottom:7px" data-action="material-entry" data-index="'+i+'"><span lang="ja">'+esc(x.lemma)+'</span> · '+esc(x.meaning)+'<small>'+(x.kind==='grammar'?'语法':esc(x.pos))+' · '+esc(STATUS[x.status]||'已遇见')+'</small></button>').join(''):'<div class="empty-state"><h3>这篇还没有学习注释</h3><p>完成 AI 分析后，词汇和语法会出现在这里。</p></div>',modalFooter('<button class="button secondary" data-action="close-modal">完成</button>'),{type:'material-learning',large:true});
}
function entryEvidenceHTML(item,links){
  const evidence=arr(item.evidence).slice().reverse();
  if(!evidence.length)return '';
  const labels={manual:'你确认',ai:'AI 建议',question:'本轮提问',output:'输出练习'};
  const rows=list=>'<ul class="evidence-list">'+list.map(e=>{
    const link=questionForEvidence(e,links),when=fmtDate(e.at)+' · '+(labels[e.type]||'阅读记录');
    if(link)return '<li><button class="evidence-question" data-action="open-question" data-pid="'+esc(link.pid)+'" data-thread="'+esc(link.chatId)+'" data-message="'+esc(link.messageId)+'"><span>'+esc(e.text)+'</span><small>'+when+' · <b>查看这轮对话</b></small></button></li>';
    const missing=e.type==='question'&&(e.text.startsWith('直接询问「')||e.text.startsWith('本轮提问：'));
    return '<li>'+esc(e.text)+'<small>'+when+(missing?' · 原对话无法定位':'')+'</small></li>';
  }).join('')+'</ul>';
  return '<section class="detail-section"><h3>学习依据</h3>'+rows(evidence.slice(0,4))+(evidence.length>4?'<details class="older-evidence"><summary>更早的依据（'+(evidence.length-4)+'）</summary>'+rows(evidence.slice(4))+'</details>':'')+'</section>';
}
function openEntryChat(){
  saveEntryNotes();
  const entry=ui.entry,link=entry?.chatLink,p=getMaterial(link?.pid||entry?.chatPid);
  if(!p)return;
  if(link){openChat(p,'','',link.chatId,null,link.messageId);return;}
  const item=currentEntryRecord(false)||entry.raw;
  let raw=entry.raw,sid=entry.sid;
  if(!sid&&item.id){
    for(const a of arr(p.analysis?.sentences)){
      const match=itemsForSentence(p,a.id).find(x=>findLearning(state,x)?.id===item.id);
      if(match){raw=match;sid=a.id;break;}
    }
  }
  const sent=p.sentences.find(x=>x.id===sid);
  openChat(p,raw.surface||item.lemma,sid,null,{...raw,...item,surface:raw.surface||item.lemma,
    learningId:item.id||raw.learningId,example:sent?.text||raw.example,translation:raw.translation});
}
function entryDialog(raw,context={}){
  const removed=isLearningSuppressed(state,raw)?learningRemoval(state,raw):null;if(removed){ui.removedEntry={raw:{...raw},context:{...context}};showModal('这个义项已移入回收站','<div class="word-display" lang="ja">'+esc(raw.lemma)+'</div><p class="meaning-text">'+esc(raw.meaning)+'</p><p class="field-help">原文注释仍可查看，此义项不会自动重新加入学习档案。恢复后可继续编辑、提问和复习。</p>',modalFooter('<button class="button secondary" data-action="close-modal">返回</button><button class="button" data-action="restore-entry-record" data-id="'+esc(removed.id)+'">恢复学习记录</button>'),{type:'removed-entry'});return;}
  const record=findLearning(state,context.id||raw);const item={status:'encountered',notes:'',examples:raw.example?[{ja:raw.example,zh:raw.translation||''}]:[],evidence:[],seenCount:0,askedCount:0,...raw,...record};
  if(raw.meaning&&!record?.manualDefinition)item.meaning=raw.meaning;
  ui.entry={raw:{...raw},pid:Object.hasOwn(context,'pid')?context.pid:ui.readerId,sid:context.sid||'',tokenIndex:context.tokenIndex??null,grammarIndex:context.grammarIndex??null,id:record?.id||null};
  const questions=entryChatQuestions(state,item);
  ui.entry.chatLink=questions.find(x=>(!ui.entry.pid||x.pid===ui.entry.pid)&&(!ui.entry.sid||x.sid===ui.entry.sid));
  ui.entry.chatPid=ui.entry.pid||arr(item.sources).slice().reverse().find(source=>getMaterial(source.id))?.id;
  const examples=arr(item.examples).slice(-3);
  showModal(item.kind==='grammar'?'看懂这个语法':'认识这个词语','<div class="word-display" lang="ja">'+esc(item.lemma)+'</div><div class="word-subtitle"><span>'+esc(item.reading)+'</span><span class="pill neutral">'+(item.kind==='grammar'?'语法':esc(item.pos||'词语'))+'</span>'+(item.jlpt?'<span class="pill">'+esc(item.jlpt)+'</span>':'')+(raw.surface&&raw.surface!==item.lemma?'<span>文中形式：'+esc(raw.surface)+'</span>':'')+'</div><p class="meaning-text">'+esc(item.meaning||'尚无讲解，可以向 AI 提问或手动编辑。')+'</p>'+(item.explanation?'<section class="detail-section"><h3>理解这一处</h3><p class="detail-explanation">'+esc(item.explanation)+'</p></section>':'')+(examples.length?'<section class="detail-section"><h3>在句子里理解</h3>'+examples.map(e=>'<div class="example-box" lang="ja">'+esc(e.ja)+'<small lang="zh-CN">'+esc(e.zh)+'</small></div>').join('')+'</section>':'')+'<section class="detail-section"><h3>我的掌握程度</h3><div class="status-options">'+Object.entries(STATUS).map(([v,l])=>'<button class="status-option '+(item.status===v?'active':'')+'" data-action="entry-status" data-value="'+v+'">'+l+'</button>').join('')+'</div><p class="locked-hint">'+icon('shield')+(item.manualStatus?'你确认的状态优先，AI 不会覆盖。':'阅读次数与掌握程度分别记录，由你确认是否掌握。')+'</p></section><section class="detail-section"><h3>我的笔记</h3><textarea id="entry-notes" class="learning-search" rows="3" maxlength="100000" placeholder="用自己的话写下理解…">'+esc(item.notes)+'</textarea><p class="tiny-text">修改后自动保存，也会收录到这篇的复习册。</p></section>'+entryEvidenceHTML(item,questions)+'<div class="counts-breakdown">读到 '+item.seenCount+' 次 · 涉及提问 '+item.askedCount+' 次'+(item.sources?.length?' · 来自 '+item.sources.length+' 篇文章':'')+'</div>',modalFooter('<button class="button secondary" data-action="edit-entry">'+icon('edit')+'编辑</button>'+((ui.entry.chatLink||ui.entry.chatPid)?'<button class="button" data-action="entry-chat">'+icon('chat')+(ui.entry.chatLink?'继续对话':'问问 AI')+'</button>':'<button class="button" data-action="close-modal">完成</button>')),{type:'entry'});
  mountEntryResources(item,raw);
  mountEntryLearning(item);
  $('.counts-breakdown')?.insertAdjacentHTML('afterend','<p class="field-help encounter-rule">遇见按已读句子去重：同一义项在同一句中计 1 次。分析、聊天例句和闪卡复习不会增加这个次数。</p>');
  mountEntryV15(item);
  mountEntryOutput(item);
}
function currentEntryRecord(create=false){if(!ui.entry)return null;let item=findLearning(state,ui.entry.id||ui.entry.raw);if(!item&&create){item=upsertLearning(state,ui.entry.raw,{material:getMaterial(ui.entry.pid)});if(item)ui.entry.id=item.id;}return item;}
function saveEntryNotes(){if(!ui.entry||!$('#entry-notes'))return;const notes=$('#entry-notes').value;const existing=currentEntryRecord(false);if(!existing&&!notes.trim())return;const item=currentEntryRecord(true);if(item){item.notes=notes;item.updatedAt=now();persist();}}
function setEntryStatus(value){if(!Object.hasOwn(STATUS,value))return;saveEntryNotes();const item=currentEntryRecord(true);if(!item)return;item.status=value;item.manualStatus=true;item.updatedAt=now();item.evidence.push({at:now(),type:'manual',text:'我将掌握程度设为“'+STATUS[value]+'”。'});item.evidence=item.evidence.slice(-25);persist();const entry=ui.entry;render(true);entryDialog(entry.raw,entry);}
function editEntryDialog(add=false,anotherSense=false){
  saveEntryNotes();const record=add||anotherSense?null:currentEntryRecord(false);const raw=add?{kind:'vocabulary',lemma:'',reading:'',pos:'名词',meaning:'',explanation:'',notes:''}:{...ui.entry?.raw,...record};
  if(add)ui.entry={raw,pid:null,sid:'',id:null};
  if(anotherSense){const source={...ui.entry.raw,...record};Object.assign(raw,{kind:'vocabulary',lemma:source.lemma,reading:source.reading,pos:source.pos,sense:'',meaning:'',explanation:'',notes:'',status:'learning'});ui.entry={raw,pid:ui.entry.pid,sid:ui.entry.sid,id:null};}
  showModal(anotherSense?'添加同词的另一义项':add?'添加学习条目':'编辑学习条目','<form id="entry-form"><div class="field-row"><div class="field"><label for="entry-kind">类型</label><select id="entry-kind" name="kind"><option value="vocabulary"'+(raw.kind!=='grammar'?' selected':'')+'>词汇 / 表达</option><option value="grammar"'+(raw.kind==='grammar'?' selected':'')+'>语法</option></select></div><div class="field"><label for="entry-pos">词性</label><input id="entry-pos" name="pos" value="'+esc(raw.pos||'')+'" maxlength="30" placeholder="如：动词、名词"></div></div><div class="field-row"><div class="field"><label for="entry-lemma">辞书形 / 语法形式</label><input id="entry-lemma" name="lemma" value="'+esc(raw.lemma)+'" required maxlength="120" lang="ja"></div><div class="field"><label for="entry-reading">读音</label><input id="entry-reading" name="reading" value="'+esc(raw.reading)+'" maxlength="120" lang="ja"></div></div>'+entryMetadataFieldsHTML(raw)+'<div class="field"><label for="entry-sense">义项名称（词汇必填）</label><input id="entry-sense" name="sense" maxlength="160" value="'+esc(raw.sense||raw.meaning||'')+'" placeholder="如：拨打电话；不要把多个意思合在一起"><p class="field-help">同词不同意思各建一条；活用和中文近义表达沿用原义项。语法条目可留空。</p></div><div class="field"><label for="entry-meaning">这个义项的具体含义</label><input id="entry-meaning" name="meaning" value="'+esc(raw.meaning)+'" maxlength="1000"></div><div class="field"><label for="entry-explanation">理解与说明</label><textarea id="entry-explanation" name="explanation" rows="3" maxlength="3000">'+esc(raw.explanation||'')+'</textarea></div><div class="field"><label for="entry-status-edit">掌握程度</label><select id="entry-status-edit" name="status">'+Object.entries(STATUS).map(([v,l])=>'<option value="'+v+'"'+((raw.status||'learning')===v?' selected':'')+'>'+l+'</option>').join('')+'</select></div><div class="field"><label for="entry-notes-edit">个人笔记</label><textarea id="entry-notes-edit" name="notes" rows="3" maxlength="100000">'+esc(raw.notes||'')+'</textarea></div><p class="field-help">你编辑的含义与说明优先保留，AI 不会覆盖它们。</p></form>',modalFooter((record?'<button class="button danger-ghost" data-action="delete-entry" data-id="'+esc(record.id)+'">'+icon('trash')+'删除</button>':'')+'<button class="button secondary" data-action="close-modal">取消</button><button class="button" type="submit" form="entry-form">保存条目</button>'),{type:'edit-entry'});
}
/* CHAT_WORKSPACE */
function dataTools(){showModal('管理你的阅读空间','<div class="more-options"><button data-action="exchange-import">'+icon('upload')+'导入新闻或学习更新</button><button data-action="exchange-open">'+icon('link')+'GitHub 档案同步</button><button data-action="record-cleaner">'+icon('seed')+'记录清理与回收站</button><button data-action="backup">'+icon('download')+'导出完整 JSON 备份</button><button data-action="import">'+icon('upload')+'导入并合并备份</button><button data-action="export-app">'+icon('book')+'导出含进度的应用副本</button><button data-action="restore-demo">'+icon('book')+'添加内置离线示例</button><button class="danger" data-action="clear-materials">'+icon('trash')+'清空书架，保留学习档案</button></div><p class="field-help" style="margin-top:17px">单篇复习册请从文章右上角或“读完”后导出。</p>',modalFooter('<button class="button secondary" data-action="close-modal">完成</button>'),{type:'data-tools'});}
function safeFilename(value){return String(value).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim().slice(0,80)||'yomu';}
function downloadFile(name,content,mime){
  const blob=new Blob([content],{type:mime});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.style.display='none';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function exportBackup(){saveEntryNotes();downloadFile('yomu-backup-'+dateKey(new Date())+'.json',JSON.stringify(backupObject(state),null,2),'application/json;charset=utf-8');toast('已生成完整备份，不包含 API Key。');}
let pristineHTML='';
function exportApp(){
  saveEntryNotes();
  const seed=JSON.stringify(backupObject(state)).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  const html=pristineHTML.replace('</head>','<script id="yomu-seed" type="application/json">'+seed+'<\/script></head>');
  downloadFile('yomu-reader-with-data-'+dateKey(new Date())+'.html',html,'text/html;charset=utf-8');toast('已生成包含当前进度的应用副本，不包含 API Key。');
}
function importDialog(file,parsed){
  if(isWorking())return;
  let incoming;try{incoming=sanitizeState(parsed);}catch(error){toast(error.message,true);return;}
  ui.importState=incoming;
  showModal('导入并合并备份','<p class="review-intro">'+esc(file.name)+' 包含：</p><div class="data-stats"><div><strong>'+incoming.materials.length+'</strong>篇文章</div><div><strong>'+incoming.learning.length+'</strong>个学习条目</div><div><strong>'+incoming.history.sentences.length+'</strong>句累计阅读</div></div><div class="muted-box">将与当前数据合并。相同文章保留较新的版本，重复的阅读记录不会再次累计；你手动确认的学习状态优先保留。当前 API 地址与密钥保持不变。</div><label class="checkbox-row" style="margin-top:18px"><input id="restore-preferences" type="checkbox"><span>同时恢复备份中的阅读偏好、显示设置、提示词、上下文配置和密码本</span></label>',modalFooter('<button class="button secondary" data-action="close-modal">取消</button><button class="button" data-action="confirm-import">'+icon('upload')+'合并导入</button>'),{type:'import'});
}

function updateJob(detail=''){
  if(!job){$('#job-bar').hidden=true;return;}
  if(detail)job.detail=detail;
  if(job.kind==='chat'){$('#job-bar').hidden=true;refreshChatThinking();return;}
  if(job.kind?.startsWith('output-')){$('#job-bar').hidden=true;refreshOutputThinking();return;}
  if(job.kind==='organize'){$('#job-bar').hidden=true;if($('#organize-status'))$('#organize-status').textContent=job.detail||job.label;return;}
  $('#job-bar').hidden=false;$('#job-bar').innerHTML='<span class="spinner"></span><span>'+esc(job.label)+'<small>'+esc(job.detail||'原文已保存，请稍候…')+'</small></span><button data-action="cancel-job">取消</button>';
}
async function analyzeMaterial(id,force=false,{sentenceIds=null}={}){
  const p=getMaterial(id);if(!p)return;
  const requests=Core.askAnalysis(state,p,sentenceIds,force||p.analysis?.completed);
  if(ui.modal)closeModal();await handoff(requests);
}
async function sendChat(question,retryId=null){
  if(!ui.chat)return;
  const p=getMaterial(ui.chat.pid),thread=ui.chat.thread;
  if(!p||!question.trim())return;
  const request=Core.askChat(state,p,thread,question,retryId);
  await persist();refreshChat(request.meta.mid);showHandoffToast();
}

/* LEARNING_UI */
/* READER_RECORD_UI */

/* OUTPUT_UI */
/* RECORD_HEALTH_UI */
/* V15_UI */
/* UI_EVENTS */
