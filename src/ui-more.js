function showModal(title,content,footer='',opts={}){
  disposeBoardPlayer();
  if(!ui.modal)lastFocus=document.activeElement;
  if(ui.modal?.type==='chat'&&!opts.chat)rememberChatPosition();
  ui.modal={type:opts.type||'generic',...opts};
  $('#selection-bar').hidden=true;document.body.style.overflow='hidden';
  const header=opts.chat?'<div class="chat-title-wrap"><button class="icon-button history-toggle" data-action="toggle-history" aria-label="切换对话列表" aria-expanded="'+!!ui.historyOpen+'">'+icon('panel')+'</button><div><h2 id="dialog-title">'+esc(title)+'</h2><p class="chat-material-name">'+esc(getMaterial(ui.chat?.pid)?.title||'所有阅读对话')+'</p></div></div><div class="chat-header-actions"><button class="icon-button" data-action="new-chat" aria-label="新建对话" title="新建对话">'+icon('edit')+'</button><button class="icon-button" data-action="close-modal" aria-label="关闭窗口">'+icon('close')+'</button></div>':'<h2 id="dialog-title">'+esc(title)+'</h2><button class="icon-button" data-action="close-modal" aria-label="关闭窗口">'+icon('close')+'</button>';
  $('#modal-host').innerHTML='<div class="modal-backdrop"><section class="modal '+(opts.large?'large ':'')+(opts.chat?'chat-modal':'')+'" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1"><header class="modal-header">'+header+'</header><div class="modal-content '+(opts.chat?'chat-layout'+(ui.historyOpen?' show-history':''):'')+'">'+content+'</div>'+footer+'</section></div>';
  $('.modal').focus({preventScroll:true});
}
function closeModal(){disposeBoardPlayer();if(ui.modal?.type==='chat')rememberChatPosition();saveChatDraft();ui.pendingSenseAssignment=null;ui.modal=null;$('#modal-host').innerHTML='';document.body.style.overflow='';ui.selection=null;$('#selection-bar').hidden=true;lastFocus?.focus?.({preventScroll:true});}
function modalFooter(buttons){return '<footer class="modal-footer">'+buttons+'</footer>';}
function confirmDialog(title,message,label,fn){ui.confirm=fn;showModal(title,message,modalFooter('<button class="button secondary" data-action="close-modal">取消</button><button class="button danger" data-action="confirm">'+label+'</button>'),{type:'confirm'});}
function isWorking(){if(!job)return false;toast('请先等待或取消当前 AI 任务。');return true;}
function newMaterialDialog(){
  showModal('给自己，添一页日语','<form id="new-material-form"><div class="field"><label for="material-title">短文标题 <span class="tiny-text">选填</span></label><input id="material-title" name="title" maxlength="160" placeholder="例如：雨の日の小さな楽しみ"></div><div class="field"><label for="material-text">粘贴日语原文</label><textarea class="material-text" id="material-text" name="text" maxlength="6000" required placeholder="ここに日本語の文章を貼り付けてください。"></textarea><div class="form-count"><span>建议每次 1,000 字以内，长文会分批分析</span><span id="material-count">0 / 6,000</span></div></div><label class="checkbox-row"><input type="checkbox" name="analyze"'+(sessionKey?' checked':'')+'><span>保存后生成阅读讲解<small class="field-help" style="display:block">'+(sessionKey?'结合你的学习档案生成读音、词义、译文和语法。':'还没有填写 API Key。你可以先保存原文，稍后再分析。')+'</small></span></label><p class="field-help">无论 AI 是否成功，原文都会先保存。</p></form>',modalFooter('<button class="button secondary" data-action="close-modal">取消</button><button class="button" form="new-material-form" type="submit">'+icon('book')+'保存短文</button>'),{type:'new-material',large:true});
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
  showModal('这篇的词汇与形式条目',ui.materialItems.length?'<p class="tiny-text" style="margin-bottom:14px">点击条目查看讲解，标记自己的掌握程度。</p>'+ui.materialItems.map((x,i)=>'<button class="thread-button" style="margin-bottom:7px" data-action="material-entry" data-index="'+i+'"><span lang="ja">'+esc(displayForm(x.lemma))+'</span> · '+esc(x.meaning)+'<small>'+(isFormKind(x.kind)?KIND_LABELS[x.kind]:esc(x.pos))+' · '+esc(STATUS[x.status]||'已遇见')+'</small></button>').join(''):'<div class="empty-state"><h3>这篇还没有学习注释</h3><p>完成 AI 分析后，词汇和语法会出现在这里。</p></div>',modalFooter('<button class="button secondary" data-action="close-modal">完成</button>'),{type:'material-learning',large:true});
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
  const removed=isLearningSuppressed(state,raw)?learningRemoval(state,raw):null;if(removed){ui.removedEntry={raw:{...raw},context:{...context}};showModal('这个义项已移入回收站','<div class="word-display" lang="ja">'+esc(displayForm(raw.lemma))+'</div><p class="meaning-text">'+esc(raw.meaning)+'</p><p class="field-help">原文注释仍可查看，此义项不会自动重新加入学习档案。恢复后可继续编辑、提问和复习。</p>',modalFooter('<button class="button secondary" data-action="close-modal">返回</button><button class="button" data-action="restore-entry-record" data-id="'+esc(removed.id)+'">恢复学习记录</button>'),{type:'removed-entry'});return;}
  const record=findLearning(state,context.id||raw);const item={status:'encountered',notes:'',examples:raw.example?[{ja:raw.example,zh:raw.translation||''}]:[],evidence:[],seenCount:0,askedCount:0,...raw,...record};
  if(raw.meaning&&!record?.manualDefinition)item.meaning=raw.meaning;
  ui.entry={raw:{...raw},pid:Object.hasOwn(context,'pid')?context.pid:ui.readerId,sid:context.sid||'',tokenIndex:context.tokenIndex??null,grammarIndex:context.grammarIndex??null,id:record?.id||null};
  const questions=entryChatQuestions(state,item);
  ui.entry.chatLink=questions.find(x=>(!ui.entry.pid||x.pid===ui.entry.pid)&&(!ui.entry.sid||x.sid===ui.entry.sid));
  ui.entry.chatPid=ui.entry.pid||arr(item.sources).slice().reverse().find(source=>getMaterial(source.id))?.id;
  const examples=arr(item.examples).slice(-3);
  const auditNote=raw.auditPending?'<p class="field-help">这条语法不在图谱白名单内（未带候选 UID、未复用已确认条目），已放进待终审队列，未建档；讲解照常可看，在学习档案页逐条确认后才建档。</p>':'';
  showModal(isFormKind(item.kind)?'看懂这个'+KIND_LABELS[item.kind]:'认识这个词语','<div class="word-display" lang="ja">'+esc(displayForm(item.lemma))+'</div><div class="word-subtitle"><span>'+esc(item.reading)+'</span><span class="pill neutral">'+(isFormKind(item.kind)?KIND_LABELS[item.kind]+(item.function?' · '+esc(item.function):'')+(item.connection?' · 接续 '+esc(displayConnection(item.connection)):''):esc(item.pos||'词语'))+'</span>'+(item.jlpt?'<span class="pill">'+esc(item.jlpt)+'</span>':'')+(raw.surface&&raw.surface!==item.lemma?'<span>文中形式：'+esc(raw.surface)+'</span>':'')+'</div><p class="meaning-text">'+esc(item.meaning||'尚无讲解，可以向 AI 提问或手动编辑。')+'</p>'+auditNote+(item.explanation?'<section class="detail-section"><h3>理解这一处</h3><p class="detail-explanation">'+esc(item.explanation)+'</p></section>':'')+(examples.length?'<section class="detail-section"><h3>在句子里理解</h3>'+examples.map(e=>'<div class="example-box" lang="ja">'+esc(e.ja)+'<small lang="zh-CN">'+esc(e.zh)+'</small></div>').join('')+'</section>':'')+'<section class="detail-section"><h3>我的掌握程度</h3><div class="status-options">'+Object.entries(STATUS).map(([v,l])=>'<button class="status-option '+(item.status===v?'active':'')+'" data-action="entry-status" data-value="'+v+'">'+l+'</button>').join('')+'</div><p class="locked-hint">'+icon('shield')+(item.manualStatus?'你确认的状态优先，AI 不会覆盖。':'阅读次数与掌握程度分别记录，由你确认是否掌握。')+'</p></section><section class="detail-section"><h3>我的笔记</h3><textarea id="entry-notes" class="learning-search" rows="3" maxlength="100000" placeholder="用自己的话写下理解…">'+esc(item.notes)+'</textarea><p class="tiny-text">修改后自动保存，也会收录到这篇的复习册。</p></section>'+entryEvidenceHTML(item,questions)+'<div class="counts-breakdown">读到 '+item.seenCount+' 次 · 涉及提问 '+item.askedCount+' 次'+(item.sources?.length?' · 来自 '+item.sources.length+' 篇文章':'')+'</div>',modalFooter('<button class="button secondary" data-action="edit-entry">'+icon('edit')+'编辑</button>'+((ui.entry.chatLink||ui.entry.chatPid)?'<button class="button" data-action="entry-chat">'+icon('chat')+(ui.entry.chatLink?'继续对话':'问问 AI')+'</button>':'<button class="button" data-action="close-modal">完成</button>')),{type:'entry'});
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
  showModal(anotherSense?'添加同词的另一义项':add?'添加学习条目':'编辑学习条目','<form id="entry-form"><div class="field-row"><div class="field"><label for="entry-kind">类型</label><select id="entry-kind" name="kind">'+Object.entries(KIND_LABELS).map(([v,l])=>'<option value="'+v+'"'+(raw.kind===v?' selected':'')+'>'+l+'</option>').join('')+'</select></div><div class="field"><label for="entry-pos">词性</label><input id="entry-pos" name="pos" value="'+esc(raw.pos||'')+'" maxlength="30" placeholder="如：动词、名词"></div></div><div class="field-row"><div class="field"><label for="entry-lemma">辞书形 / 规范形</label><input id="entry-lemma" name="lemma" value="'+esc(raw.lemma)+'" required maxlength="120" lang="ja"></div><div class="field"><label for="entry-reading">读音</label><input id="entry-reading" name="reading" value="'+esc(raw.reading)+'" maxlength="120" lang="ja"></div></div>'+entryMetadataFieldsHTML(raw)+'<div class="field"><label for="entry-sense">义项名称（词汇必填）</label><input id="entry-sense" name="sense" maxlength="160" value="'+esc(raw.sense||raw.meaning||'')+'" placeholder="如：拨打电话；不要把多个意思合在一起"><p class="field-help">同词不同意思各建一条；活用和中文近义表达沿用原义项。语法/搭配/句型/表达条目可留空，形式写规范形（如〜ている、写真を撮る、〈NOUN1〉は〈NOUN2〉です、〈NUM〉本），严禁括注；同形多功能填下方 function。</p></div><div class="field"><label for="entry-meaning">这个义项的具体含义</label><input id="entry-meaning" name="meaning" value="'+esc(raw.meaning)+'" maxlength="1000"></div><div class="field"><label for="entry-explanation">理解与说明</label><textarea id="entry-explanation" name="explanation" rows="3" maxlength="3000">'+esc(raw.explanation||'')+'</textarea></div><div class="field"><label for="entry-status-edit">掌握程度</label><select id="entry-status-edit" name="status">'+Object.entries(STATUS).map(([v,l])=>'<option value="'+v+'"'+((raw.status||'learning')===v?' selected':'')+'>'+l+'</option>').join('')+'</select></div><div class="field"><label for="entry-notes-edit">个人笔记</label><textarea id="entry-notes-edit" name="notes" rows="3" maxlength="100000">'+esc(raw.notes||'')+'</textarea></div><p class="field-help">你编辑的含义与说明优先保留，AI 不会覆盖它们。</p></form>',modalFooter((record?'<button class="button danger-ghost" data-action="delete-entry" data-id="'+esc(record.id)+'">'+icon('trash')+'删除</button>':'')+'<button class="button secondary" data-action="close-modal">取消</button><button class="button" type="submit" form="entry-form">保存条目</button>'),{type:'edit-entry'});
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
  if(job.kind==='decision-test'){$('#job-bar').hidden=true;return;}
  if(job.kind==='chat'){$('#job-bar').hidden=true;refreshChatThinking();return;}
  if(job.kind?.startsWith('output-')){$('#job-bar').hidden=true;refreshOutputThinking();return;}
  if(job.kind==='organize'){$('#job-bar').hidden=true;if($('#organize-status'))$('#organize-status').textContent=job.detail||job.label;return;}
  $('#job-bar').hidden=false;$('#job-bar').innerHTML='<span class="spinner"></span><span>'+esc(job.label)+'<small>'+esc(job.detail||'原文已保存，请稍候…')+'</small></span><button data-action="cancel-job">取消</button>';
}
async function runTask(label,fn,options={}){
  if(isWorking())return;
  if(!sessionKey){toast('请先在 AI 工作台填写并保存 API Key。',true);return;}
  ui.lastError='';
  job={label,detail:'',kind:options.kind||'task',chatId:options.chatId||'',outputTaskId:options.outputTaskId||'',attempt:1,maxAttempts:3,controller:new AbortController(),config:{...state.settings,decision:{...state.settings.decision},context:{...state.settings.context},prompts:{...state.settings.prompts}},key:sessionKey,decisionKey:decisionSessionKey};updateJob();refreshChat();if(job.kind.startsWith('output-'))render(true);
  try{await fn(job.controller.signal);}
  catch(error){if(error.name==='AbortError')toast('AI 任务已取消，已完成的内容已保留。');else{ui.lastError=str(error.message,1500);if(job?.kind!=='chat')toast(ui.lastError,true);}}
  finally{job=null;updateJob();persist();if(ui.page!=='settings')render(true);refreshChat();if(ui.modal?.type==='encoding')encodingDialog(null);}
}
function endpoint(base){let url;try{url=new URL(base);}catch{throw requestError('请填写有效的 API 地址。',{retryable:false});}if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw requestError('API 地址应使用 HTTPS（本机 localhost 除外）。',{retryable:false});if(url.username||url.password||url.search||url.hash)throw requestError('API 地址不要包含账号、查询参数或锚点。',{retryable:false});return url.href.replace(/\/+$/,'').replace(/\/chat\/completions$/,'')+'/chat/completions';}
async function callAI(messages,{json=false,enforceJSON=json,maxTokens=3000,signal,clientConfig}={}){
  const cfg=clientConfig?.config||job?.config||state.settings,key=clientConfig?.key||job?.key||sessionKey;const local=new AbortController();let timeout=false;
  const abort=()=>local.abort();if(signal?.aborted)local.abort();else signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(()=>{timeout=true;local.abort();},120000);
  try{
    const body={model:cfg.model,messages,stream:false,max_tokens:maxTokens,thinking:{type:'disabled'}};
    if(enforceJSON)body.response_format={type:'json_object'};
    const url=endpoint(cfg.apiBase);
    if(key===packagedDeepSeek&&new URL(url).origin!=='https://api.deepseek.com')throw requestError('个人版内置密钥仅用于 DeepSeek 官方地址。',{retryable:false});
    const response=await fetch(url,{method:'POST',mode:'cors',redirect:'error',referrerPolicy:'no-referrer',credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json','Authorization':'Bearer '+key},body:JSON.stringify(body),signal:local.signal});
    if(!response.ok){const code=response.status;let message='';try{const data=await response.json();message=str(data.error?.message||data.message,200);}catch{}
      message=message.replaceAll(key,'[密钥已隐藏]');
      throw requestError(({401:'密钥无效或未获授权，请检查 API Key。',402:'API 余额不足，请检查 DeepSeek 账户。',429:'请求过于频繁，请稍后重试。',400:'请求参数或模型名称不被支持，请检查 AI 设置。',404:'API 地址或模型不存在，请检查 AI 设置。'}[code]||'API 返回错误 '+code+'。')+(message?' '+message:''),{status:code,retryable:code===408||code===429||code>=500,retryAfter:retrySeconds(response.headers?.get?.('Retry-After'))});}
    const data=await response.json();state.history.api.push({id:uid(),at:now(),input:num(data.usage?.prompt_tokens),output:num(data.usage?.completion_tokens)});
    const choice=data.choices?.[0],message=choice?.message;
    if(choice?.finish_reason==='content_filter'||message?.refusal)throw requestError('模型未能回答这个问题，可以换个问法。',{retryable:false});
    const content=Array.isArray(message?.content)?message.content.filter(part=>part?.type==='text'&&typeof part.text==='string').map(part=>part.text).join(''):message?.content;
    if(choice?.finish_reason==='length')throw Object.assign(new Error('AI 输出已达长度限制，回复不完整。'),{code:'truncated-content'});
    if(typeof content!=='string'||!content.trim())throw Object.assign(new Error('AI 返回了空内容。'),{code:'empty-content'});
    if(!json)return content;
    const cleaned=content.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
    try{return JSON.parse(cleaned);}catch{throw Object.assign(new Error('AI 返回的 JSON 无法解析，原文与已有数据未被覆盖。请重试。'),{code:'invalid-json'});}
  }catch(error){if(timeout)throw requestError('AI 响应超时。已保存原文与完成的部分，可以稍后继续。');if(error.name==='AbortError')throw error;if(error instanceof TypeError)throw requestError('无法连接 API。请检查网络、API 地址及浏览器跨域限制；本地内容已保留。');throw error;}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
const {ANALYSIS_SCHEMA, ANSWER_SCHEMA, LEARNING_SCHEMA, OUTPUT_TASK_SCHEMA, OUTPUT_REVIEW_SCHEMA, OUTPUT_VARIANT_RULES}=yomuSpecs();
async function analyzeMaterial(id,force=false,{sentenceIds=null}={}){
  const p=getMaterial(id);if(!p||isWorking())return;
  if(!force&&!sentenceIds&&p.analysis?.completed){confirmDialog('重新分析这篇短文？','<p class="review-intro">将重新请求 AI 生成注释与译文。你的个人笔记、已读进度和手动确认的学习状态仍会保留。</p>','重新分析',()=>{closeModal();analyzeMaterial(id,true);});return;}
  if(ui.modal)closeModal();
  const preservedSummary=sentenceIds?(p.analysis?.summary||''):null;
  await runTask('正在生成阅读讲解',async signal=>{
    const pending=meaningful(p).filter(x=>(!sentenceIds||sentenceIds.includes(x.id))&&(force||!sentenceSupportComplete(x,p.analysis?.sentences.find(a=>a.id===x.id)))),groups=[];let group=[],size=0;
    for(const sentence of pending){if(group.length&&(size+sentence.text.length>320||group.length>=4)){groups.push(group);group=[];size=0;}group.push(sentence);size+=sentence.text.length;}if(group.length)groups.push(group);
    const failures=[];p.analysisError='';
    let graphRows=null;
    if(graphToken()&&job.config.context.weakWords>0)graphRows=await graphRecommendRowsOrNull(signal);
    for(let i=0;i<groups.length;i++){
      // Per-batch graph lookup: candidates cover this batch's words only
      // (cap 500, budget-trimmed), grammar candidates are the fuzzy-hit
      // subset of the 595 graph points for these sentences.
      let graphCandidates=null,grammarCandidates=null;
      if(graphToken()){try{updateJob('查询图谱词表与语法候选');const batchText=groups[i].map(x=>x.text).join('');
        graphCandidates=await graphCandidatesForText(batchText,signal);
        grammarCandidates=await graphGrammarCandidatesForText(batchText,signal);
      }catch(error){if(signal.aborted)throw error;graphCandidates=null;grammarCandidates=null;toast('图谱查询失败，本次按原流程生成：'+error.message,true);}}
      const result=await analyzeBatch(state,p,groups[i].map(x=>x.id),{config:job.config.context,signal,requireRuby:true,graphCandidates,grammarCandidates,graphRows,save:async()=>{if(preservedSummary!==null&&p.analysis)p.analysis.summary=preservedSummary;await persist();if(ui.page==='reader'&&ui.readerId===id)render(true);},
        onProgress:({attempt,pending,context})=>updateJob('第 '+(i+1)+' / '+groups.length+' 批 · '+pending.length+' 句 · '+(attempt===1?'分析中':'仅重试未完成句子 '+attempt+' / 3')+' · 学习档案 '+context.counts.related+' 项'+(context.counts.weakWords?' + 复现 '+context.counts.weakWords+' 项':'')),
        request:({sentences,learningContext,feedback,attempt,signal})=>callAI([{role:'system',content:job.config.prompts.analysis+'\n阅读偏好：'+JSON.stringify(state.profile)+'\n'+ANALYSIS_SCHEMA+'\n'+Core.BOARD_RULES+' 将 board 放在每个 sentences 元素中。'+(graphCandidates?'\nUID 锁：user 数据中的 graph_context 是图谱检索到的义项候选（rows 列为 surface/lemma/readings/forms/senses[uid,gloss,pos]，surface 可能是活用形如読んで，lemma 是辞书形）。tokens 中 lemma 或 surface 与候选 lemma/surface/forms 相同的词，从该候选 senses 里选本句义项，把 uid 原样写进 graph_uid，并填 graph_confidence（high 确定／low 拿不准）与 graph_reason（一句选义理由）；不得编造、改写或借用其他词的 UID，释义本身不得改动，只能 minimal 改编讲解。拿不准也先选最接近的一个标 low，不要留空——应用默认接受你的选择不阻塞阅读，低置信会标为待回顾由用户事后确认或替换。候选里没有的词 graph_uid、graph_confidence、graph_reason 都留空，不要新建义项。':'')
        +(grammarCandidates?'\n语法白名单：grammar_context 是图谱 595 条语法经触发式 fuzzy 筛选后与本批原文可能相关的子集（rows 列为 uid/form/label/level/meaning/matchScore/matchMethod，召回宽松、含不相关候选，请逐条核对本句是否真用该语法）。kind=grammar 的条目只能：复用 learning_context related 已确认条目的 learning_ref 与原 form；或从 grammar_context 选真正匹配的一条，把 uid 原样写进 graph_uid 且 form 与候选 form 一致。匹配不上就不要返回该语法项、更不许发明新语法 form；确需讲解的新语法可返回但 graph_uid 填 none，应用会放进 audit 待用户终审、不建档。每句 grammar 1–3 项、最多 4 项，同 form+function 只一次。':'')},{role:'user',content:JSON.stringify({title:p.title,sentences:sentences.map(({id,text})=>({id,text})),learning_context:learningContext.counts.related||learningContext.counts.weakWords?learningContext.data:undefined,...(graphCandidates?{graph_context:Core.compactGraphContext(graphCandidates)}:{}),...(grammarCandidates?{grammar_context:Core.compactGrammarContext(grammarCandidates)}:{}),...(feedback.length?{repair_feedback:feedback}:{})})}],{json:true,maxTokens:16000,signal})});
      failures.push(...result.errors);
    }
    if(failures.length){p.analysisError='有 '+failures.length+' 句尝试 3 次后仍未完成；原文和已保存注释保留。'+failures.slice(0,3).map(x=>'［'+x.id+'］'+x.message).join(' ');await persist();throw new Error(p.analysisError);}
    p.analysisError='';await persist();toast('阅读讲解已保存，可以离线查看。');
  });
  if(ui.lastError){p.analysisError=ui.lastError;await persist();if(ui.readerId===id)render(true);}
}

async function sendChat(question,retryId=null){
  if(!ui.chat||isWorking())return;if(!sessionKey){toast('请先在 AI 工作台填写并保存 API Key。',true);return;}
  const q=question.trim();if(!q)return;const p=getMaterial(ui.chat.pid),c=ui.chat.thread;if(!p)return;
  let user=retryId?c.messages.find(x=>x.id===retryId&&x.role==='user'):null;
  if(retryId&&(!user||c.messages[c.messages.indexOf(user)+1]?.role==='assistant'))return;
  if(!p.chats.some(x=>x.id===c.id))p.chats.push(c);
  if(user){user.error='';}else{user={id:uid(),role:'user',content:q,at:now(),error:'',learningDone:false};c.messages.push(user);}
  if(c.messages.filter(m=>m.role==='user').length===1)c.title=c.selection?str(c.selection.trim().slice(0,32),150):str(q.slice(0,32),150);c.updatedAt=now();p.updatedAt=now();persist();refreshChat(user.id);
  await runTask('AI 正在读这段文字',async signal=>{
    try{
      const eventId=c.id+'|'+user.id,allowLearning=job.config.autoLearn&&isLearningQuestion(user.content),targets=questionTargets(state,p,c,user.content);
      if(allowLearning){for(const raw of targets)recordQuestionItem(state,p,raw,eventId,'直接询问「'+raw.lemma+'」'+(raw.sense?'（'+raw.sense+'）':'')+'：'+user.content);user.learningNotice=learningNoticeForEvent(eventId);await persist();refreshChat(user.id);}
      const scope=chatLearningScope(p,c,user.content);
      if(scope.context.sentence_id&&!c.sentenceId)c.sentenceId=scope.context.sentence_id;
      const graphRows=graphToken()&&job.config.context.weakWords>0?await graphRecommendRowsOrNull(signal):null;
      let graphCandidates=null,grammarCandidates=null;
      if(graphToken()&&allowLearning){try{const chatText=[c.selection||'',scope.context.selected_sentence||'',user.content].join('\n');
        graphCandidates=await graphCandidatesForText(chatText,signal,{cap:500,maxChars:16000});
        grammarCandidates=await graphGrammarCandidatesForText(chatText,signal);
      }catch(error){if(signal.aborted)throw error;graphCandidates=null;grammarCandidates=null;}}
      const context=buildLearningContext(state,scope.learningText||scope.text,{config:job.config.context,material:p,sentenceIds:scope.learningSentenceIds||scope.sentenceIds,personalOnly:true,targetIds:targets.map(x=>findLearning(state,x)?.id).filter(Boolean),graphRows,reservePlanChars:0});
      updateJob('结合原句 · 匹配学习档案 '+context.counts.related+' 项'+(context.counts.weakWords?' · 额外复现 '+context.counts.weakWords+' 项':''));
      const prior=boundedChatHistory(c.contextEnabled===false?[]:c.messages.slice(0,c.messages.indexOf(user)),job.config.context);
      const system=job.config.prompts.chat+(grammarCandidates?'\n语法白名单：grammar_context 是图谱语法 fuzzy 筛选子集（uid/form/label/level/meaning/matchScore/matchMethod，含不相关候选须核对）。learning_updates 中 kind=grammar 只能复用 learning_ref，或带 grammar_context 中真正匹配候选的 graph_uid 且 lemma 与候选 form 一致；匹配不上不要新造语法，确需记录时 graph_uid 填 none 进 audit 待终审。词汇更新有 graph_context 候选（surface/lemma/readings/forms/senses）时把所选义项 uid 写进 graph_uid。':'')+'\n普通阅读对话不附密码本。用户想按自己的密码本生成示例时，提示打开目标词条的“记忆编码”按钮；禁止猜测其已有映射。\n'+job.config.prompts.learning+'\n'+ANSWER_SCHEMA+'\n'+LEARNING_SCHEMA+'\n'+(allowLearning?'按本轮提问记录学习需求。':'本轮不更新学习档案，learning_updates 必须为空数组。');
      if(c.target)c.target=normalizeChatTarget(resolveChatTarget(state,c.target));
      let requestTarget=aiTarget(state,c.target);if(requestTarget){const record=findLearning(state,c.target?.learningId||c.target||'');const ref=Object.keys(context.refs).find(key=>context.refs[key]===record?.id);delete requestTarget.learningId;if(ref)requestTarget.learning_ref=ref;if(scope.context.selected_sentence){delete requestTarget.example;delete requestTarget.translation;}requestTarget=Object.fromEntries(Object.entries(requestTarget).filter(([,value])=>value!==''&&value!==null&&value!==undefined));}
      const payload={reading_profile:state.profile,...(graphCandidates?{graph_context:Core.compactGraphContext(graphCandidates,{maxChars:16000})}:{}),...(grammarCandidates?{grammar_context:Core.compactGrammarContext(grammarCandidates)}:{}),...(scope.full?{passage:p.text,analysis_summary:str(p.analysis?.summary,800)}:{}),selected_text:c.selection,target:requestTarget,...scope.context,learning_context:context.counts.related||context.counts.weakWords?context.data:undefined};
      const depth=typeof decisionExplanationDepth==='function'?await decisionExplanationDepth(payload,user.content,signal):null;
      const instructions=system+'\n结合 selected_sentence 解释本句的用法。history 是之前的问答，仅供理解追问；只回答 question，只依据本轮提问更新档案。'+(typeof decisionDepthInstruction==='function'?decisionDepthInstruction(depth):'')+(scope.context.selected_sentence?'\n'+Core.BOARD_RULES+' 板书说明针对本轮问题。':'');
      const input={role:'user',content:'请回答 JSON 数据中的 question。\n'+JSON.stringify({...payload,...(prior.length?{history:prior}:{}),question:user.content})};
      let repair=false;
      const answer=await withRetry(async attempt=>{
        user.attempts=attempt;
        const hint=repair?'\n上次没有收到完整答案。直接从 { 开始写一个完整的 JSON 对象，只需一条能回答当前问题的简短 paragraph；如需例句，可再加一个 example。不要照抄历史。':'';
        try{
          const data=await callAI([{role:'system',content:instructions+hint},input],{json:true,enforceJSON:!repair,maxTokens:5000,signal});
          return {...parseChatResponse(data),board:Core.saveBoard(data.board,scope.context.selected_sentence,p.analysis?.sentences.find(x=>x.id===scope.context.sentence_id)?.tokens)};
        }catch(error){
          if(['empty-content','invalid-json','invalid-answer','truncated-content'].includes(error.code))repair=true;
          throw error;
        }
      },{signal,onAttempt:(attempt,maxAttempts)=>{job.attempt=attempt;job.maxAttempts=maxAttempts;updateJob(attempt===1?'结合原句与学习档案':'正在重新生成 · 第 '+attempt+' / '+maxAttempts+' 次');},onRetry:({nextAttempt,delay})=>updateJob('本次未完成，'+Math.ceil(delay/1000)+' 秒后重新生成 · 第 '+nextAttempt+' / 3 次')});
      c.messages.splice(c.messages.indexOf(user)+1,0,{id:uid(),role:'assistant',replyTo:user.id,content:answerPlainText(answer.blocks),blocks:answer.blocks,...(answer.board?{board:answer.board}:{}),at:now(),error:'',contextSummary:{related:context.counts.related,extra:context.counts.weakWords,characters:context.counts.related||context.counts.weakWords?context.characters:0}});job.responseReady=true;c.updatedAt=now();p.updatedAt=now();
      if(allowLearning&&!user.learningDone){
        const broad=!c.selection&&/(?:这篇|全文|文章|短文|passage|text).*(?:难词|单词|词汇|语法|结构|解释|grammar|vocab)|(?:难词|词汇|语法).*(?:这篇|文章)/i.test(user.content);
        const evidence=user.content+'\n'+(c.selection||(broad?p.text:''));
        applyLearningUpdates(state,p,answer,evidence,{refs:context.refs,eventId,allow:allowLearning,graphCandidates,grammarCandidates});user.learningNotice=learningNoticeForEvent(eventId);user.learningDone=true;
      }
      if(!state.history.chats.some(x=>x.id===eventId))state.history.chats.push({id:eventId,pid:p.id,at:now()});
      const legacy=state.requests.find(r=>r.type==='chat'&&!r.doneAt&&r.meta.tid===c.id&&r.meta.mid===user.id);if(legacy){legacy.doneAt=now();legacy.input=null;legacy.refs={};}
      await persist();refreshChat(user.id);
    }catch(error){if(!state.history.chats.some(x=>x.id===c.id+'|'+user.id)){user.error=error.name==='AbortError'?'请求已取消，可以重试。':(error.attempts>1?'已尝试 '+error.attempts+' 次。':'')+error.message;c.updatedAt=now();persist();refreshChat(user.id);}throw error;}
  },{kind:'chat',chatId:c.id});
}

/* DECISION_UI */
/* LEARNING_UI */
/* READER_RECORD_UI */

/* OUTPUT_UI */
/* RECORD_HEALTH_UI */
/* V15_UI */
/* UI_EVENTS */
