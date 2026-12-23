const $ = selector => document.querySelector(selector);
const icon = name => '<svg class="icon" aria-hidden="true"><use href="#i-'+name+'"></use></svg>';
const fmt = n => new Intl.NumberFormat('zh-CN').format(n || 0);
const fmtDate = date => {try {return new Date(date).toLocaleDateString('zh-CN',{month:'2-digit',day:'2-digit'});}catch{return '';}};
const dateKey = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
let state, sessionKey='', job=null, toastTimer, lastFocus=null, activityAt=Date.now();
const ui={page:'library',readerId:null,filter:'all',search:'',learningKind:'all',learningStatus:'all',learningSearch:'',learningPage:1,modal:null,selection:null,transientTranslations:new Set(),lastError:'',storageError:'',saving:false};
const activityId=uid();
const db={scope:'guest',handle:null,mode:'memory',status:'正在检查自动保存…',queue:Promise.resolve(),
  async open(){
    try {
      this.handle=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('yomu-reader-local-v1',1);let done=false;
        const timer=setTimeout(()=>{done=true;reject(new Error('存储检查超时'));},4000);
        request.onupgradeneeded=()=>request.result.createObjectStore('data');
        request.onsuccess=()=>{if(done){request.result.close();return;}clearTimeout(timer);resolve(request.result);};
        request.onerror=()=>{clearTimeout(timer);reject(request.error);};
        request.onblocked=()=>{clearTimeout(timer);reject(new Error('另一个窗口正在使用数据，请关闭后重试。'));};
      });this.mode='idb';this.status='自动保存已就绪';return;
    } catch { /* A local-file browser may disallow IndexedDB. */ }
    try{localStorage.setItem('yomu-probe','1');localStorage.removeItem('yomu-probe');this.mode='local';this.status='自动保存已就绪';}
    catch{this.status='当前打开方式无法自动保存';}
  },
  async load(scope=this.scope){
    let value=null;
    if(this.mode==='idb') value=await new Promise((resolve,reject)=>{const r=this.handle.transaction('data','readonly').objectStore('data').get(scope==='guest'?'state':'state:'+scope);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    if(!value) {try{value=localStorage.getItem(scope==='guest'?'yomu-reader-state-v1':'yomu-reader-state:'+scope);}catch{}}
    return value?JSON.parse(value):null;
  },
  save(value,scope=this.scope){
    const serialized=JSON.stringify(value);
    this.queue=this.queue.catch(()=>{}).then(async()=>{
      if(this.mode==='idb'){
        try{await new Promise((resolve,reject)=>{const t=this.handle.transaction('data','readwrite');t.objectStore('data').put(serialized,scope==='guest'?'state':'state:'+scope);t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||new Error('保存已中断'));});return;}
        catch(error){try{localStorage.setItem(scope==='guest'?'yomu-reader-state-v1':'yomu-reader-state:'+scope,serialized);this.mode='local';this.status='自动保存已就绪';return;}catch{throw error;}}
      }
      if(this.mode==='local'){localStorage.setItem(scope==='guest'?'yomu-reader-state-v1':'yomu-reader-state:'+scope,serialized);return;}
      throw new Error('当前浏览器未提供可用的本地存储，请导出备份保存进度。');
    });return this.queue;
  }
};
function toast(message,error=false){const box=$('#toast');box.textContent=message;box.className='toast'+(error?' error':'');box.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>box.hidden=true,error?7500:4000);}
function showStorageStatus(){
  const warning=ui.storageError|| (db.mode==='memory'?'当前打开方式不支持自动保存。离开前请导出 JSON 备份；也可以导出含进度的应用副本。':'');
  $('#storage-alert').innerHTML=warning?'<div class="storage-warning">'+icon('info')+' '+esc(warning)+' <button class="link-button" data-action="backup">导出备份</button></div>':'';
}
function persist(){
  state.updatedAt=now();ui.saving=true;
  captureExchange();planSync();return db.save(state).then(()=>{ui.storageError='';ui.saving=false;showStorageStatus();}).catch(error=>{ui.storageError='自动保存失败：'+str(error?.message,180)+'。当前数据仍在本页，请先导出备份。';ui.saving=false;showStorageStatus();});
}
function getMaterial(id=ui.readerId){return state.materials.find(x=>x.id===id);}
function storeReadingPosition(p){p.lastReadAt=now();try{localStorage.setItem('yomu-reading-position-v1',JSON.stringify({stateId:state.id,materialId:p.id,sentenceId:p.lastSentence,at:p.lastReadAt}));}catch{}}
function rememberReadingPosition(){if(!state||ui.page!=='reader')return;const p=getMaterial();if(!p)return;if(!ui.modal){const blocks=[...document.querySelectorAll('.sentence-block')],padding=parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)||0,margin=blocks[0]?parseFloat(getComputedStyle(blocks[0]).scrollMarginTop)||0:0,cutoff=Math.max(100,padding+margin+1),visible=blocks.find(x=>x.getBoundingClientRect().bottom>cutoff);if(visible)p.lastSentence=visible.dataset.sid;}storeReadingPosition(p);persist();}
function restoreReadingPosition(){try{const cached=JSON.parse(localStorage.getItem('yomu-reading-position-v1')||'null'),p=cached?.stateId===state.id?getMaterial(cached.materialId):null;if(p&&cached.at>=(p.lastReadAt||'')&&typeof cached.at==='string'){p.lastReadAt=str(cached.at,40);if(p.sentences.some(x=>x.id===cached.sentenceId))p.lastSentence=cached.sentenceId;return true;}}catch{}return false;}
function meaningful(p){return p.sentences.filter(x=>hasLetters(x.text));}
function progress(p){const total=meaningful(p).length;const done=p.readIds.filter(id=>p.sentences.some(x=>x.id===id&&hasLetters(x.text))).length;return {total,done,percent:total?Math.round(done/total*100):0};}
function go(hash){if(location.hash===hash) route();else location.hash=hash;}
function route(){
  if(typeof saveOutputDraft==='function'){saveOutputDraft();if(ui.page==='output')persist();}
  if(ui.modal) closeModal();
  const hash=location.hash.slice(1);ui.readerId=null;ui.outputTaskId=null;
  if(hash.startsWith('read/')){const id=decodeURIComponent(hash.slice(5));if(getMaterial(id)){ui.page='reader';ui.readerId=id;}else ui.page='library';}
  else if(hash==='output'||hash.startsWith('output/')){ui.page='output';ui.outputTaskId=hash.startsWith('output/')?decodeURIComponent(hash.slice(7)):null;}
  else ui.page=['data','settings'].includes(hash)?hash:'library';
  ui.readerMenuVisible=true;ui.readerConfigOpen=false;stopSpeech();render();window.scrollTo(0,0);activityAt=Date.now();
  const p=getMaterial();if(p){storeReadingPosition(p);persist();if(p.lastSentence)requestAnimationFrame(()=>document.getElementById('read-'+p.lastSentence)?.scrollIntoView({block:'start'}));}
}
function navHTML(mobile=false){return [['library','book','阅读书架','01'],['output','edit','输出练习','02'],['data','seed','学习档案','03'],['settings','spark','AI 工作台','04']].map(([id,i,label,n])=>
  '<a href="#'+id+'" class="'+(mobile?'':'nav-item ')+((ui.page==='reader'?'library':ui.page)===id?'active':'')+'"'+((ui.page==='reader'?'library':ui.page)===id?' aria-current="page"':'')+'>'+icon(i)+'<span>'+label+'</span>'+(mobile?'':'<span class="tiny">'+n+'</span>')+'</a>').join('');}
function render(preserveScroll=false){
  if(!state)return;const scroll=window.scrollY;
  $('#side-nav').innerHTML=navHTML();$('#bottom-nav').innerHTML=navHTML(true);
  const pageName={library:'阅读书架',reader:'阅读时光',data:'学习档案',output:'输出练习',settings:'AI 工作台'}[ui.page];
  $('#topbar').innerHTML='<div class="topbar-title"><span class="brand-mark mobile-mark">読</span><strong>'+pageName+'</strong><span class="hide-mobile"> / 属于你的日语阅读空间</span></div><div class="topbar-right"><span class="pill">'+icon('seed')+esc(state.profile.level)+'</span>'+(ui.page==='settings'?'<span class="pill neutral hide-mobile">'+icon('shield')+'本地优先</span>':'<button class="button secondary small" data-action="study-menu">'+icon('plus')+'开始学习</button>')+'</div>';
  $('#topbar .topbar-right').insertAdjacentHTML('afterbegin','<button class="icon-button history-global" data-action="history" aria-label="打开对话" title="阅读对话">'+icon('chat')+'</button>');
  const mark=$('.topbar-title .brand-mark');if(innerWidth>700)mark.style.display='none';
  document.documentElement.style.setProperty('--jp-size',state.settings.fontSize+'px');
  $('#main').innerHTML=ui.page==='library'?renderLibrary():ui.page==='reader'?renderReader():ui.page==='data'?renderData():ui.page==='output'?renderOutput():renderSettings();
  mountExchange();showStorageStatus();mountReaderMenu();if(ui.page==='settings')mountDecisionSettings();
  if(preserveScroll)requestAnimationFrame(()=>window.scrollTo(0,scroll));
}
function statCards(){const t=stats(state);return '<div class="stats-row">'+[
  ['读完短文',fmt(t.passages),'篇','你的阅读足迹','book'],['已读词次',fmt(t.words),'次',t.estimated?'含未分析句子估算':'重复遇见，也是积累','eye'],
  ['学习中',fmt(t.learning),'项','词汇与语法一起生长','seed'],['阅读对话',fmt(t.chats),'轮','每个问题都值得留下','chat']
].map(([label,value,unit,caption,i])=>'<div class="stat-card"><div class="stat-top">'+label+icon(i)+'</div><div class="stat-value">'+value+'<span class="stat-unit">'+unit+'</span></div><div class="stat-caption">'+caption+'</div></div>').join('')+'</div>';}
function chartHTML(){
  const days=Array.from({length:7},(_,i)=>{const d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()-6+i);return {date:dateKey(d),label:['日','一','二','三','四','五','六'][d.getDay()]};});
  const counts=days.map(d=>state.history.sentences.filter(x=>dateKey(new Date(x.at))===d.date).length);const max=Math.max(1,...counts);
  return '<div class="week-chart" aria-label="最近七天已读句子数">'+days.map((d,i)=>'<div class="day-bar '+(i===6?'today':'')+'" title="'+d.date+' · '+counts[i]+' 句"><div class="bar" style="height:'+Math.max(5,counts[i]/max*57)+'px"></div><span>'+d.label+'</span></div>').join('')+'</div>';
}
function renderLibrary(){return '<div class="page-heading"><div><div class="eyebrow">YOUR READING CORNER</div><h1>从一小段开始。</h1><p class="subtle">不必一次读懂全部，每一页都有新的收获。</p></div><button class="button ghost small" data-action="data-tools">'+icon('more')+'资料管理</button></div>'+
  studyEntrancesHTML()+statCards()+
  '<div class="library-layout"><section><div class="section-title"><h2>我的书架<small>'+state.materials.length+' 篇短文</small></h2><span class="text-link">原文与讲解，自动保存在本地</span></div><div class="shelf-tools">'+[['all','全部'],['reading','阅读中'],['done','已读完']].map(([v,l])=>'<button class="filter-button '+(ui.filter===v?'active':'')+'" data-action="shelf-filter" data-value="'+v+'">'+l+'</button>').join('')+'<label class="search-field">'+icon('search')+'<input id="shelf-search" type="search" placeholder="搜索短文" aria-label="搜索短文" value="'+esc(ui.search)+'"></label></div><div class="passage-list" id="passage-list">'+passageListHTML()+'</div></section><aside class="library-aside"><section class="side-card"><h3>这周的阅读节奏</h3><p>每一小格，都是读过的句子。</p>'+chartHTML()+'<div class="offline-hint">'+icon('clock')+'按“读完本句”留下足迹，不把打开文章当作完成阅读。</div></section><section class="side-card"><div class="eyebrow">A LITTLE EVERY DAY</div><p class="jp-quote" lang="ja">少しずつ、<br>自分の言葉に。</p><p>把一点点日语，<br>慢慢变成自己的语言。</p><div class="offline-hint">'+icon('shield')+'删除文章，也会保留独立的词汇、语法和学习记录。</div></section></aside></div>';}
function passageListHTML(){
  const list=state.materials.filter(p=>(ui.filter==='all'||(ui.filter==='done'?!!p.completedAt:!p.completedAt))&&(!ui.search||(p.title+' '+p.text).toLowerCase().includes(ui.search.toLowerCase()))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  if(!list.length)return '<div class="empty-state">'+icon('book')+'<h3>'+(state.materials.length?'没有找到这篇短文':'你的下一页，等待开始')+'</h3><p>'+(state.materials.length?'换个关键词，或看看其他分类。':'粘贴一段日语，阅读与学习资料都会留在这里。')+'</p><button class="button secondary small" data-action="new-material">'+icon('plus')+'添加短文</button></div>';
  return list.map(p=>{const pr=progress(p);return '<article class="passage-card"><div class="passage-card-top"><a href="#read/'+encodeURIComponent(p.id)+'"><h3 class="passage-card-title" lang="ja">'+esc(p.title)+'</h3></a><button class="icon-button" data-action="material-options" data-id="'+esc(p.id)+'" aria-label="管理 '+esc(p.title)+'">'+icon('more')+'</button></div><p class="passage-preview" lang="ja">'+esc(p.text.replace(/\n/g,' '))+'</p><div class="passage-meta"><span class="meta-pair">'+icon('book')+fmt([...p.text.replace(/\s/g,'')].length)+' 字</span><span class="meta-pair">'+icon('clock')+fmtDate(p.createdAt)+'</span><span class="pill '+(!p.analysis?.completed?'neutral':'')+'">'+(p.analysis?.completed?'注释已保存':p.analysis?.sentences.length?'部分注释':'待 AI 分析')+'</span>'+(p.demo?'<span class="pill amber">内置示例</span>':'')+'</div><div class="passage-foot"><div class="progress-wrap"><div class="progress-rail"><span style="width:'+pr.percent+'%"></span></div><small>'+(p.completedAt?'已读完':pr.done+' / '+pr.total+' 句')+'</small></div><a class="button ghost small" href="#read/'+encodeURIComponent(p.id)+'">'+(p.completedAt?'再次阅读':'继续阅读')+icon('arrow')+'</a></div></article>';}).join('');
}
function renderedToken(t,index,sid){
  if(!hasLetters(t.surface))return esc(t.surface.replace(/^\n+|\n+$/g,''));
  if(!annotationCoverage(t.surface,{tokens:[t]}).complete)return unannotatedWordsHTML(t.surface,sid,index);
  const learned=findLearning(state,tokenItem(t));const st=learned?.status||'encountered';
  const baseline={'入门 / 假名':6,'N5–N4':5,'N3':4,'N2':3,'N1 及以上':2}[state.profile.level]||5;
  const difficulty=learned?.manualDefinition?learned.jlpt:t.jlpt;const harder=!difficulty||Number(difficulty.slice(1))<baseline;
  const review=needsReadingReview(learned);
  const klass=review?'needs-review':state.settings.hideKnown&&st==='known'?'known':st==='learning'?'learning':harder?'difficult':'';
  const sensePending=t.graphReview==='pending';
  const ruby=state.settings.furigana&&!(state.settings.hideKnown&&st==='known');
  return '<span class="token '+klass+(sensePending?' sense-pending':'')+'" role="button" tabindex="0" data-action="word" data-sid="'+esc(sid)+'" data-index="'+index+'"'+(sensePending?' title="AI 已选义项 · 待回顾（已默认生效）"':'')+' aria-label="查看 '+esc(t.surface)+(review?'，已读到 '+learned.seenCount+' 次，尚未掌握':'')+(sensePending?'，AI 已选义项待回顾，点击可确认或更换':'')+'">'+renderFurigana(t,ruby)+'</span>';
}
function unannotatedWordsHTML(text,sid,index=-1){return sourceUnits(text).map(unit=>unit.word?'<span class="token annotation-pending" role="button" tabindex="0" data-action="unannotated-word" data-sid="'+esc(sid)+'" data-index="'+index+'" data-start="'+unit.start+'" data-end="'+unit.end+'" aria-label="补全 '+esc(unit.text)+' 的注释">'+esc(unit.text)+'</span>':esc(unit.text)).join('');}
function renderAnnotatedReader(){
  let readerNumber=0;
  const p=getMaterial();if(!p)return renderLibrary();const pr=progress(p),items=materialItems(state,p);const vocab=items.filter(x=>x.kind==='vocabulary'),gram=items.filter(x=>isFormKind(x.kind));
  return readerMenuHTML(p)+'<div class="eyebrow">A PAGE OF JAPANESE</div><h1 class="reader-title" lang="ja">'+esc(p.title)+'</h1><div class="badge-row"><span class="pill">'+esc(state.profile.level)+'</span><span class="tiny-text">'+fmt([...p.text.replace(/\s/g,'')].length)+' 字 · '+pr.total+' 句</span><span class="pill '+(p.completedAt?'':'neutral')+'">'+(p.completedAt?'已读完':pr.done+' 句已读')+'</span>'+(p.demo?'<span class="pill amber">内置离线示例</span>':'')+'</div><div class="inline-legend"><span><i class="legend-mark"></i>值得留意</span><span><i class="legend-mark green"></i>学习中</span>'+(items.some(needsReadingReview)?'<span><i class="legend-mark red"></i>遇见 5 次仍未掌握</span>':'')+(arr(p.analysis?.sentences).some(a=>arr(a.tokens).some(t=>t.graphReview==='pending'))?'<span><i class="legend-mark violet"></i>AI 已选义项待回顾</span>':'')+'<span>点击词语，或长按选中一段文字提问</span></div>'+
  (p.analysisError?'<div class="notice error" style="margin-top:18px">'+icon('info')+'<p>'+esc(p.analysisError)+'</p><button data-action="analyze" data-id="'+esc(p.id)+'">继续分析</button></div>':'')+
  (!p.analysis?.completed?'<div class="notice" style="margin-top:18px">'+icon('spark')+'<p>'+(p.analysis?.sentences.length?'已有部分注释。继续分析会从尚未完成的句子开始。':'原文已保存。分析后将添加读音、辞书形、中文译文和语法提示。')+'</p><button data-action="analyze" data-id="'+esc(p.id)+'">'+(p.analysis?.sentences.length?'继续分析':'分析短文')+'</button></div>':'')+
  '<div class="reader-layout"><article class="reading-paper"><div id="reader-content" lang="ja">'+p.sentences.map((sent,i)=>{
    if(!hasLetters(sent.text))return '<div class="passage-line-break" aria-hidden="true">'+esc(sent.text)+'</div>';
    const a=p.analysis?.sentences.find(x=>x.id===sent.id);const read=p.readIds.includes(sent.id);const translated=state.settings.translations||ui.transientTranslations.has(sent.id);
    return '<section class="sentence-block '+(read?'read':'')+'" id="read-'+esc(sent.id)+'" data-sid="'+esc(sent.id)+'"><div class="sentence-line">'+(a?a.tokens.map((t,j)=>renderedToken(t,j,sent.id)).join(''):unannotatedWordsHTML(sent.text,sent.id))+'</div>'+(a&&translated?'<p class="translation" lang="zh-CN">'+esc(a.translation||'本句尚未生成译文。')+'</p>':'')+(a?.grammar.length?'<div class="grammar-links" lang="zh-CN">'+a.grammar.map((g,j)=>'<button class="grammar-link'+(needsReadingReview(findLearning(state,g))?' needs-review':'')+'" data-action="grammar" data-sid="'+esc(sent.id)+'" data-index="'+j+'">'+esc(displayForm(g.lemma))+(g.auditPending?' · 待终审':'')+'</button>').join('')+'</div>':'')+'<div class="sentence-bottom" lang="zh-CN"><span class="sentence-number">'+String(++readerNumber).padStart(2,'0')+'</span><div class="sentence-actions">'+(a?'<button data-action="sentence-translation" data-sid="'+esc(sent.id)+'" aria-expanded="'+translated+'">'+icon('eye')+'译文'+'</button>':'')+'<button data-action="speak-sentence" data-sid="'+esc(sent.id)+'">'+icon('volume')+'朗读</button>'+(a?'<button data-action="open-board" data-sid="'+esc(sent.id)+'">'+icon('panel')+'白板</button>':'')+'<button data-action="sentence-chat" data-sid="'+esc(sent.id)+'">'+icon('chat')+'提问</button><button data-action="regenerate-sentence" data-sid="'+esc(sent.id)+'" title="重新生成本句的词语与语法注释" aria-label="重新生成第 '+readerNumber+' 句注释">'+icon('refresh')+'重做</button><button class="'+(read?'done':'')+'" data-action="mark-sentence" data-sid="'+esc(sent.id)+'" aria-pressed="'+read+'" title="'+(read?'设为未读':'标记为已读')+'">'+icon(read?'check':'eye')+(read?'已读':'未读')+'</button></div></div></section>';
  }).join('')+'</div><p class="reader-note">学习状态由你掌握。“已读”记录阅读进度，不会自动把词汇标成“已掌握”。</p><div class="reader-finish"><button class="button '+(p.completedAt?'secondary':'')+'" data-action="complete" data-id="'+esc(p.id)+'">'+icon(p.completedAt?'check':'book')+(p.completedAt?'已读完 · 导出复习册':'读完这篇短文')+'</button></div><p class="finish-note">'+(p.completedAt?'把原文、讲解和自己的问题，收进一份离线复习册。':'点击后将余下句子标记为已读，累计阅读只计一次。')+'</p></article><aside class="reader-right"><section class="side-card"><h3>'+icon('spark')+' 阅读提示</h3><div class="summary-text">'+esc(p.analysis?.summary||'先读读原文。AI 分析会结合你的学习档案，帮你找到值得留意的内容。')+'</div><div class="review-counters"><span>'+vocab.length+' 个词语</span><span>'+gram.length+' 个语法/搭配/句型/表达</span></div><div class="progress-wrap"><div class="progress-rail"><span style="width:'+pr.percent+'%"></span></div><small>'+pr.percent+'%</small></div></section><section class="side-card"><h3>读到这里，有个问题</h3><div class="reader-actions"><button class="button secondary small" data-action="open-chat" data-id="'+esc(p.id)+'">'+icon('chat')+'问问 AI 老师</button><button class="button ghost small" data-action="regenerate-passage" data-id="'+esc(p.id)+'">'+icon('refresh')+(p.analysis?.sentences.length?'重新生成全文注释':'生成全文注释')+'</button></div><p class="tiny-text" style="margin-top:12px">保存的讲解与对话可离线查看；新提问需要联网。</p></section><section class="side-card wide"><h3>这篇的阅读对话 <span class="tiny-text">'+p.chats.length+'</span></h3><div class="chat-threads">'+(p.chats.length?p.chats.slice().reverse().map(c=>'<button class="thread-button" data-action="chat-thread" data-pid="'+esc(p.id)+'" data-id="'+esc(c.id)+'">'+esc(c.title||'阅读提问')+'<small>'+c.messages.filter(m=>m.role==='assistant').length+' 轮讲解 · '+fmtDate(c.updatedAt)+'</small></button>').join(''):'<p>你问过的问题，会和这篇文章一起保存。</p>')+'</div></section></aside></div>';
}
function filteredLearning(){return state.learning.filter(x=>(ui.learningKind==='all'||x.kind===ui.learningKind)&&(ui.learningStatus==='all'||x.status===ui.learningStatus)&&(!ui.learningSearch||(x.lemma+' '+x.reading+' '+x.meaning+' '+x.notes+' '+x.pos+' '+x.jlpt+' '+(x.wordGroupLemma||'')).toLowerCase().includes(ui.learningSearch.toLowerCase()))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));}
function learningListHTML(){return learningRecordsHTML();}
// Defer-review UX for AI-picked graph senses: the pick is already in effect,
// reviewing it is optional and never blocks reading. Core.senseReviewItems /
// acceptSenseReview / replaceSense come from app.js; guard so the UI still
// renders (from state.learning directly) if they are not there yet.
function senseReviewEntry(x,fromCore){
  const rec=x?.record||x?.item||x||{};
  const m=rec.graphMapping||x?.graphMapping||{uid:x?.uid||'',origin:x?.origin||'',confidence:x?.confidence||'',reason:x?.reason||'',candidates:arr(x?.candidates),reviewStatus:x?.reviewStatus||''};
  return {id:rec.id||x?.id||'',lemma:rec.lemma||x?.lemma||'',reading:rec.reading||x?.reading||'',
    sense:rec.sense||x?.sense||'',meaning:rec.meaning||x?.meaning||'',mapping:m,fromCore:!!fromCore};
}
function senseReviewEntries(){
  let list=null;
  if(typeof Core!=='undefined'&&typeof Core.senseReviewItems==='function'){
    try{const out=Core.senseReviewItems(state);if(Array.isArray(out))list=out.map(x=>senseReviewEntry(x,true));}catch{list=null;}
  }
  if(!list)list=arr(state.learning).map(x=>senseReviewEntry(x,false));
  return list
    .filter(e=>e.id&&(e.mapping.reviewStatus==='pending'||(e.fromCore&&e.mapping.reviewStatus!=='accepted')))
    .map((e,i)=>[e.mapping.confidence==='low'?0:e.mapping.confidence==='high'?1:2,i,e])
    .sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(x=>x[2]);
}
function senseCurrentGloss(entry){
  const current=arr(entry.mapping.candidates).find(c=>c.uid===entry.mapping.uid);
  return current?.gloss||entry.sense||entry.meaning||'（未标注）';
}
function senseCandidateButtonsHTML(entry){
  const others=arr(entry.mapping.candidates).filter(c=>c.uid&&c.uid!==entry.mapping.uid);
  if(!others.length)return '<span class="tiny-text">没有其它候选义项</span>';
  return others.map(c=>'<button class="button ghost small sense-candidate" data-action="sense-replace" data-id="'+esc(entry.id)+'" data-uid="'+esc(c.uid)+'" aria-label="把「'+esc(displayForm(entry.lemma))+'」的义项换成「'+esc(c.gloss||c.uid)+'」">'+esc(c.gloss||c.uid)+(c.pos?' <span class="tiny-text">'+esc(c.pos)+'</span>':'')+'</button>').join('');
}
function senseReviewItemHTML(entry){
  const m=entry.mapping,conf=m.confidence==='low'?['low','低置信']:m.confidence==='high'?['high','高置信']:['','置信未标注'];
  return '<article class="sense-review-item"><div class="sense-review-main">'
    +'<div class="sense-review-head"><strong lang="ja">'+esc(displayForm(entry.lemma))+'</strong>'+(entry.reading?'<span lang="ja">'+esc(entry.reading)+'</span>':'')+'<span class="sense-confidence '+conf[0]+'">'+conf[1]+'</span></div>'
    +'<p class="sense-review-current">当前义项：<strong>'+esc(senseCurrentGloss(entry))+'</strong></p>'
    +(m.reason?'<p class="sense-review-reason">AI 理由：'+esc(m.reason)+'</p>':'')
    +'<div class="sense-candidates"><span class="tiny-text">换成：</span>'+senseCandidateButtonsHTML(entry)+'</div>'
    +'</div><div class="sense-review-actions"><button class="button secondary small" data-action="sense-accept" data-id="'+esc(entry.id)+'">就用这个</button></div></article>';
}
function senseReviewHTML(){
  const entries=senseReviewEntries();
  if(!entries.length)return '';
  const shown=entries.slice(0,30),low=shown.filter(e=>e.mapping.confidence!=='high'),high=shown.filter(e=>e.mapping.confidence==='high');
  const group=(label,list)=>list.length?'<h3 class="sense-review-group">'+label+' <span class="tiny-text">'+list.length+' 条</span></h3>'+list.map(senseReviewItemHTML).join(''):'';
  return '<section class="panel sense-review-panel"><div class="panel-heading"><h2>AI 已选义项 · 待回顾 <span class="tiny-text">'+entries.length+' 条</span></h2>'
    +'<button class="button secondary small" data-action="sense-accept-all">一键全接受</button></div>'
    +'<p class="field-help">这些义项已经默认生效，阅读和学习记录都在用它们；回顾完全可选，不处理也不会阻塞任何事。有空时逐条确认，或一键换成更贴合本句的义项。置信度低的排在前面。</p>'
    +group('低置信 · 建议先看',low)+group('高置信',high)
    +(entries.length>shown.length?'<p class="field-help">先显示置信度最低的 '+shown.length+' 条，其余 '+(entries.length-shown.length)+' 条处理后继续出现；「一键全接受」会处理全部 '+entries.length+' 条。</p>':'')
    +'</section>';
}
// Word-card badge block (mounted by mountEntryLearning in learning-ui.js).
// Accepts a learning record (graphMapping) or a raw token item (graph* fields).
function senseMappingHTML(item){
  const m=item?.graphMapping||((item?.graphReview||item?.graphSelection)
    ?{uid:item.graphUid||'',origin:item.graphSelection||'',confidence:item.graphConfidence||'',reason:item.graphReason||'',candidates:arr(item.graphCandidates),reviewStatus:item.graphReview||''}
    :null);
  if(!m)return '';
  if(m.origin==='user-edited')return '<div class="sense-mapping edited"><span class="sense-badge edited">义项已修改</span><span class="tiny-text">已按你的选择生效，AI 不会再覆盖。</span></div>';
  if(m.reviewStatus!=='pending')return '';
  const entry={id:item.id||'',lemma:item.lemma||'',sense:item.sense||'',meaning:item.meaning||'',mapping:m};
  return '<div class="sense-mapping pending"><span class="sense-badge">AI 已选 · 待回顾</span>'
    +'<p>这个义项已默认生效，不确认也不影响阅读；觉得不对时可换成其它候选。'+(m.confidence==='low'?'AI 对这次选择不太确定。':'')+'</p>'
    +(m.reason?'<p class="sense-review-reason">AI 理由：'+esc(m.reason)+'</p>':'')
    +(entry.id?'<div class="sense-candidates"><span class="tiny-text">换成：</span>'+senseCandidateButtonsHTML(entry)
      +'<button class="button secondary small" data-action="sense-accept" data-id="'+esc(entry.id)+'">就用这个义项</button></div>'
      :'<p class="tiny-text">保存为学习条目后，可在学习档案的「待回顾」里确认或更换。</p>')
    +'</div>';
}
function formAuditHTML(){
  const pending=arr(state.history.formAudit).filter(x=>x.status==='pending');
  if(!pending.length)return '';
  return '<section class="panel"><div class="panel-heading"><h2>待你终审的形式条目 <span class="tiny-text">'+pending.length+' 条</span></h2></div><p class="field-help">AI 生成未通过形式校验、或新造语法未带图谱候选 UID 且未复用已确认条目的形式候选，未建档（句中讲解照常显示）。逐条确认（按所示类别与规范形建档）或驳回。</p>'+pending.map(x=>'<article class="cleaner-row"><div><strong lang="ja">'+esc(x.form)+'</strong><p>'+esc(KIND_LABELS[x.kind]||x.kind)+(x.function?' · '+esc(x.function):'')+' · '+esc(x.meaning||'')+(x.surface?' · 原文「'+esc(x.surface)+'」':'')+'</p><small>'+esc(arr(x.issues).join('；'))+'</small></div><div><button class="button secondary small" data-action="audit-confirm" data-id="'+esc(x.id)+'">确认建档</button> <button class="button ghost small" data-action="audit-reject" data-id="'+esc(x.id)+'">驳回</button></div></article>').join('')+'</section>';
}
function renderData(){const t=stats(state);return '<div class="page-heading"><div><div class="eyebrow">WORDS BECOME YOURS</div><h1>每次遇见，都算积累。</h1><p class="subtle">独立保存你的词汇、语法、搭配、句型、表达与理解，不随文章一起消失。</p></div><button class="button secondary small" data-action="backup">'+icon('download')+'备份</button></div>'+statCards()+'<div class="data-layout"><section class="panel"><div class="panel-heading"><h2>我的学习词条 <span class="tiny-text">'+groupLearningRecords(state.learning).length+' 个</span></h2><div class="data-heading-actions"><button class="button secondary small" data-action="flashcards">闪卡复习</button><button class="button ghost small" data-action="record-cleaner">记录清理</button><button class="button secondary small" data-action="add-learning">'+icon('plus')+'添加</button></div></div><div class="learning-tools">'+[['all','全部'],['vocabulary','词汇'],['grammar','语法'],['collocation','搭配'],['pattern','句型'],['expression','表达']].map(([v,l])=>'<button class="filter-button '+(ui.learningKind===v?'active':'')+'" data-action="learning-kind" data-value="'+v+'">'+l+'</button>').join('')+'<select id="learning-status-filter" class="learning-state" style="margin-left:auto" aria-label="按学习状态筛选"><option value="all">全部状态</option>'+Object.entries(STATUS).map(([v,l])=>'<option value="'+v+'"'+(ui.learningStatus===v?' selected':'')+'>'+l+'</option>').join('')+'</select></div><input class="learning-search" id="learning-search" type="search" placeholder="搜索日语、读音、含义或笔记…" aria-label="搜索学习条目" value="'+esc(ui.learningSearch)+'"><div id="learning-list">'+learningListHTML()+'</div></section>'+formAuditHTML()+senseReviewHTML()+'<aside class="data-aside"><section class="side-card"><h3>我的阅读起点</h3><form id="profile-form" class="profile-list"><label>当前阅读水平<select name="level">'+['入门 / 假名','N5–N4','N3','N2','N1 及以上'].map(v=>'<option'+(state.profile.level===v?' selected':'')+'>'+v+'</option>').join('')+'</select></label><label>讲解语言<select name="language">'+['简体中文','English','日本語'].map(v=>'<option'+(state.profile.language===v?' selected':'')+'>'+v+'</option>').join('')+'</select></label><label>学习目标<textarea name="goal" rows="3" maxlength="1000">'+esc(state.profile.goal)+'</textarea></label><button class="button secondary small" type="submit">保存阅读偏好</button></form></section><section class="side-card"><h3>留下的阅读足迹</h3><div class="data-stats"><div><strong>'+fmt(t.known)+'</strong>已掌握</div><div><strong>'+fmt(t.sentences)+'</strong>已读句子</div><div><strong>'+fmt(t.minutes)+'</strong>阅读分钟</div></div><p>已读 '+fmt(t.characters)+' 字。'+(t.estimated?'其中 '+t.estimated+' 句尚未完成 AI 分词，词次暂按估算。':'词次按已保存的分词计数，包含重复出现。')+'</p><div class="offline-hint">'+icon('shield')+'删除文章后，累计足迹和学习档案仍会保留。</div></section></aside></div>';}
function renderAISettings(){const cfg=state.settings,t=stats(state);return '<div class="page-heading"><div><div class="eyebrow">YOUR AI, YOUR WAY</div><h1>让讲解，更懂你。</h1><p class="subtle">连接 DeepSeek，调整提示词，保留自己的学习方式。</p></div></div><div class="settings-layout"><div><form id="settings-form"><section class="panel"><div class="panel-heading"><h2>DeepSeek 连接</h2><span class="pill '+(sessionKey?'':'neutral')+'">'+(sessionKey?'已填写密钥':'尚未配置')+'</span></div><div class="field"><label for="api-key">API Key</label><div class="key-wrap"><input id="api-key" name="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="输入你的 DeepSeek API Key" value="'+esc(sessionKey)+'"><button class="icon-button" type="button" data-action="show-key" aria-label="显示或隐藏密钥">'+icon('eye')+'</button></div><p class="field-help">密钥直接用于你与 API 的连接；JSON 备份、复习册及应用副本均不包含密钥。</p></div><label class="checkbox-row"><input name="rememberKey" type="checkbox"'+(cfg.rememberKey?' checked':'')+'><span>在这台设备上记住密钥<small class="field-help" style="display:block">仅存于当前浏览器本地；不勾选则关闭页面后需要重新输入。</small></span></label><div class="field-row"><div class="field"><label for="api-base">API 地址</label><input id="api-base" name="apiBase" type="url" required value="'+esc(cfg.apiBase)+'"><p class="field-help">密钥会发送到这个地址。</p></div><div class="field"><label for="api-model">模型名称</label><input id="api-model" name="model" required list="models" value="'+esc(cfg.model)+'"><datalist id="models"><option value="deepseek-flash"><option value="deepseek-v4-pro"><option value="deepseek-chat"></datalist><p class="field-help">可手动填写账号支持的模型名称。</p></div></div><label class="checkbox-row"><input name="autoLearn" type="checkbox"'+(cfg.autoLearn?' checked':'')+'><span>生成回答时更新相关学习档案<small class="field-help" style="display:block">回答与学习更新在同一次请求完成。选词提问会直接记录学习需求；你确认的状态优先。</small></span></label><div class="settings-save"><button class="button secondary small" type="button" data-action="test-api">'+icon('link')+'保存并测试连接</button><span class="tiny-text">测试会发送一条很短的请求</span></div><div id="connection-result" class="field-help">'+esc(ui.lastError)+'</div></section>'+renderGraphSettings()+'<section class="panel"><div class="panel-heading"><h2>内置提示词</h2><button class="button ghost small" type="button" data-action="reset-prompts">恢复默认</button></div><p class="field-help" style="margin-bottom:18px">每项负责一个环节。阅读偏好和限量学习数据会自动附加。应用固定要求 JSON 内容块并以适合手机的段落显示。</p>'+[['analysis','阅读分析','读音、辞书形、译文和语法提示'],['chat','选词与阅读对话','解释选中内容，回答阅读中的问题'],['learning','学习档案更新','何时记录学习需求与独立义项'],['encoding','记忆编码','按密码本构造音序与词义场景'],['outputTask','输出任务出题','按已有义项生成短任务及三级提示'],['outputReview','输出任务检查','承认自然表达、逐目标核对并给出反馈']].map(([key,title,help])=>'<details class="prompt-details"><summary>'+title+'</summary><div class="field"><label class="tiny-text" for="prompt-'+key+'">'+help+'</label><textarea id="prompt-'+key+'" name="prompt_'+key+'" maxlength="15000">'+esc(cfg.prompts[key])+'</textarea></div></details>').join('')+'<div class="settings-save"><span class="tiny-text">原文与学习状态由应用保留，AI 只生成解释。</span><button class="button" type="submit">'+icon('check')+'保存 AI 设置</button></div></section></form><section class="panel"><h2>备份与离线文件</h2><p class="field-help">JSON 备份可恢复文章、对话、学习档案、输出任务与每次答案、进度、闪卡安排、义项合并记录、上下文开关、提示词和密码本。导入时按记录合并，重复记录不会重复累计。</p><div class="storage-actions" style="margin-top:17px"><button class="button secondary small" data-action="backup">'+icon('download')+'导出完整备份</button><button class="button secondary small" data-action="import">'+icon('upload')+'导入备份</button><button class="button secondary small" data-action="export-app">'+icon('book')+'导出含进度的应用副本</button></div><p class="field-help">应用副本仍可继续使用；单篇“复习册”则是排版固定、只读的离线电子书。</p></section><section class="panel danger-panel"><h2>清理阅读资料</h2><p class="field-help">移除全部文章及其 AI 对话。你的学习条目、笔记、阅读偏好、累计足迹和 AI 设置都会保留。词汇档案中的例句也会保留。</p><button class="button danger-ghost small" style="margin-top:13px" data-action="clear-materials">'+icon('trash')+'清空书架，保留学习档案</button></section></div><aside class="settings-aside"><section class="side-card"><h3>如何开始</h3><ol class="guide-list"><li>保存 HTML 到手机，从文件管理器用 Chrome 打开。</li><li>填写 API Key 并测试连接。</li><li>粘贴短文，保存并生成讲解。</li><li>阅读中点击词语，或选中一句话提问。</li><li>读完后导出复习册，再按需清理书架。</li></ol><button class="button ghost small" data-action="restore-demo">'+icon('book')+'添加内置示例</button></section><section class="side-card"><h3>本地保存状态</h3><p>'+esc(db.status)+'</p><div class="storage-detail"><div><span>书架文章</span><span>'+state.materials.length+' 篇</span></div><div><span>学习条目</span><span>'+state.learning.length+' 项</span></div><div><span>AI 请求</span><span>'+state.history.api.length+' 次</span></div><div><span>输入 / 输出 tokens</span><span>'+fmt(t.input)+' / '+fmt(t.output)+'</span></div></div><div class="offline-hint">'+icon('shield')+'本地文件改名、移动或浏览器清理数据后，可能需要导入备份。建议定期导出。</div></section><section class="side-card"><h3>离线时可以做什么</h3><p>阅读已保存原文、查看注释与对话、编辑学习档案、离线复习闪卡、记录已读进度、导出复习册和备份。<br><br>新生成讲解与提问需要联网。</p></section></aside></div>';}

/* UI_MORE */
