ui.chatPositions=new Map();ui.chatDrafts=new Map();ui.historyOpen=false;ui.historyScope='all';ui.historySearch='';

function readingModeButton(){return '<button class="toggle-chip reading-mode '+(state.settings.readingOnly?'active':'')+'" data-action="toggle-display" data-key="readingOnly" aria-pressed="'+state.settings.readingOnly+'">'+icon('eye')+(state.settings.readingOnly?'显示阅读辅助':'隐藏全部辅助')+'</button>';}
function readerHistoryButton(){return '<button class="button secondary small" data-action="history" data-id="'+esc(ui.readerId)+'">'+icon('chat')+'对话历史</button>';}
function renderReader(){
  const p=getMaterial();if(!p)return renderLibrary();
  if(!state.settings.readingOnly)return renderAnnotatedReader();
  return readerMenuHTML(p)+'<h1 class="reader-title" lang="ja">'+esc(p.title)+'</h1><div class="reader-layout clean-reader"><article class="reading-paper">'+cleanPassageHTML(p)+'<div class="reader-finish"><button class="button secondary" data-action="complete" data-id="'+esc(p.id)+'">'+icon('check')+(p.completedAt?'已读完 · 导出复习册':'读完这篇短文')+'</button></div></article></div>';
}

function chatPosition(box){
  if(!box?.dataset.positionKey||!box.clientHeight)return null;
  const top=box.getBoundingClientRect().top;
  const anchor=box.scrollTop>0&&Array.from(box.querySelectorAll('[data-chat-message]')).find(el=>{
    const rect=el.getBoundingClientRect();return rect.top<=top&&rect.bottom>top;
  });
  return {top:box.scrollTop,anchor:anchor?.dataset?.chatMessage,offset:anchor?anchor.getBoundingClientRect().top-top:0,sourceOpen:box.querySelector('.chat-selection')?.open};
}
function restoreChatPosition(box,position,messageId='',focus=false){
  if(!box?.clientHeight)return;
  const source=box.querySelector('.chat-selection');
  if(source&&position?.sourceOpen!==undefined)source.open=position.sourceOpen;
  const targetId=messageId||position?.anchor;
  if(!messageId&&position)box.scrollTop=position.top;
  if(!targetId)return;
  const message=Array.from(box.querySelectorAll('[data-chat-message]')).find(el=>el.dataset.chatMessage===targetId);
  if(!message)return;
  const inset=messageId?12:position.offset;
  box.scrollTop+=message.getBoundingClientRect().top-box.getBoundingClientRect().top-inset;
  if(focus)message.focus({preventScroll:true});
}
function rememberChatPosition(){
  const box=$('#chat-scroll');
  const position=chatPosition(box);if(position)ui.chatPositions.set(box.dataset.positionKey,position);
}
function saveChatDraft(){
  const input=$('#chat-input');
  if(ui.modal?.type==='chat'&&input&&ui.chat&&input.dataset.threadId===ui.chat.thread.id)ui.chatDrafts.set(input.dataset.threadId,input.value);
}
function openChat(p,selection='',sid='',id=null,target=null,messageId=''){
  saveChatDraft();
  const c=id?p.chats.find(x=>x.id===id):{id:uid(),title:str(selection.trim().slice(0,32)||'新对话',150),selection:str(selection,2000),sentenceId:sid,target:normalizeChatTarget(target),createdAt:now(),updatedAt:now(),messages:[]};
  if(!c)return;ui.chat={pid:p.id,thread:c};ui.historyPid=p.id;ui.historyOpen=false;renderChat(undefined,messageId);
}
function enterConversation(pid=null){
  const recent=chatHistory(state,{pid}).at(0);
  if(recent){openChat(getMaterial(recent.pid),'','',recent.thread.id);return;}
  const p=getMaterial(pid||ui.readerId)||continueReadingMaterial(state)||state.materials.at(-1);
  if(p)openChat(p);else openHistory(pid);
}
function openHistory(pid=null){
  saveChatDraft();
  if(ui.chat){const p=getMaterial(ui.chat.pid),saved=p?.chats.find(x=>x.id===ui.chat.thread.id);if(saved)ui.chat={pid:p.id,thread:saved};else if(!p||ui.chat.thread.messages.length)ui.chat=null;}
  ui.historyScope=pid?'current':'all';ui.historyPid=pid||ui.readerId||ui.chat?.pid||null;ui.historySearch='';ui.historyOpen=true;renderChat();
}
function chatHistoryListHTML(){
  const pid=ui.historyScope==='current'?(ui.historyPid||ui.chat?.pid||ui.readerId):null;
  const list=chatHistory(state,{pid,search:ui.historySearch});
  const draft=ui.chat&&!ui.chat.thread.messages.length&&(!pid||ui.chat.pid===pid)?'<button class="history-thread active" data-action="resume-draft"><span>新对话</span><small>尚未发送 · '+esc(getMaterial(ui.chat.pid)?.title)+'</small></button>':'';
  return draft+(list.length?list.map(({pid,materialTitle,thread:c})=>'<div class="history-thread-wrap"><button class="history-thread '+(ui.chat?.thread.id===c.id?'active':'')+'" data-action="chat-thread" data-pid="'+esc(pid)+'" data-id="'+esc(c.id)+'"><span>'+esc(c.title||'阅读提问')+'</span><small>'+esc(materialTitle)+'</small><p>'+esc(c.messages.at(-1)?.content.slice(0,65)||'还没有消息')+'</p><time>'+fmtDate(c.updatedAt)+' · '+c.messages.filter(m=>m.role==='assistant').length+' 轮讲解</time></button>'+contextButtonHTML('chat-context',c.contextEnabled!==false,'data-id="'+esc(c.id)+'" data-pid="'+esc(pid)+'"')+'</div>').join(''):'<div class="history-empty">'+icon('chat')+'<p>'+(ui.historySearch?'没有找到相关对话':'这里会保存你的阅读对话')+'</p><small>从原文选一句话提问，或新建对话。</small></div>');
}
function historySidebarHTML(){return '<aside class="chat-history-pane" aria-label="历史对话"><div class="history-title"><h3>我的对话</h3><button class="icon-button" data-action="new-chat" aria-label="新建阅读对话">'+icon('plus')+'</button></div><div class="history-search">'+icon('search')+'<input id="chat-search" type="search" aria-label="搜索阅读对话" placeholder="搜索对话或短文…" value="'+esc(ui.historySearch)+'"></div><div class="history-scope"><button data-action="history-scope" data-value="all" class="'+(ui.historyScope==='all'?'active':'')+'">全部短文</button><button data-action="history-scope" data-value="current" class="'+(ui.historyScope==='current'?'active':'')+'"'+(!(ui.historyPid||ui.chat?.pid||ui.readerId)?' disabled':'')+'>当前短文</button></div><div id="chat-history-list">'+chatHistoryListHTML()+'</div><div class="history-foot">对话随原文保存，可随时继续。</div></aside>';}
function chatMessageHTML(m){return '<article class="chat-message '+m.role+'" data-chat-message="'+esc(m.id)+'" tabindex="-1"><div class="chat-role">'+icon(m.role==='user'?'seed':'spark')+(m.role==='user'?'你':'Yomu 老师')+contextButtonHTML('message-context',m.contextEnabled!==false,'data-id="'+esc(m.id)+'"','此消息')+'</div><div class="chat-body'+(m.role==='assistant'?' structured-answer':'')+'">'+(m.role==='assistant'?renderAnswerBlocks(m.blocks?.length?m.blocks:legacyAnswerBlocks(m.content)):esc(m.content))+'</div>'+(m.role==='assistant'&&(m.board||ui.chat?.thread.sentenceId)?'<button class="button ghost small" data-action="chat-board" data-id="'+esc(m.id)+'">'+icon('panel')+'白板</button>':'')+(m.contextSummary?'<p class="context-used">本轮学习档案：匹配 '+m.contextSummary.related+' 项'+(m.contextSummary.extra?' · 额外复现 '+m.contextSummary.extra+' 项':' · 无额外复现词')+' · '+m.contextSummary.characters+' 字符</p>':'')+(m.learningNotice?'<p class="learning-notice">'+esc(m.learningNotice)+'</p>':'')+(m.error?'<p class="error-message">'+esc(m.error)+'</p><button class="button secondary small" data-action="retry-chat" data-message="'+esc(m.id)+'">重试这次提问</button>':'')+'</article>';}
function chatTranscriptHTML(c){return c.messages.length?c.messages.map(chatMessageHTML).join(''):'<div class="chat-empty"><span class="chat-welcome-icon">'+icon('spark')+'</span><h3>这一处，我们慢慢读。</h3><p>从词语、结构或语感开始，<br>把问题问成自己的理解。</p><div class="chat-suggestions">'+['解释这里的句子结构','这里有哪些值得学的语法？','请用更简单的日语改写'].map(t=>'<button data-action="chat-suggestion" data-text="'+esc(t)+'">'+t+icon('arrow')+'</button>').join('')+'</div></div>';}
function chatMessagesHTML(c){
  return '<div class="chat-context-policy"><span>'+(c.contextEnabled===false?'本对话历史已停用；继续提问仍发送当前问题与原文。':'关闭一条提问时，其后的回答也不作为历史发送。')+'</span>'+contextButtonHTML('chat-context',c.contextEnabled!==false,'data-id="'+esc(c.id)+'" data-pid="'+esc(ui.chat?.pid)+'"','对话历史')+'</div>'+chatSourceHTML(c)+'<div id="chat-transcript">'+chatTranscriptHTML(c)+'</div><div id="chat-status">'+chatThinkingHTML(c)+'</div>';
}
function chatSendButtonHTML(draft){return job?'<button class="composer-send stopping" type="button" data-action="cancel-job" aria-label="停止生成">'+icon('stop')+'</button>':'<button class="composer-send" type="submit"'+(!draft.trim()?' disabled':'')+' aria-label="发送问题">'+icon('send')+'</button>';}
function chatComposerHint(){const fine=window.matchMedia?.('(pointer: fine)').matches;return job?'正在生成回答，可继续输入下一条问题。':fine?'Enter 发送 · Shift + Enter 换行':'你的提问与讲解会自动保存';}
function chatComposerHTML(c,draft){return '<div class="chat-composer"><form id="chat-form"><div class="composer-surface"><textarea id="chat-input" data-thread-id="'+esc(c.id)+'" name="question" rows="1" maxlength="4000" required aria-label="输入阅读问题" placeholder="问问这段日语…">'+esc(draft)+'</textarea><div class="composer-bottom"><span class="composer-context">'+icon('book')+'结合原文与学习档案</span>'+chatSendButtonHTML(draft)+'</div></div></form><p class="composer-hint">'+chatComposerHint()+'</p></div>';}
function resizeComposer(){const textarea=$('#chat-input');if(!textarea)return;textarea.style.height='auto';textarea.style.height=Math.min(155,Math.max(48,textarea.scrollHeight))+'px';const button=$('.composer-send[type="submit"]');if(button)button.disabled=!textarea.value.trim()||!!job;}
function renderChat(preserveDraft,messageId=''){
  rememberChatPosition();
  const focused=document.activeElement?.id==='chat-input',caret=focused?$('#chat-input').selectionStart:null;
  saveChatDraft();const c=ui.chat?.thread,draft=typeof preserveDraft==='string'?preserveDraft:(c?ui.chatDrafts.get(c.id)||'':'');if(c)ui.chatDrafts.set(c.id,draft);
  if(!c)ui.historyOpen=true;
  const key=c?JSON.stringify([ui.chat.pid,c.id]):'';
  const content=historySidebarHTML()+'<section class="chat-conversation" aria-label="阅读对话"><div id="chat-scroll" class="chat-scroll" data-position-key="'+esc(key)+'">'+(c?chatMessagesHTML(c):'<div class="chat-empty no-active-chat"><span class="chat-welcome-icon">'+icon('chat')+'</span><h3>每一个问题，都可以接着聊。</h3><p>从列表打开历史对话，<br>或者围绕一篇短文开始新的提问。</p><button class="button secondary" data-action="new-chat">'+icon('plus')+'新建阅读对话</button></div>')+'</div>'+(c?chatComposerHTML(c,draft):'')+'</section>';
  showModal(c?.title||'阅读对话',content,'',{type:'chat',large:true,chat:true});resizeComposer();
  const saved=ui.chatPositions.get(key),lastQuestion=c?.messages.slice().reverse().find(m=>m.role==='user');
  restoreChatPosition($('#chat-scroll'),saved,messageId||(!saved?lastQuestion?.id:'')||'',!!messageId);
  if(focused&&!messageId&&$('#chat-input')){$('#chat-input').focus({preventScroll:true});$('#chat-input').setSelectionRange(caret,caret);}
}
function refreshChat(changedId=''){
  if(ui.modal?.type!=='chat')return;
  const c=ui.chat?.thread,box=$('#chat-scroll'),transcript=$('#chat-transcript');
  if(!c||!box||!transcript){renderChat();return;}
  const position=chatPosition(box);
  $('#dialog-title').textContent=c.title||'阅读对话';
  const list=$('#chat-history-list');if(list)list.innerHTML=chatHistoryListHTML();
  if(c.messages.length){
    transcript.querySelector('.chat-empty')?.remove();
    c.messages.forEach((m,i)=>{
      const el=transcript.children[i];
      if(el?.dataset.chatMessage===m.id){
        if(m.id===changedId&&((el.querySelector('.error-message')?.textContent||'')!==(m.error||'')||(el.querySelector('.learning-notice')?.textContent||'')!==(m.learningNotice||'')))el.outerHTML=chatMessageHTML(m);
      }else if(el)el.insertAdjacentHTML('beforebegin',chatMessageHTML(m));
      else transcript.insertAdjacentHTML('beforeend',chatMessageHTML(m));
    });
  }
  $('#chat-status').innerHTML=chatThinkingHTML(c);
  const input=$('#chat-input'),send=$('.composer-send');
  if(send&&send.classList.contains('stopping')!==!!job)send.outerHTML=chatSendButtonHTML(input.value);
  $('.composer-hint').textContent=chatComposerHint();resizeComposer();
  restoreChatPosition(box,position);
}
function newChatDialog(){
  saveChatDraft();const list=state.materials.slice().sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  showModal('围绕哪篇短文提问？',list.length?'<p class="field-help" style="margin-bottom:16px">每个对话会保留对应原文，方便以后继续。</p><div class="chat-material-list">'+list.map(p=>'<button class="thread-button" data-action="new-chat-material" data-id="'+esc(p.id)+'">'+icon('book')+'<span lang="ja">'+esc(p.title)+'</span>'+icon('arrow')+'</button>').join('')+'</div>':'<div class="empty-state"><h3>先添加一篇日语短文</h3><p>阅读对话需要对应的原文。</p><button class="button secondary" data-action="new-material">添加短文</button></div>',modalFooter('<button class="button secondary" data-action="history">返回历史对话</button>'),{type:'choose-chat-material'});
}

let speechRunId=0,speechUtterances=[];
function availableJapaneseVoices(){try{return window.speechSynthesis?.getVoices().filter(v=>/^ja(?:[-_]|$)/i.test(v.lang||''))||[];}catch{return [];}}
function stopSpeech(){speechRunId++;speechUtterances=[];stopOnlineSpeech();try{window.speechSynthesis?.cancel();}catch{}const bar=$('#speech-bar');if(bar){bar.hidden=true;bar.className='speech-bar';}}
function speechErrorMessage(code){return ({'language-unavailable':'当前设备没有可用的日语语音，请在系统语音设置中添加日语后重试。','voice-unavailable':'所选日语语音暂不可用，请在发音设置中更换。','not-allowed':'浏览器未允许朗读，请点击朗读按钮重试。','network':'语音服务暂时无法联网，可换用设备上的离线日语语音。'}[code]||'日语朗读暂不可用，请检查系统的日语语音设置。');}
async function speakSystemJapanese(text){
  const parts=speechChunks(text);if(!parts.length)return;
  if(!window.speechSynthesis||!window.SpeechSynthesisUtterance){offerOnlineSpeech(text);return;}
  stopSpeech();const turn=speechRunId;const synth=window.speechSynthesis;
  let voices=availableJapaneseVoices();
  if(!voices.length)voices=await new Promise(resolve=>{let finished=false;const done=()=>{if(finished)return;const found=availableJapaneseVoices();if(found.length){finished=true;clearTimeout(timer);synth.removeEventListener?.('voiceschanged',done);resolve(found);}};const timer=setTimeout(()=>{if(finished)return;finished=true;synth.removeEventListener?.('voiceschanged',done);resolve(availableJapaneseVoices());},1400);synth.addEventListener?.('voiceschanged',done);done();});
  if(turn!==speechRunId)return;
  const voice=pickJapaneseVoice(voices,state.settings.speechVoiceURI);if(!voice){offerOnlineSpeech(text);return;}
  const bar=$('#speech-bar');bar.innerHTML=icon('volume')+'<span>正在朗读日语</span><button data-action="stop-speech">停止</button>';bar.hidden=false;
  speechUtterances=parts.map((part,i)=>{const utterance=new SpeechSynthesisUtterance(part);utterance.voice=voice;utterance.lang=voice.lang||'ja-JP';utterance.rate=state.settings.speechRate;utterance.onend=()=>{if(turn===speechRunId&&i===parts.length-1){bar.hidden=true;speechUtterances=[];}};utterance.onerror=event=>{if(turn!==speechRunId||['canceled','interrupted'].includes(event.error))return;stopSpeech();toast(speechErrorMessage(event.error),true);};return utterance;});
  try{for(const utterance of speechUtterances)synth.speak(utterance);}catch{stopSpeech();toast('无法开始朗读，请检查设备上的日语语音。',true);}
}
function dictionaryHTML(text){return dictionaryLinks(text).map(link=>'<a class="resource-link" href="'+esc(link.url)+'" target="_blank" rel="noopener noreferrer">'+esc(link.name)+icon('link')+'</a>').join('');}
function mountEntryResources(item,raw){
  const block='<div class="entry-resources"><button class="resource-speak" data-action="speak-entry">'+icon('volume')+(item.kind==='grammar'?'朗读例句':'日语发音')+'</button><div class="dictionary-links">'+dictionaryHTML(raw.lemma||item.lemma)+'</div></div>';
  $('.word-subtitle')?.insertAdjacentHTML('afterend',block);
  if(state.settings.speechProvider==='online')$('.entry-resources')?.insertAdjacentHTML('beforeend','<p class="entry-speech-info">在线发音 · '+ONLINE_TTS_CREDIT+'</p>');
}
function speechOptionsHTML(){const voices=availableJapaneseVoices();return '<option value="">自动选择日语语音</option>'+voices.map(v=>'<option value="'+esc(v.voiceURI)+'"'+(state.settings.speechVoiceURI===v.voiceURI?' selected':'')+'>'+esc(v.name)+(v.localService?' · 本地语音':'')+'</option>').join('');}
/* ONLINE_SPEECH */
function renderSettings(){return renderAISettings().replace('<section class="panel"><div class="panel-heading"><h2>内置提示词',contextSettingsHTML()+'<section class="panel"><div class="panel-heading"><h2>内置提示词').replace('<section class="panel"><h2>备份与离线文件',wordOrganizationSettingsHTML()+codebookSettingsHTML()+speechSettingsHTML()+'<section class="panel"><h2>备份与离线文件');}
try{window.speechSynthesis?.getVoices();window.speechSynthesis?.addEventListener('voiceschanged',()=>{if($('#speech-voice'))$('#speech-voice').innerHTML=speechOptionsHTML();if($('#speech-availability'))$('#speech-availability').textContent=availableJapaneseVoices().length?'已检测到可用的日语语音。':'暂未检测到日语语音，请检查系统语音设置。';});}catch{}

