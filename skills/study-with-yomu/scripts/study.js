function createStudyTools(C) {
  const defaults = {
    news: '选一篇近期、可核实、与日常生活相关的新闻。优先选含有近期薄弱义项的材料。难度 N5–N4，正文在 1000 日文字符以内。',
    finished: '用简体中文自然地恭喜我读完《{title}》。告诉我已经连续阅读 {streak} 天、累计读了 {words} 词次和 {passages} 篇。只用两句话，然后邀请我从待做题中选一道。',
    practice: '每道题只做一件事，优先复用本篇词义和我最近输出困难的语法。三个提示逐级展开。',
    timeZone: 'Asia/Shanghai', finishEnabled:true, afterReadPractice:true, theme:'bamboo',
    schedule:'', reminderWindow:'',
    boardVideo:true, boardPrefetch:true, audioTranslationLang:'en', agentPrefs:''
  };
  function studyPrefs(raw={}) {
    const p={...defaults};
    for (const k of ['news','finished','practice','schedule','reminderWindow','agentPrefs']) if(typeof raw?.[k]==='string') p[k]=raw[k].slice(0,12000);
    for (const k of ['finishEnabled','afterReadPractice','boardVideo','boardPrefetch']) if(typeof raw?.[k]==='boolean') p[k]=raw[k];
    if(['bamboo','paper','indigo'].includes(raw?.theme)) p.theme=raw.theme;
    if(['en','zh'].includes(raw?.audioTranslationLang)) p.audioTranslationLang=raw.audioTranslationLang;
    try { if(raw?.timeZone){new Intl.DateTimeFormat('en',{timeZone:raw.timeZone});p.timeZone=raw.timeZone;} } catch {}
    return p;
  }
  function studyProgress(s, at=new Date().toISOString()) {
    const {timeZone}=studyPrefs(s.settings.study);
    const calendar=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});
    function day(iso) {
      const stamp=Date.parse(iso); if(!Number.isFinite(stamp))return null;
      const parts=Object.fromEntries(calendar.formatToParts(stamp).map(x=>[x.type,x.value]));
      return Date.UTC(+parts.year,+parts.month-1,+parts.day)/86400000;
    }
    const days=new Set([...s.history.sentences,...s.history.passages].map(x=>day(x.at)).filter(x=>x!==null));
    let n=day(at),streak=0; if(!days.has(n))n--;while(days.has(n--))streak++;
    const counts=C.stats(s);
    return {streak,days:days.size,passages:counts.passages,words:counts.words,sentences:counts.sentences,learning:counts.learning,estimated:counts.estimated,timeZone};
  }
  function finishReadingEvent(s,p,at) {
    const prefs=studyPrefs(s.settings.study);
    const events=s.history.finishHooks||(s.history.finishHooks=[]);
    if(events.some(x=>x.id===p.id))return;
    const metrics=studyProgress(s,at), values={...metrics,title:p.title};
    const instruction=prefs.finished.replace(/\{(title|streak|days|passages|words|sentences|learning)\}/g,(_,k)=>String(values[k]));
    events.push({id:p.id,at,metrics,instruction:prefs.finishEnabled?instruction:'',reply:'',answeredAt:'',practice:prefs.afterReadPractice});
  }
  function materialSource(raw) {
    if(!raw)return null;
    let url;try {url=new URL(raw.url);} catch {return null;}
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null;
    return {url:url.href.slice(0,2500),publisher:String(raw.publisher||'').slice(0,140),published:String(raw.published||'').slice(0,32),edition:raw.edition==='original'?'original':'adapted'};
  }
  function importNews(s,pack) {
    if(pack?.format!=='yomu-news'||pack.version!==1||typeof pack.text!=='string'||!pack.text.trim()||[...pack.text].length>1000)throw Error('新闻包格式不符，正文须为 1–1000 个字符。');
    const source=materialSource(pack.source);
    if(!source?.publisher||! /^\d{4}-\d{2}-\d{2}/.test(source.published)||!['adapted','original'].includes(pack.source.edition))throw Error('请提供来源、原文链接、发布日期和版本类型。');
    const id=String(pack.id||''); if(!/^[A-Za-z0-9_-]{1,100}$/.test(id))throw Error('新闻包需要稳定的文章编号。');
    const existing=s.materials.find(p=>p.id===id);
    if(existing){if(existing.text!==pack.text||existing.source?.url!==source.url)throw Error('这份新闻包与已有文章编号冲突。');return existing;}
    const p=C.makeMaterial(String(pack.title||''),pack.text);p.id=id;p.source=source;
    const ids=p.sentences.filter(x=>C.hasLetters(x.text)).map(x=>x.id);
    if(!ids.length||!Array.isArray(pack.sentences)||pack.sentences.length!==ids.length||pack.sentences.some((x,i)=>x.id!==ids[i]||!String(x.translation||'').trim()))throw Error('阅读支持与原文句子或译文不一致。');
    C.applyAnalysis(s,p,pack,ids,{requireComplete:true,requireRuby:true,requireGrammar:true,grammarCandidates:[]});
    s.materials.push(p);return p;
  }
  function contentId(raw){let h=2166136261;for(const ch of JSON.stringify([raw.title,raw.instruction,raw.source_ja,raw.hints,raw.target_refs]))h=Math.imul(h^ch.codePointAt(0),16777619);return (h>>>0).toString(36);}
  const scenes=[
    ['说明自己的日常','写一句日语，向朋友说一件自己的日常小事。','先想谁在做这件事，再决定句末。','私は ____ 。'],
    ['回复朋友','朋友问起你的近况。用一句日语回应他。','先确定要传达的信息，再选用礼貌体或简体。','最近、____ 。'],
    ['描述眼前的事','用一句日语描述今天看到或想到的一件事。','先选定时间或地点，再补上要表达的事。','今日は ____ 。'],
    ['写一条留言','给明天的自己留一句简短日语。','把要记住的事情放在句末。','明日、____ 。'],
    ['分享小发现','用一句日语告诉同学你刚发现的一件事。','可以用一句简单的陈述句。','さっき、____ 。'],
    ['讲起昨天','朋友问昨天怎么样，用一句日语回答。','留意句末是否需要过去式。','昨日、____ 。']
  ];
  function slots(s) {
    const epoch=s.output.epoch;
    const practiced=t=>Number(!!(t.draft||t.maxHintLevel||s.output.attempts.some(a=>a.taskId===t.id)));
    return [0,1,2].map(slot=>{
      const rows=s.output.tasks.filter(t=>t.epoch===epoch&&t.queueSlot===slot).sort((a,b)=>b.queueRound-a.queueRound||Number(b.status!=='active')-Number(a.status!=='active')||practiced(b)-practiced(a)||a.id.localeCompare(b.id));
      const last=rows[0],pending=last?.status==='active'?last:null;
      const round=pending?last.queueRound:(last?.queueRound||0)+1;
      return {slot,round,id:'q-'+epoch+'-'+slot+'-'+round,pending};
    });
  }
  function queueContext(s,pid='') {
    const ctx=C.outputCandidates(s);
    const material=s.materials.find(p=>p.id===pid);
    if(material){
      const related=new Set(C.materialItems(s,material).map(x=>x.id));
      const nearby=new Set();
      for(const {a,b} of C.teachingLinks(s)){
        if(related.has(a.id))nearby.add(b.id);
        if(related.has(b.id))nearby.add(a.id);
      }
      const rank=row=>related.has(ctx.refs[row.ref])?2:nearby.has(ctx.refs[row.ref])?1:0;
      ctx.rows.sort((a,b)=>rank(b)-rank(a));
    }
    return ctx;
  }
  function installQueue(s,planned,ctx,items,pid='',origin='agent') {
    if(items.length!==planned.length)throw Error('待做题数量不完整。');
    const fresh=slots(s), ids=new Set(), staged={...s,output:{...s.output,tasks:[...s.output.tasks]}},added=[];
    for(const plan of planned){
      const index=items.findIndex(x=>x.slot===plan.slot);
      if(index<0||ids.has(index))throw Error('题目槽位缺失或重复。');ids.add(index);
      if(fresh[plan.slot].pending||fresh[plan.slot].id!==plan.id)continue;
      const raw=items[index];const type=Object.hasOwn(C.OUTPUT_TYPES,raw.type)?raw.type:ctx.type;
      for(const other of added)C.assertDifferentOutputTask(raw,other);
      const task=C.makeOutputTask(staged,raw,{...ctx,type,focusRefs:[]});
      Object.assign(task,{id:plan.id+'-'+contentId({...raw,target_refs:task.targets.map(t=>t.recordId)}),queueSlot:plan.slot,queueRound:plan.round,materialId:pid,origin:origin==='local'?'local':origin==='deepseek'?'deepseek':'agent'});
      added.push(task);
    }
    s.output.tasks.push(...added);return added;
  }
  function localQueue(s,pid='') {
    const needs=slots(s).filter(x=>!x.pending);if(!needs.length)return [];
    let ctx=queueContext(s,pid);
    if(!ctx.rows.length){
      // Generic beginner exercises can run without adding invented learning records.
      const starters=[
        ['自我介绍','第一次见面，用一句日语介绍自己的名字。',['名前（なまえ）是“名字”。','可以用礼貌的判断句。','私は ____ です。']],
        ['介绍住处','用一句日语告诉朋友你住在哪里。',['住む（すむ）是“住”。','地点后可以用「に」。','____ に住んでいます。']],
        ['喜欢的食物','用一句日语说你喜欢吃什么。',['好き（すき）表示喜欢。','要说喜欢什么，可以用「が」。','____ が好きです。']]
      ];
      return needs.map(n=>{
        const index=(n.slot+n.round-1)%3,[title,instruction,hints]=starters[index],at=new Date().toISOString();
        const t={id:n.id+'-starter',epoch:s.output.epoch,createdAt:at,updatedAt:at,status:'active',type:'reply',difficulty:1,title,instruction,hints,requirements:[],source_ja:'',targets:[],draft:'',hintLog:[],maxHintLevel:0,hintsVisible:false,feedbackSeen:false,queueSlot:n.slot,queueRound:n.round,materialId:pid,origin:'local',starter:true};s.output.tasks.push(t);return t;
      });
    }
    const raws=needs.map(n=>{
      const i=(n.slot+3*(n.round-1)),row=ctx.rows[i%ctx.rows.length],scene=scenes[(n.slot+n.round-1)%scenes.length];
      return {slot:n.slot,type:'reply',title:scene[0],instruction:scene[1]+' 试着表达「'+row.sense+'」这一层意思。',requirements:[],hints:[row.term+'（'+(row.reading||row.meaning)+'）',scene[2],scene[3]],target_refs:[row.ref],local:true};
    });
    return installQueue(s,needs,ctx,raws,pid,'local');
  }
  function themedReview(s,p,theme=studyPrefs(s.settings.study).theme) {
    const palette={paper:['#f5f1e9','#fffdfa','#312922','#8b633f','#ede2d2'],bamboo:['#edf2e6','#fffffa','#25392d','#416649','#d9e7ce'],indigo:['#141b30','#202b45','#eef1ff','#bcc8ff','#34415f']}[theme]||['#f5f1e9','#fffdfa','#312922','#8b633f','#ede2d2'];
    const [bg,sheet,ink,accent,soft]=palette;
    const css='@media screen{body,.toolbar{background:'+bg+';color:'+ink+'}main,.chapter,.cover,.word-review-card,.grammar-card,.chat-thread{background:'+sheet+';color:'+ink+'}.cover{border-top:6px solid '+accent+'}.chapter h2,.toc a,.word,.cover h1,h3,.japanese,rt,small,.translation,.muted,.subtitle,.number,.eyebrow{color:'+accent+'}.summary,.sentence-hints,.answer-note,.answer-example,.tags span,.state,.note,blockquote{background:'+soft+';color:'+ink+'}.toc,.sentence,.chapter,.word-review-card,.grammar-card{border-color:'+soft+'}}';
    const related=s.output.tasks.filter(t=>t.materialId===p.id),e=C.esc;
    const exercises=related.map(t=>'<article class="word-review-card"><h3>'+e(t.title)+'</h3><p>'+e(t.instruction)+'</p>'+C.outputAttempts(s,t.id).map(a=>'<blockquote>'+e(a.answer)+'</blockquote><p>'+e(a.review?.feedback||'待批改')+'</p>').join('')+'</article>').join('');
    const hook=s.history.finishHooks?.find(x=>x.id===p.id);
    const extra=(p.source?'<p>'+e(p.source.publisher)+' · '+e(p.source.published)+' · '+(p.source.edition==='original'?'原文':'初级改写')+' <a href="'+e(p.source.url)+'">新闻来源</a></p>':'')+(hook?.reply?'<p>'+e(hook.reply)+'</p>':'')+exercises;
    return C.buildReviewHTML(s,p).replace('</style>','</style><style>'+css+'</style>').replace('<footer class="book-footer">',(extra?'<section class="chapter"><h2>这篇的学习记录</h2>'+extra+'</section>':'')+'<footer class="book-footer">');
  }
  return {studyPrefs,studyProgress,finishReadingEvent,materialSource,importNews,queueSlots:slots,queueContext,installQueue,localQueue,themedReview};
}
if(typeof module!=='undefined'&&module.exports) module.exports=createStudyTools;
