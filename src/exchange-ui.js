const archive=createYomuArchive(Core), github=createYomuGitHub(archive);
const exchange={rows:new Map(),baseline:new Map(),hashes:{},cursor:'',lastFrom:'',client:null,owner:'',name:'yomu-data',login:'',device:uid(),busy:false,timer:null,note:'',queueBusy:false};
function loadExchange(saved={}){
  exchange.rows=archive.fromRows(Array.isArray(saved?.rows)?saved.rows:[]);
  exchange.baseline=new Map();for(const [k,v] of exchange.rows)if(archive.alive(v))exchange.baseline.set(k,{kind:v.kind,id:v.id,data:v.data});
  exchange.importOwner=saved?.importOwner||'';exchange.hashes=saved?.hashes||{};exchange.cursor=saved?.cursor||'';exchange.lastFrom=saved?.lastFrom||'';exchange.owner=saved?.owner||'';exchange.name=saved?.name||'yomu-data';exchange.login=saved?.login||'';
}
function captureExchange(){
  exchange.baseline=archive.capture(exchange.rows,exchange.baseline,state,exchange.device);
  state.exchange={rows:[...exchange.rows.values()],hashes:exchange.hashes,cursor:exchange.cursor,lastFrom:exchange.lastFrom,owner:exchange.owner,importOwner:exchange.importOwner,name:exchange.name,login:exchange.login};
}
function exportUpdate(){
  saveOutputDraft();captureExchange();
  const changed=archive.packet(exchange.rows,exchange.owner||exchange.importOwner,exchange.cursor);
  if(changed.rows.length){exchange.lastFrom=exchange.cursor;exchange.cursor=changed.rows.map(archive.newest).sort().at(-1);}
  const pack=changed.rows.length?changed:archive.packet(exchange.rows,exchange.owner||exchange.importOwner,exchange.lastFrom);
  downloadFile('yomu-update.json',JSON.stringify(pack,null,2),'application/json;charset=utf-8');persist();
  toast('已导出 '+pack.rows.length+' 条更新，可交给 Agent 或导入另一台设备。');
}
function applyReplica(rows){
  state=archive.materialize(rows,state);exchange.rows=rows;
  exchange.baseline=new Map([...archive.project(state)].map(([k,v])=>[k,JSON.parse(JSON.stringify(v))]));
}
function planSync(delay=4500){
  if(!exchange.client)return;clearTimeout(exchange.timer);exchange.timer=setTimeout(()=>syncNow(false),delay);
}
function canApplySync(){
  if(job||ui.outputSubmitLock||ui.outputReviewLock||ui.outputGenerateLock)return false;
  if(ui.modal?.type==='chat')return true;
  const editing=document.activeElement?.matches('textarea,input:not([type=button]):not([type=checkbox]),select');
  return !editing&&(!ui.modal||['exchange','agent-inbox','read-complete'].includes(ui.modal.type));
}
function refreshSyncedView(){
  if(ui.chat){
    const p=getMaterial(ui.chat.pid),t=p?.chats.find(x=>x.id===ui.chat.thread.id);
    if(t)ui.chat.thread=t;else if(!p||ui.chat.thread.messages.length)ui.chat=null;
  }
  if(ui.modal?.type==='chat'){refreshChat();return;}
  if(ui.modal?.type==='agent-inbox'){
    const unchecked=[...document.querySelectorAll('input[name="agent-selected"]:not(:checked)')].map(x=>x.value);
    requestDialog();for(const el of document.querySelectorAll('input[name="agent-selected"]'))if(unchecked.includes(el.value))el.checked=false;
    return;
  }
  if(ui.modal?.type==='read-complete'){
    const event=state.history.finishHooks.find(e=>e.id===ui.modal.pid);
    if(event)finishDialog(event);else closeModal();return;
  }
  if(!ui.modal)render(true);
}
async function syncNow(manual=true){
  if(!exchange.client)return;if(exchange.busy){planSync(2400);return;}
  const client=exchange.client;exchange.busy=true;exchange.note='正在同步…';syncIndicator();
  try{
    captureExchange();
    const result=await client.sync(exchange.rows,exchange.hashes,(rows,id)=>archive.index(archive.materialize(rows,state),id,rows),()=>exchange.client===client);
    if(exchange.client!==client)return;
    if(!canApplySync()&&!manual){exchange.note='已发送，结束编辑后接收更新';planSync(15000);return;}
    captureExchange();const rows=archive.fromRows(exchange.rows.values());
    archive.applyPacket(rows,archive.packet(result.map,client.account),client.account);
    const before=JSON.stringify([...exchange.rows.values()].sort(rowOrder));
    const after=JSON.stringify([...rows.values()].sort(rowOrder));
    if(before!==after)applyReplica(rows);
    if(after!==JSON.stringify([...result.map.values()].sort(rowOrder)))planSync(1500);
    exchange.hashes=result.hashes;exchange.note='已同步 '+new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
    captureExchange();await db.save(state);
    if(before!==after)refreshSyncedView();
  }catch(err){exchange.note='更改已留在本机。'+err.message;if(manual)toast(exchange.note,true);}
  finally{exchange.busy=false;syncIndicator();}
}
function rowOrder(a,b){const x=archive.mapKey(a.kind,a.id),y=archive.mapKey(b.kind,b.id);return x<y?-1:x>y?1:0;}
function syncIndicator(){for(const el of document.querySelectorAll('[data-sync-status]'))el.textContent=exchange.note||(exchange.client?'已连接':'本机保存');}
async function changeScope(scope,carry=null){
  await db.queue;const raw=await db.load(scope);
  const next=raw?sanitizeState(raw):freshState(false);db.scope=scope;
  state=next;
  loadExchange(raw?.exchange);
  if(!raw&&scope!=='guest')exchange.baseline=structuredClone(archive.project(next));
  if(carry){const m=archive.fromRows(exchange.rows.values());archive.applyPacket(m,carry,scope==='guest'?'':scope);applyReplica(m);}
  try{localStorage.setItem('yomu-active-profile-v1',scope);}catch{}
  ui.outputTaskId=null;ui.entry=null;ui.chat=null;ui.chatDrafts?.clear();ui.outputFocusIds=[];ui.search='';ui.readerId=null;ui.page='library';ui.transientTranslations.clear();
  if(ui.modal)closeModal();go('library');render(true);
}
function accountPanel(){const on=!!exchange.client;return '<section class="panel exchange-panel"><div class="panel-heading"><h2>学习档案同步</h2><span class="pill neutral" data-sync-status></span></div><p>'+esc(on?'已连接 @'+exchange.login+' / '+exchange.name:exchange.owner?'离线档案 · @'+exchange.login:'本机学习档案')+'</p><div class="exchange-actions"><button class="button secondary small" data-action="exchange-open">'+icon('link')+'GitHub 同步</button><button class="button secondary small" data-action="exchange-import">'+icon('upload')+'导入学习更新或新闻</button></div></section>';}
function exchangeDialog(){
 const on=!!exchange.client;
 const body='<p class="field-help">使用你拥有的私有仓库。授权令牌仅在当前页面内存中使用。离线学习和文件交接均可独立使用。</p>'+(on?'<p><strong>@'+esc(exchange.login)+'</strong> / '+esc(exchange.name)+'</p>':'<form id="exchange-connect-form"><label class="field">私有仓库名称<input name="repo" value="'+esc(exchange.name)+'" required></label><label class="field">GitHub 细粒度令牌<input name="token" type="password" autocomplete="off" required></label><p class="field-help">仓库权限选择 Contents 读写，仅勾选自己的数据仓库。</p>'+(!exchange.owner?'<label class="checkbox-row"><input type="checkbox" name="carry">将这台设备的本机学习记录合入我的账号</label>':'')+'<button class="button" type="submit">验证并连接</button></form>')+'<p role="status" data-sync-status></p>';
 showModal('连接我的 GitHub',body,modalFooter((on?'<button class="button secondary" data-action="exchange-sync">立即同步</button>':'')+(on||exchange.owner?'<button class="button ghost" data-action="exchange-leave">退出此档案</button>':'')+'<button class="button secondary" data-action="close-modal">关闭</button>'),{type:'exchange'});syncIndicator();
}
function exchangeConfirm(file,data){
 if(data.format==='yomu-replies'){const scratch=sanitizeState(backupObject(state));Core.acceptReplies(scratch,data,exchange.owner);}
 else if(data.format==='yomu-news'){const scratch=sanitizeState(backupObject(state));Core.importNews(scratch,data);}
 else {if(!Array.isArray(data.rows))throw Error('更新缺少记录。');archive.applyPacket(new Map(),data,exchange.owner||exchange.importOwner);}
 ui.exchangeImport=data;showModal(data.format==='yomu-replies'?'接收 Agent 回复':data.format==='yomu-news'?'导入新闻':'导入学习更新','<p>'+esc(data.title||file.name)+'</p><p class="field-help">'+(data.format==='yomu-replies'?data.replies.length+' 项回复将写入对应的文章、对话或任务。':data.format==='yomu-news'?'原文和逐句注释会加入书架。':data.rows.length+' 条变更。相同的学习记录只计一次。')+'</p>',modalFooter('<button class="button secondary" data-action="close-modal">取消</button><button class="button" data-action="exchange-apply">确认导入</button>'),{type:'exchange-import'});
}
function themePicker(value,id='review-theme'){return '<label class="field">复习册配色<select id="'+id+'" name="theme">'+[['bamboo','青竹'],['paper','纸白'],['indigo','靛蓝夜读']].map(([k,n])=>'<option value="'+k+'"'+(value===k?' selected':'')+'>'+n+'</option>').join('')+'</select></label>';}
function studyPanel(){
 const p=Core.studyPrefs(state.settings.study);
 const text=(k,label)=>'<label class="field">'+label+'<textarea name="'+k+'" rows="3" maxlength="12000">'+esc(p[k])+'</textarea></label>';
 return '<section class="panel exchange-panel"><div class="panel-heading"><h2>Agent 学习偏好</h2></div><form id="agent-study-form">'+text('finished','读完一篇后，让 Agent 怎样回应？')+'<p class="field-help">{title} 文章名 · {streak} 连续阅读天数 · {days} 总天数 · {words} 已读词次 · {passages} 篇 · {sentences} 句 · {learning} 学习中义项。也可以直接描述你喜欢的语气和内容。</p><label class="checkbox-row"><input type="checkbox" name="finishEnabled"'+(p.finishEnabled?' checked':'')+'>首次读完时回应</label><label class="checkbox-row"><input type="checkbox" name="afterReadPractice"'+(p.afterReadPractice?' checked':'')+'>读完后邀请我从三道题中选一道</label><details><summary>选材、练习和提醒偏好</summary>'+text('news','选新闻的指令')+text('practice','出题的指令')+text('schedule','定时选材或练习 · 可留空')+text('reminderWindow','允许提醒的时段和频率 · 可留空')+'<p class="field-help">将档案交给 Agent 后，可让它按这些偏好建立或调整提醒。</p><label class="field">学习时区<input name="timeZone" value="'+esc(p.timeZone)+'"></label></details>'+themePicker(p.theme,'study-theme')+'<button class="button secondary small" type="submit">保存学习偏好</button></form></section>';
}
function queuePanel(){
 const queue=Core.queueSlots(state).map(x=>x.pending).filter(Boolean);
 return '<section class="panel queue-panel"><div class="panel-heading"><h2>我的待做题</h2><span class="pill">'+queue.length+' / 3</span></div>'+queue.map(t=>'<button class="output-history-row" data-action="open-output" data-id="'+esc(t.id)+'"><span><strong>'+esc(t.title)+'</strong><small>'+esc(t.instruction)+'</small></span><span class="tiny-text">'+(t.draft?'有草稿':'待做')+'</span>'+icon('arrow')+'</button>').join('')+(queue.length<3?'<p class="field-help" role="status">'+(exchange.queueBusy?'正在准备练习…':'正在补充待做题…')+'</p>':'')+'</section>';
}
async function fillStudy(pid='',finished=null){
 const wants=!finished||finished.practice;
 if(wants)Core.ensureQueue(state,pid);
 if(finished?.instruction&&!finished.answeredAt)Core.askFinish(state,finished);
 await persist();if(ui.page==='output'&&!ui.outputTaskId||ui.page==='reader'&&finished)render(true);
 if(finished&&(finished.instruction||finished.practice)&&!ui.modal)finishDialog(finished);
}
function finishDialog(event){
 const m=event.metrics;
 showModal('读完了这一篇','<p>'+esc(event.reply||('连续阅读 '+m.streak+' 天，累计 '+m.passages+' 篇、'+m.words+' 词次。'))+'</p>'+(event.practice?queuePanel():''),modalFooter('<button class="button secondary" data-action="close-modal">继续阅读</button>'),{type:'read-complete',pid:event.id});
}
function onReadFinished(p,prior){
 if(prior)return;const event=state.history.finishHooks?.find(x=>x.id===p.id);if(event&&(event.instruction||event.practice))fillStudy(p.id,event);
}
function mountExchange(){
 const top=$('#topbar .topbar-right');
 if(top&&state.requests.some(x=>!x.doneAt))top.insertAdjacentHTML('afterbegin','<button class="icon-button" data-action="exchange-requests" aria-label="Agent 待办">'+icon('chat')+'</button>');
 if(top)top.insertAdjacentHTML('afterbegin','<button class="button secondary small exchange-export" data-action="exchange-export">'+icon('download')+'导出更新</button>');
 if(ui.page==='reader'){
   const header=$('#reader-menu .reader-menu-main'),toggle=header?.querySelector('.reader-assist-toggle');
   if(toggle)toggle.insertAdjacentHTML('beforebegin','<button class="reader-assist-toggle exchange-export" data-action="exchange-export">'+icon('download')+'导出更新</button>');
   const p=getMaterial(),source=p?.source;
   if(source){const node=$('.reader-page h1')||$('#main h1');node?.insertAdjacentHTML('afterend','<p class="news-byline"><a href="'+esc(source.url)+'" target="_blank" rel="noopener noreferrer">'+esc(source.publisher)+'</a> · '+esc(source.published)+' · '+(source.edition==='original'?'原文':'初级改写')+'</p>');}
 }
 if(ui.page==='settings'){const target=$('#settings-form');if(target)target.insertAdjacentHTML('beforebegin',agentPanel()+accountPanel()+studyPanel());syncIndicator();}
 if(ui.page==='output'&&!ui.outputTaskId){$('#main .output-setup')?.insertAdjacentHTML('beforebegin',queuePanel());if(!exchange.queueBusy&&Core.queueSlots(state).some(x=>!x.pending))setTimeout(()=>{if(ui.page==='output'&&!ui.outputTaskId)fillStudy();},0);}
}
async function exchangeAction(action,el){
 if(!action.startsWith('exchange-'))return false;
 if(action==='exchange-export'){exportUpdate();return true;}
 if(action==='exchange-requests'){requestDialog();return true;}
 if(action==='exchange-send'){const ids=el?.dataset.id?[el.dataset.id]:[...document.querySelectorAll('input[name="agent-selected"]:checked')].map(n=>n.value);downloadRequests(ids);return true;}
 if(action==='exchange-result'){const r=state.requests.find(x=>x.id===el.dataset.id);if(r?.type==='groups'){ui.mergePlan=r.result;reviewWordGroups();}else if(r?.type==='senses'){ui.senseSuggestions=r.result;senseSuggestionsDialog();}else if(r?.type==='task'&&r.result?.taskId){closeModal();go('output/'+encodeURIComponent(r.result.taskId));}else if(r?.type==='finish'){const h=state.history.finishHooks.find(x=>x.id===r.meta.pid);if(h)finishDialog(h);}return true;}
 if(action==='exchange-open'){exchangeDialog();return true;}
 if(action==='exchange-import'){$('#backup-file').click();return true;}
 if(action==='exchange-sync'){await syncNow();return true;}
 if(action==='exchange-leave'){if(exchange.busy||exchange.queueBusy||job)throw Error('请等待当前操作结束。');captureExchange();await db.save(state);exchange.client=null;clearTimeout(exchange.timer);await changeScope('guest');exchange.note='';toast('已回到本机档案。');return true;}
 if(action==='exchange-apply'){
   const pack=ui.exchangeImport;if(!pack)return true;
   if(pack.format==='yomu-replies'){
     const draft=sanitizeState(backupObject(state));Core.acceptReplies(draft,pack,exchange.owner);state=draft;
     await persist();closeModal();render(true);
   }else if(pack.format==='yomu-news'){const p=Core.importNews(state,pack);await persist();closeModal();go('read/'+encodeURIComponent(p.id));}
   else {captureExchange();const rows=archive.fromRows(exchange.rows.values());archive.applyPacket(rows,pack,exchange.owner||exchange.importOwner);if(pack.account&&!exchange.owner)exchange.importOwner=pack.account;applyReplica(rows);await persist();closeModal();route();}
   ui.exchangeImport=null;toast('导入完成。');return true;
 }return false;
}
async function exchangeForm(form){
 const data=new FormData(form);
 if(form.id==='agent-study-form'){
   try{new Intl.DateTimeFormat('en',{timeZone:String(data.get('timeZone'))});}catch{throw Error('时区无效，请使用 Asia/Shanghai 等时区名称。');}
   state.settings.study=Core.studyPrefs({...Object.fromEntries(data),finishEnabled:data.has('finishEnabled'),afterReadPractice:data.has('afterReadPractice')});await persist();toast('学习偏好已保存。');return true;
 }
 if(form.id==='exchange-connect-form'){
   if(exchange.busy||exchange.queueBusy||job)throw Error('请等待当前操作结束。');
   exchange.busy=true;
   try{const client=await github.connect(String(data.get('token')).trim(),String(data.get('repo')).trim());
     if(data.has('carry')&&exchange.importOwner&&exchange.importOwner!==client.account)throw Error('本机导入的数据属于另一个 GitHub 账号。');
     captureExchange();const carry=data.has('carry')&&!exchange.owner?archive.packet(exchange.rows):null;
     await db.save(state);await changeScope(client.account,carry);exchange.client=client;exchange.owner=client.account;exchange.login=client.login;exchange.name=client.name;exchange.note='已验证账号';captureExchange();await db.save(state);
   }finally{exchange.busy=false;}
   await syncNow();render(true);return true;
 }
 return false;
}
setInterval(()=>{
  if(!document.hidden&&exchange.client&&!exchange.busy&&state?.requests.some(r=>!r.doneAt))syncNow(false);
},45000);
window.addEventListener('online',()=>planSync(250));
window.addEventListener('focus',()=>planSync(1000));

function agentPanel(){
 const pending=state.requests.filter(x=>!x.doneAt).length;
 return '<section class="panel exchange-panel"><div class="panel-heading"><h2>Agent 待办</h2><span class="pill neutral">'+pending+' 项待处理</span></div><p class="field-help">把需要讲解或批改的内容交给当前对话里的 Agent。连好私库后，可以直接请它处理待办。</p><div class="exchange-actions"><button class="button secondary small" data-action="exchange-requests">查看或导出待办</button><button class="button secondary small" data-action="exchange-import">导入回复</button></div></section>';
}
function showHandoffToast(){toast(exchange.client?'已加入 Agent 待办，将同步到私库。':'已加入 Agent 待办，可从工作台导出。');}
async function handoff(requests){
 await persist();if(!requests||Array.isArray(requests)&&!requests.length){toast('当前没有需要处理的内容。');return;}
 showHandoffToast();requestDialog();
}
function requestDialog(){
 const pending=state.requests.filter(x=>!x.doneAt),done=state.requests.filter(x=>x.doneAt&&(['task','senses','groups'].includes(x.type)||x.type==='finish')).slice(-8).reverse();
 const rows=pending.map(r=>'<label class="checkbox-row"><input name="agent-selected" type="checkbox" checked value="'+esc(r.id)+'"><span>'+esc(Core.agentNames[r.type])+'<small class="field-help">'+esc(r.input?.question||r.input?.sentences?.[0]?.text||r.input?.task?.title||r.input?.title||'')+'</small></span></label>').join('');
 const history=done.map(r=>'<button class="button ghost small" data-action="exchange-result" data-id="'+esc(r.id)+'">'+esc(Core.agentNames[r.type])+' · 查看结果</button>').join('');
 showModal('交给 Agent', '<p class="field-help">已连接私库时，请对 Agent 说“处理我的 Yomu 待办”。也可以勾选下方项目，把请求文件发给它，再在这里导入回复。</p>'+(rows||'<p>当前没有待处理的请求。</p>')+(history?'<h3>最近完成</h3>'+history:''),modalFooter('<button class="button secondary small" data-action="exchange-import">导入回复</button>'+(pending.length?'<button class="button small" data-action="exchange-send">导出勾选请求</button>':'')+'<button class="button ghost small" data-action="close-modal">关闭</button>'),{type:'agent-inbox'});
}
function downloadRequests(ids){
 const req=state.requests.filter(r=>!r.doneAt&&ids.includes(r.id)).map(r=>Core.agentRequest(state,r));
 if(!req.length){toast('先勾选要交给 Agent 的请求。');return;}
 const instructions={},requests=req.map(({id,type,input,instructions:rule})=>{instructions[type]=rule;return {id,type,input};});
 downloadFile('yomu-requests.json',JSON.stringify({format:'yomu-requests',version:1,account:exchange.owner,instructions,requests,reply_format:{format:'yomu-replies',version:1,account:exchange.owner,replies:[{id:'原请求 id',data:{}}]}},null,2),'application/json;charset=utf-8');toast('请求文件已导出。');
}
