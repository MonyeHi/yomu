// Turso lexicon graph (yomu-graph). The read-only token lives only in this
// browser's localStorage via providerOptions; it never enters the learning
// archive, backups, exports or source code.
const GRAPH_HOST='yomu-graph-monye.aws-ap-northeast-1.turso.io';
function graphToken(){return providerOptions().turso||'';}
function rememberGraphToken(token){rememberProvider('turso',String(token||'').trim(),!!String(token||'').trim());}
async function tursoQuery(sql,args=[],signal){
  const token=graphToken();if(!token)throw new Error('尚未填写 Turso 只读 token。');
  const stmt={sql};if(args.length)stmt.args=args.map(value=>({type:'text',value:String(value)}));
  const response=await fetch('https://'+GRAPH_HOST+'/v2/pipeline',{method:'POST',mode:'cors',redirect:'error',referrerPolicy:'no-referrer',credentials:'omit',cache:'no-store',
    headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},
    body:JSON.stringify({requests:[{type:'execute',stmt},{type:'close'}]}),signal});
  if(!response.ok)throw new Error(response.status===401||response.status===403?'Turso token 无效或无只读权限。':'Turso 查询失败（'+response.status+'）。');
  const data=await response.json(),first=data.results?.[0];
  if(first?.type==='error')throw new Error('Turso 查询失败：'+str(first.error?.message,200));
  const result=first?.response?.result;if(!result)return [];
  const cols=result.cols.map(c=>c.name);
  return result.rows.map(row=>Object.fromEntries(row.map((cell,i)=>[cols[i],cell?.value??null])));
}
// Candidate lookup for one batch of sentences (≤4). Windows cover 1–8
// chars including single-kanji words; the alias table adds generated
// inflections (読んで -> 読む) so活用形 surfaces find their lemma's senses.
// Candidates are capped at 500 and then trimmed to the prompt character
// budget by score, so graph_context stays near its previous volume while
// covering far more of the batch's words.
async function graphCandidatesForText(text,signal,{cap=500,maxChars=32000}={}){
  const surfaces=Core.graphSurfaceWindows(text);if(!surfaces.length)return [];
  const byWord=new Map();
  for(let i=0;i<surfaces.length;i+=400){
    const chunk=surfaces.slice(i,i+400),marks=chunk.map(()=>'?').join(',');
    const rows=await tursoQuery('SELECT a.term AS surface,a.kind AS alias_kind,a.word_uid,w.label AS lemma,s.uid AS sense_uid,s.gloss,s.pos,(SELECT MAX(common) FROM form WHERE word_uid=a.word_uid) AS common FROM alias a JOIN word w ON w.uid=a.word_uid JOIN sense s ON s.word_uid=a.word_uid WHERE a.term IN ('+marks+')',chunk,signal);
    for(const row of rows){
      if(!byWord.has(row.word_uid))byWord.set(row.word_uid,{surface:row.surface,surfaces:[],lemma:row.lemma||'',word_uid:row.word_uid,aliasKind:row.alias_kind,common:!!Number(row.common),readings:[],forms:[],senses:[]});
      const entry=byWord.get(row.word_uid);
      if(!entry.surfaces.includes(row.surface))entry.surfaces.push(row.surface);
      if(row.surface.length>entry.surface.length)entry.surface=row.surface;
      if(Number(row.common))entry.common=true;
      if(row.alias_kind==='writing')entry.aliasKind='writing';
      else if(row.alias_kind==='generated_inflection'&&entry.aliasKind==='reading')entry.aliasKind='generated_inflection';
      if(!entry.senses.some(x=>x.uid===row.sense_uid))entry.senses.push({uid:row.sense_uid,gloss:str(row.gloss,160),pos:str(row.pos,30)});
    }
  }
  const selected=Core.selectGraphCandidates([...byWord.values()],text,{cap,maxChars});
  // Written forms + readings only for the selected words: one more query,
  // and lemma/form indexing lets 読んでいました match 読む's senses.
  const wordUids=selected.map(c=>c.word_uid);
  for(let i=0;i<wordUids.length;i+=400){
    const chunk=wordUids.slice(i,i+400),marks=chunk.map(()=>'?').join(',');
    const forms=await tursoQuery('SELECT word_uid,kind,text,common FROM form WHERE word_uid IN ('+marks+')',chunk,signal);
    const byUid=new Map(selected.map(c=>[c.word_uid,c]));
    for(const row of forms){
      const entry=byUid.get(row.word_uid);if(!entry)continue;
      if(Number(row.common))entry.common=true;
      const list=row.kind==='reading'?entry.readings:entry.forms;
      if(!list.includes(row.text))list.push(row.text);
    }
  }
  return selected.map(entry=>({...entry,readings:entry.readings.slice(0,4),forms:entry.forms.slice(0,6),senses:entry.senses.slice(0,8)}));
}
// All 595 graph grammar points, fetched once and cached in memory; each
// batch fuzzy-matches trigger regexes (variants/contractions/edit
// distance) against its text and only the hit subset is fed to DeepSeek.
let graphGrammarCache=null;
async function graphGrammarRows(signal){
  if(graphGrammarCache)return graphGrammarCache;
  graphGrammarCache=await tursoQuery('SELECT uid,label,data FROM grammar',[],signal);
  return graphGrammarCache;
}
async function graphGrammarCandidatesForText(text,signal){
  const rows=await graphGrammarRows(signal);
  return Core.matchGrammarCandidates(rows,text);
}
// Graph recommend rows: frequency/register observations for the learner's
// own UID-mapped, not-yet-known vocabulary. Cached in memory only (never in
// the archive); any failure returns null and callers fall back to legacy.
let graphRowsCache=null;graphGrammarCache=null;
async function graphRecommendRows(signal){
  if(!graphToken())return null;
  const wordUids=[...new Set(state.learning
    .filter(x=>x.kind==='vocabulary'&&x.status!=='known'&&x.contextEnabled!==false)
    .map(x=>x.graphMapping?.wordUid||String(x.graphMapping?.uid||'').split(':sense:')[0])
    .filter(Boolean))].slice(0,800);
  if(!wordUids.length)return null;
  const key=wordUids.join(',');
  if(graphRowsCache&&graphRowsCache.key===key&&Date.now()-graphRowsCache.at<600000)return graphRowsCache.rows;
  const rows=[];
  for(let i=0;i<wordUids.length;i+=200){
    const chunk=wordUids.slice(i,i+200),marks=chunk.map(()=>'?').join(',');
    for(const row of await tursoQuery('SELECT word_uid,kind,rank,data FROM frequency WHERE word_uid IN ('+marks+')',chunk,signal)){
      let population=null;try{population=JSON.parse(row.data||'{}').rank_population;}catch{}
      rows.push({word_uid:row.word_uid,kind:row.kind,rank:Number(row.rank),population:Number(population)});
    }
  }
  graphRowsCache={key,at:Date.now(),rows};
  return rows.length?rows:null;
}
async function graphRecommendRowsOrNull(signal){
  try{return await graphRecommendRows(signal);}catch(error){if(signal?.aborted)throw error;return null;}
}
function renderGraphSettings(){
  const configured=!!graphToken();
  return '<section class="panel"><div class="panel-heading"><h2>图谱词表（Turso）</h2><span class="pill '+(configured?'':'neutral')+'">'+(configured?'已填写 token':'未配置')+'</span></div>'
    +'<p class="field-help">导入文章生成讲解前，按批查 yomu-graph 全量词表（候选上限 500、含单字词与活用形 alias）和 595 条图谱语法（触发式 fuzzy 筛选后只传命中子集），把义项/语法 UID 候选传给 DeepSeek 并锁定；新造语法未带候选 UID 或未复用已确认条目时进 audit 待你终审，不直接建档，句中讲解照常显示。推荐（选材目标与例句复现）优先图谱推荐：按学习状态 UID、词频语域与已有 connections 排序，最高优先级但非强制，材料自然性可覆盖。没有 token 或查询失败时降级原流程。</p>'
    +'<div class="field"><label for="turso-token">Turso 只读 token</label><input id="turso-token" name="tursoToken" type="password" autocomplete="off" spellcheck="false" placeholder="粘贴 yomu-graph 的只读 token" value="'+esc(graphToken())+'">'
    +'<p class="field-help">仅存于当前浏览器 localStorage；不进学习档案、备份、导出或同步。请只填只读 token，不要填平台管理 token。</p></div>'
    +'<div class="settings-save"><button class="button secondary small" type="button" data-action="test-graph">'+icon('link')+'保存并测试查询</button><span class="tiny-text">测试会查一次「支援金」</span></div>'
    +'<div id="graph-result" class="field-help" role="status" aria-live="polite"></div></section>';
}
async function testGraphConnection(){
  const input=$('#turso-token');rememberGraphToken(input?.value||'');
  const host=$('#graph-result');
  try{
    const rows=await tursoQuery("SELECT f.word_uid,s.uid AS sense_uid,s.gloss FROM form f JOIN sense s ON s.word_uid=f.word_uid WHERE f.text='支援金' LIMIT 1");
    let message=rows.length?'查询成功：支援金 → '+rows[0].sense_uid+'（'+rows[0].gloss+'）':'已连接，但词表中没有「支援金」。';
    graphRowsCache=null;graphGrammarCache=null;
    const recommendRows=await graphRecommendRowsOrNull();
    const top=recommendRows?Core.graphRecommend(state,{graphRows:recommendRows,limit:4}):[];
    if(top.length)message+=' 当前图谱推荐（最高优先级、非强制）：'+top.map(rec=>rec.item.lemma+'（'+rec.categoryLabel+'：'+rec.reasons.join('、')+'）').join('；')+'。';
    else if(recommendRows)message+=' 暂无可推荐的图谱条目，推荐按原流程。';
    if(host)host.textContent=message;
    toast('Turso 图谱查询可用。');
  }catch(error){if(host)host.textContent=error.message;toast(error.message,true);}
}
