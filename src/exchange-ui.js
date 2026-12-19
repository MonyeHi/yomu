const archive=createYomuArchive(Core), github=createYomuGitHub(archive);
const exchange={rows:new Map(),baseline:new Map(),hashes:{},cursor:'',lastFrom:'',client:null,owner:'',name:'yomu-data',login:'',device:uid(),busy:false,timer:null,note:'',queueBusy:false,queueError:'',lastSync:null};
function loadExchange(saved={}){
  exchange.connections=saved?.connections||null;
  exchange.lastSync=saved?.lastSync||null;exchange.note='';exchange.queueError='';
  exchange.rows=archive.fromRows(Array.isArray(saved?.rows)?saved.rows:[]);
  // Rows and state were saved together. Normalizing old sentences at startup is a read.
  exchange.baseline=exchange.rows.size?structuredClone(archive.project(state)):new Map();
  exchange.importOwner=saved?.importOwner||'';exchange.hashes=saved?.hashes||{};exchange.cursor=saved?.cursor||'';exchange.lastFrom=saved?.lastFrom||'';exchange.owner=saved?.owner||'';exchange.name=saved?.name||'yomu-data';exchange.login=saved?.login||'';
}
function captureExchange(source=readerSource()){
  exchange.baseline=archive.capture(exchange.rows,exchange.baseline,state,archive.writerId(source,exchange.device));
  state.lastUpdate=archive.latestUpdate(exchange.rows);
  state.exchange={connections:exchange.connections,rows:[...exchange.rows.values()],hashes:exchange.hashes,cursor:exchange.cursor,lastFrom:exchange.lastFrom,owner:exchange.owner,importOwner:exchange.importOwner,name:exchange.name,login:exchange.login,lastSync:exchange.lastSync};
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
  return !editing&&(!ui.modal||['exchange','read-complete'].includes(ui.modal.type));
}
function refreshSyncedView(){
  if(ui.chat){
    const p=getMaterial(ui.chat.pid),t=p?.chats.find(x=>x.id===ui.chat.thread.id);
    if(t)ui.chat.thread=t;else if(!p||ui.chat.thread.messages.length)ui.chat=null;
  }
  if(ui.modal?.type==='chat'){refreshChat();return;}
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
    const result=await client.sync(exchange.rows,exchange.hashes,(rows,id)=>archive.index(archive.materialize(rows,state),id,rows),()=>exchange.client===client,exchange.connections);
    if(exchange.client!==client)return;
    if(!canApplySync()&&(!manual||job)){exchange.note='已发送，结束编辑后接收更新';planSync(15000);return;}
    captureExchange();const rows=archive.fromRows(exchange.rows.values());
    archive.applyPacket(rows,archive.packet(result.map,client.account),client.account);
    const before=JSON.stringify([...exchange.rows.values()].sort(rowOrder));
    const after=JSON.stringify([...rows.values()].sort(rowOrder));
    if(before!==after)applyReplica(rows);
    if(after!==JSON.stringify([...result.map.values()].sort(rowOrder)))planSync(1500);
    exchange.connections=result.connections;exchange.hashes=result.hashes;exchange.lastSync={at:now(),head:result.head};exchange.note='已同步 '+new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
    captureExchange();await db.save(state);
    if(before!==after)refreshSyncedView();
  }catch(err){exchange.note='更改已留在本机。'+err.message;if(manual)toast(exchange.note,true);}
  finally{exchange.busy=false;syncIndicator();}
}
function rowOrder(a,b){const x=archive.mapKey(a.kind,a.id),y=archive.mapKey(b.kind,b.id);return x<y?-1:x>y?1:0;}
function syncIndicator(){
  for(const el of document.querySelectorAll('[data-sync-status]')){
    const value=exchange.note||(exchange.client?'已连接':'');
    el.textContent=value;el.hidden=!value;
  }
}
function updateCaption(){
  const edit=archive.latestUpdate(exchange.rows);
  return edit?archive.sourceNames[edit.source]+' · '+new Date(edit.at).toLocaleString('zh-CN',{hour12:false}):'暂无记录';
}
async function changeScope(scope,carry=null){
  await db.queue;const raw=await db.load(scope);
  const next=raw?sanitizeState(raw):freshState(false);db.scope=scope;
  const previous=state.settings;state=next;
  if(!raw){for(const k of ['model','apiBase','rememberKey','decision'])state.settings[k]=structuredClone(previous[k]);}
  loadExchange(raw?.exchange);
  if(!raw&&scope!=='guest')exchange.baseline=structuredClone(archive.project(next));
  if(carry){const m=archive.fromRows(exchange.rows.values());archive.applyPacket(m,carry,scope==='guest'?'':scope);applyReplica(m);}
  try{localStorage.setItem('yomu-active-profile-v1',scope);}catch{}
  ui.outputTaskId=null;ui.entry=null;ui.chat=null;ui.chatDrafts?.clear();ui.outputFocusIds=[];ui.search='';ui.readerId=null;ui.page='library';ui.transientTranslations.clear();
  if(ui.modal)closeModal();go('library');render(true);
}
function accountPanel(){
 const profile=exchange.client||exchange.owner?'@'+exchange.login+' / '+exchange.name:'当前设备';
 return '<section class="panel exchange-panel"><div class="panel-heading"><h2>学习档案同步</h2></div><p>'+esc(archive.sourceNames[readerSource()]+' · '+profile)+'</p><p class="field-help">最近学习变更 · '+esc(updateCaption())+'</p>'+(exchange.lastSync?.at?'<p class="field-help">上次成功同步 · '+esc(new Date(exchange.lastSync.at).toLocaleString('zh-CN',{hour12:false}))+'</p>':'')+'<div class="exchange-actions"><button class="button secondary small" data-action="exchange-open">'+icon('link')+'GitHub 同步</button><button class="button secondary small" data-action="exchange-import">'+icon('upload')+'导入学习更新或新闻</button></div></section>';
}
function exchangeDialog(){
 const on=!!exchange.client;
 const form='<form id="exchange-connect-form"><label class="field">私有仓库名称<input name="repo" value="'+esc(exchange.name)+'" required></label><label class="field">GitHub 细粒度令牌<input name="token" type="password" autocomplete="off" required></label><p class="field-help">仅选择自己的数据仓库，授予 Contents 读写权限。</p>'+(vaultAvailable()?'<label class="checkbox-row"><input type="checkbox" name="rememberToken">在此设备记住令牌</label>':'')+(!exchange.owner?'<label class="checkbox-row"><input type="checkbox" name="carry">将这台设备的学习记录合入我的账号</label>':'')+'<button class="button" type="submit">验证并连接</button></form>';
 const body=(on?'<p>已连接 <strong>@'+esc(exchange.login)+'</strong> / '+esc(exchange.name)+'</p>':form)+'<p role="status" data-sync-status hidden></p>';
 showModal('连接我的 GitHub',body,modalFooter((on?'<button class="button secondary" data-action="exchange-sync">立即同步</button>':'')+(on||exchange.owner?'<button class="button ghost" data-action="exchange-leave">退出并忘记令牌</button>':'')+'<button class="button secondary" data-action="close-modal">关闭</button>'),{type:'exchange'});syncIndicator();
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
 return '<section class="panel exchange-panel"><div class="panel-heading"><h2>学习偏好</h2></div><form id="agent-study-form">'+text('finished','读完一篇后，你想听到什么？')+'<p class="field-help">{title} 文章名 · {streak} 连续阅读天数 · {days} 总天数 · {words} 已读词次 · {passages} 篇 · {sentences} 句 · {learning} 学习中义项。也可以直接描述你喜欢的语气和内容。</p><label class="checkbox-row"><input type="checkbox" name="finishEnabled"'+(p.finishEnabled?' checked':'')+'>首次读完时回应</label><label class="checkbox-row"><input type="checkbox" name="afterReadPractice"'+(p.afterReadPractice?' checked':'')+'>读完后邀请我从三道题中选一道</label><details><summary>选材、练习和提醒偏好</summary>'+text('news','选新闻的指令')+text('practice','出题的指令')+text('schedule','定时选材或练习 · 可留空')+text('reminderWindow','允许提醒的时段和频率 · 可留空')+'<p class="field-help">将档案交给 Agent 后，可让它按这些偏好建立或调整提醒。</p><label class="field">学习时区<input name="timeZone" value="'+esc(p.timeZone)+'"></label></details>'+themePicker(p.theme,'study-theme')+'<button class="button secondary small" type="submit">保存学习偏好</button></form></section>';
}
function visibleQueue(){
 return Core.queueSlots(state).map(n=>n.pending).filter(t=>t&&!Core.replaceable(state,t));
}
function queuePanel(){
 const queue=visibleQueue();
 let status='';
 if(queue.length<3){
   if(exchange.queueBusy)status='<p class="field-help" role="status">DeepSeek 正在出题…</p>';
   else if(!sessionKey)status='<button class="button secondary small" data-action="queue-config">设置 DeepSeek 以生成练习</button>';
   else if(exchange.queueError)status='<p class="field-help" role="status">'+esc(exchange.queueError)+'</p><button class="button secondary small" data-action="queue-retry">重试出题</button>';
 }
 return '<section class="panel queue-panel"><div class="panel-heading"><h2>我的待做题</h2><span class="pill">'+queue.length+' / 3</span></div>'+queue.map(t=>'<button class="output-history-row" data-action="open-output" data-id="'+esc(t.id)+'"><span><strong>'+esc(t.title)+'</strong><small>'+esc(t.instruction)+'</small></span><span class="tiny-text">'+(t.draft?'有草稿':'待做')+'</span>'+icon('arrow')+'</button>').join('')+status+'</section>';
}
function refreshQueue(){
 for(const panel of document.querySelectorAll('.queue-panel'))panel.outerHTML=queuePanel();
}
async function fillStudy(pid='',finished=null){
 if(finished&&(finished.instruction||finished.practice)&&!ui.modal)finishDialog(finished);
 if(exchange.queueBusy||!sessionKey)return;
 const wants=!finished||finished.practice;
 if(!(wants&&Core.needsQueue(state).length)&&!(finished?.instruction&&!finished.answeredAt))return;
 exchange.queueBusy=true;exchange.queueError='';refreshQueue();
 const scope=db.scope,config={...state.settings},key=sessionKey;
 try{
   if(exchange.client&&!exchange.busy)await syncNow(false);
   if(scope!==db.scope)return;
   const event=finished&&state.history.finishHooks.find(e=>e.id===finished.id);
   const requests=wants?Core.ensureQueue(state,pid):[];
   if(event?.instruction&&!event.answeredAt)requests.push(Core.askFinish(state,event));
   for(const r of requests.filter(Boolean)){
     if(r.doneAt)continue;
     const {instructions,input}=Core.agentRequest(state,r);
     await withRetry(async()=>{
       const data=await callAI([{role:'system',content:instructions},{role:'user',content:JSON.stringify(input)}],{json:true,maxTokens:r.type==='queue'?4200:350,clientConfig:{config,key}});
       if(scope!==db.scope||!state.requests.some(x=>x.id===r.id&&!x.doneAt))return;
       Core.acceptReplies(state,{format:'yomu-replies',version:1,replies:[{id:r.id,data}]},exchange.owner,'deepseek');
     });
     await persist();
   }
 }catch(error){exchange.queueError=str(error.message,260)||'出题未完成。';}
 finally{
   exchange.queueBusy=false;refreshQueue();
   if(finished&&ui.modal?.type==='read-complete'){const event=state.history.finishHooks.find(e=>e.id===finished.id);if(event)finishDialog(event);}
 }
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
 if(top)top.insertAdjacentHTML('afterbegin','<button class="button secondary small exchange-export" data-action="exchange-export">'+icon('download')+'导出更新</button>');
 if(ui.page==='reader'){
   const header=$('#reader-menu .reader-menu-main'),toggle=header?.querySelector('.reader-assist-toggle');
   if(toggle)toggle.insertAdjacentHTML('beforebegin','<button class="reader-assist-toggle exchange-export" data-action="exchange-export">'+icon('download')+'导出更新</button>');
   const p=getMaterial(),source=p?.source;
   if(source){const node=$('.reader-page h1')||$('#main h1');node?.insertAdjacentHTML('afterend','<p class="news-byline"><a href="'+esc(source.url)+'" target="_blank" rel="noopener noreferrer">'+esc(source.publisher)+'</a> · '+esc(source.published)+' · '+(source.edition==='original'?'原文':'初级改写')+'</p>');}
 }
 if(ui.page==='data')$('#main .page-heading')?.insertAdjacentHTML('afterend','<p class="field-help recent-update">最近学习变更 · '+esc(updateCaption())+'</p>');
 if(ui.page==='settings'){const target=$('#settings-form');if(target)target.insertAdjacentHTML('afterend',accountPanel()+studyPanel());const field=$('#api-key')?.closest('.field');
   if(field&&readerSource()==='github-pages')field.insertAdjacentHTML('afterend','<button type="button" class="link-button" data-action="provider-import">从个人 HTML 导入密钥</button><input type="file" id="provider-import-file" accept=".html,.htm,text/html" hidden>');
   syncIndicator();}
 if(ui.page==='output'&&!ui.outputTaskId){$('#main .output-setup')?.insertAdjacentHTML('beforebegin',queuePanel());if(sessionKey&&!exchange.queueBusy&&!exchange.queueError&&Core.needsQueue(state).length)setTimeout(()=>{if(ui.page==='output'&&!ui.outputTaskId)fillStudy();},0);}
}
async function exchangeAction(action,el){
 if(action==='queue-config'){closeModal();go('settings');setTimeout(()=>$('#api-key')?.focus(),0);return true;}
 if(action==='queue-retry'){void fillStudy();return true;}
 if(action==='provider-import'){$('#provider-import-file')?.click();return true;}
 if(!action.startsWith('exchange-'))return false;
 if(action==='exchange-export'){exportUpdate();return true;}
 if(action==='exchange-open'){exchangeDialog();return true;}
 if(action==='exchange-import'){$('#backup-file').click();return true;}
 if(action==='exchange-sync'){await syncNow();return true;}
 if(action==='exchange-leave'){if(exchange.busy||exchange.queueBusy||job)throw Error('请等待当前操作结束。');captureExchange();await db.save(state);await githubVault('delete');exchange.client=null;clearTimeout(exchange.timer);await changeScope('guest');exchange.note='';toast('已回到本机档案。');return true;}
 if(action==='exchange-apply'){
   const pack=ui.exchangeImport;if(!pack)return true;
   if(pack.format==='yomu-replies'){
     const draft=sanitizeState(backupObject(state));Core.acceptReplies(draft,pack,exchange.owner);state=draft;
     captureExchange('import');await persist();closeModal();render(true);
   }else if(pack.format==='yomu-news'){const p=Core.importNews(state,pack);captureExchange('import');await persist();closeModal();go('read/'+encodeURIComponent(p.id));}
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
   exchange.busy=true;exchange.note='正在验证…';syncIndicator();
   try{const client=await github.connect(String(data.get('token')).trim(),String(data.get('repo')).trim());
     if(data.has('carry')&&exchange.importOwner&&exchange.importOwner!==client.account)throw Error('本机导入的数据属于另一个 GitHub 账号。');
     captureExchange();const carry=data.has('carry')&&!exchange.owner?archive.packet(exchange.rows):null;
     await db.save(state);await changeScope(client.account,carry);exchange.client=client;exchange.owner=client.account;exchange.login=client.login;exchange.name=client.name;exchange.note='已验证账号';captureExchange();await db.save(state);
     if(data.has('rememberToken')){try{await rememberGithub(String(data.get('token')).trim(),client);}catch(e){toast(e.message,true);}}else await githubVault('delete');
   }catch(e){exchange.note=e.message;syncIndicator();throw e;}finally{exchange.busy=false;}
   await syncNow();render(true);return true;
 }
 return false;
}
setInterval(()=>{
  if(!document.hidden&&exchange.client&&!exchange.busy&&state)syncNow(false);
},45000);
window.addEventListener('online',()=>{if(exchange.client)planSync(250);else void restoreGithubConnection();});
window.addEventListener('focus',()=>planSync(1000));
