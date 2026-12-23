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
function graphSurfaceWindows(text){
  const windows=new Set(),runs=String(text||'').normalize('NFKC').match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]+/gu)||[];
  for(const run of runs){const chars=[...run];
    for(let i=0;i<chars.length;i++)for(let len=2;len<=8&&i+len<=chars.length;len++)windows.add(chars.slice(i,i+len).join(''));
    if(chars.length===1)windows.add(run);
  }
  return [...windows].sort((a,b)=>b.length-a.length).slice(0,600);
}
// Look up candidate senses for surfaces occurring in the article. Returns
// [{surface,word_uid,readings:[],senses:[{uid,gloss,pos}]}] longest first.
async function graphCandidatesForText(text,signal){
  const surfaces=graphSurfaceWindows(text);if(!surfaces.length)return [];
  const byWord=new Map();
  for(let i=0;i<surfaces.length;i+=200){
    const chunk=surfaces.slice(i,i+200),marks=chunk.map(()=>'?').join(',');
    const rows=await tursoQuery('SELECT f.text AS surface,f.kind AS form_kind,f.word_uid,s.uid AS sense_uid,s.gloss,s.pos FROM form f JOIN sense s ON s.word_uid=f.word_uid WHERE f.text IN ('+marks+')',chunk,signal);
    for(const row of rows){
      const key=row.surface+'|'+row.word_uid;
      if(!byWord.has(key))byWord.set(key,{surface:row.surface,word_uid:row.word_uid,readings:[],senses:[]});
      const entry=byWord.get(key);
      if(!entry.senses.some(s=>s.uid===row.sense_uid))entry.senses.push({uid:row.sense_uid,gloss:str(row.gloss,160),pos:str(row.pos,30)});
    }
    const readings=await tursoQuery('SELECT word_uid,text FROM form WHERE kind=\'reading\' AND word_uid IN (SELECT word_uid FROM form WHERE text IN ('+marks+'))',chunk,signal);
    for(const entry of byWord.values())for(const r of readings)if(r.word_uid===entry.word_uid&&!entry.readings.includes(r.text))entry.readings.push(r.text);
  }
  return [...byWord.values()].sort((a,b)=>b.surface.length-a.surface.length||a.surface.localeCompare(b.surface)).slice(0,120)
    .map(entry=>({...entry,readings:entry.readings.slice(0,4),senses:entry.senses.slice(0,8)}));
}
// Graph recommend rows: frequency/register observations for the learner's
// own UID-mapped, not-yet-known vocabulary. Cached in memory only (never in
// the archive); any failure returns null and callers fall back to legacy.
let graphRowsCache=null;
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
    +'<p class="field-help">导入文章生成讲解前，先查 yomu-graph 全量词表，把义项 UID 候选传给 DeepSeek 并锁定；查不到的词进 audit 待你确认，不直接建档。推荐（选材目标与例句复现）优先图谱推荐：按学习状态 UID、词频语域与已有 connections 排序，最高优先级但非强制，材料自然性可覆盖。没有 token 或查询失败时降级原流程。</p>'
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
    graphRowsCache=null;
    const recommendRows=await graphRecommendRowsOrNull();
    const top=recommendRows?Core.graphRecommend(state,{graphRows:recommendRows,limit:4}):[];
    if(top.length)message+=' 当前图谱推荐（最高优先级、非强制）：'+top.map(rec=>rec.item.lemma+'（'+rec.categoryLabel+'：'+rec.reasons.join('、')+'）').join('；')+'。';
    else if(recommendRows)message+=' 暂无可推荐的图谱条目，推荐按原流程。';
    if(host)host.textContent=message;
    toast('Turso 图谱查询可用。');
  }catch(error){if(host)host.textContent=error.message;toast(error.message,true);}
}
