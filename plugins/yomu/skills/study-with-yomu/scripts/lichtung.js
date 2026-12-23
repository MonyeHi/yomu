'use strict';
// Lichtung whiteboard sync for the yomu skill.
//
// Default: update the real Lichtung graph.json in place (syncGraph below).
// Optional --html: the standalone board page (buildBoard/renderBoardHtml).
//
// Builds one named board from the learner's own archive records: nodes carry
// the graph UID (graphMapping.uid) when mapped, edges come from the synced
// Lichtung connections cache, an optional external connections file, and
// locally derived relations (成分 / 派生 / 近义 / 搭配 / 同词义项 / 词频).
// Every edge is labelled candidate or verified and carries its evidence, so
// the board never presents a guess as a fact. The board data file keeps node
// positions, so re-running the command updates the same board in place and
// preserves the layout; only new nodes get fresh slots.
const KIND_ORDER=['vocabulary','grammar','collocation','pattern','expression'];
const KIND_LABELS={vocabulary:'词汇',grammar:'语法',collocation:'搭配',pattern:'句型',expression:'表达'};
const STATUS_ORDER={learning:0,encountered:1,known:2};
const STATUS_LABELS={learning:'学习中',encountered:'已遇见',known:'已掌握'};
const EDGE_LABELS={component:'成分',derivation:'派生',synonym:'近义',collocation:'搭配',frequency:'词频',sense:'同词义项',linked:'已连接',branch:'分支',word_group:'词组',suggested:'建议连接'};
const CELL_W=196,CELL_H=88;
const str=(v,n=200)=>String(v??'').slice(0,n);
const kanjiOnly=s=>/^[\p{Script=Han}々]+$/u.test(s);
const hasKanji=s=>/[\p{Script=Han}々]/u.test(s);
// Lemma with pattern slots and form markers removed, for containment checks.
const bareForm=s=>str(s,120).replace(/〈[^〉]*〉/g,'').replace(/[〜～]/g,'');
// Kanji stem: leading kanji run plus any inner kanji, trailing kana dropped.
function stemOf(lemma){
 const s=bareForm(lemma);
 const m=s.match(/^[\p{Script=Han}々]+/u);
 return m?m[0]:'';
}
function boardFileStem(name){
 const safe=str(name,80).trim().replace(/[^\p{L}\p{N}_-]+/gu,'-').replace(/^-+|-+$/g,'');
 if(!safe)throw Error('白板名称不能为空');
 return safe;
}
function nodeOf(item){
 const uid=str(item.graphMapping?.uid,120),wordUid=str(item.graphMapping?.wordUid,120)||uid.split(':sense:')[0];
 return {
  id:item.id,uid,wordUid,
  lemma:str(item.lemma,120),reading:str(item.reading,120),
  gloss:str(item.sense||item.meaning,300),
  kind:str(item.kind,40)||'vocabulary',
  status:['learning','encountered','known'].includes(item.status)?item.status:'encountered',
  seenCount:Number(item.seenCount)||0,confidence:Number(item.confidence)||0,
  jlpt:str(item.jlpt,8),pos:str(item.pos,40),
 };
}
// Deterministic organization layout: one band per kind, grid inside the band,
// learning first. Prior positions win; new nodes take their grid slot or the
// next free slot to the right.
function layoutNodes(nodes,prior){
 const groups=new Map();
 for(const n of nodes){if(!groups.has(n.kind))groups.set(n.kind,[]);groups.get(n.kind).push(n);}
 const kinds=[...KIND_ORDER.filter(k=>groups.has(k)),...[...groups.keys()].filter(k=>!KIND_ORDER.includes(k)).sort()];
 const slots=new Map();let bandY=0;
 for(const kind of kinds){
  const list=groups.get(kind).slice().sort((a,b)=>(STATUS_ORDER[a.status]-STATUS_ORDER[b.status])||a.lemma.localeCompare(b.lemma,'ja')||a.id.localeCompare(b.id));
  const cols=Math.max(4,Math.min(12,Math.ceil(Math.sqrt(list.length*1.8))));
  list.forEach((n,i)=>slots.set(n.id,{x:(i%cols)*CELL_W,y:bandY+Math.floor(i/cols)*CELL_H}));
  bandY+=Math.ceil(list.length/cols)*CELL_H+CELL_H;
 }
 const occupied=new Set(),key=(x,y)=>Math.round(x/CELL_W)+':'+Math.round(y/CELL_H);
 for(const n of nodes){
  const kept=prior.get(n.id)||(n.uid&&prior.get('uid:'+n.uid));
  if(kept&&Number.isFinite(kept.x)&&Number.isFinite(kept.y)){n.x=Math.round(kept.x);n.y=Math.round(kept.y);occupied.add(key(n.x,n.y));}
 }
 for(const n of nodes){
  if(n.x!=null)continue;
  let {x,y}=slots.get(n.id);
  while(occupied.has(key(x,y)))x+=CELL_W;
  n.x=x;n.y=y;occupied.add(key(x,y));
 }
 return nodes;
}
function deriveEdges(nodes,{connections=null,external=null,frequency=null}={}){
 const byId=new Map(nodes.map(n=>[n.id,n]));
 const byUid=new Map(),byWordUid=new Map();
 for(const n of nodes){
  if(n.uid&&!byUid.has(n.uid))byUid.set(n.uid,n);
  if(n.wordUid){if(!byWordUid.has(n.wordUid))byWordUid.set(n.wordUid,[]);byWordUid.get(n.wordUid).push(n);}
 }
 const resolve=ref=>byId.get(ref)||byUid.get(ref)||byWordUid.get(ref)?.[0]||null;
 const edges=new Map();
 const add=(a,b,kind,status,evidence,weight=1)=>{
  if(!a||!b||a.id===b.id)return;
  const pair=[a.id,b.id].sort().join('|'),id=pair+'|'+kind,old=edges.get(id);
  if(old&&(old.status==='verified'||status==='candidate'))return;
  edges.set(id,{a:a.id,b:b.id,kind,label:EDGE_LABELS[kind]||kind,status,evidence:str(evidence,240),weight:Number(weight)||1});
 };
 // 1. Synced Lichtung connections cache (links are [id,id,kind,weight]).
 for(const link of connections?.links||[]){
  const [a,b,kind,weight]=Array.isArray(link)?link:[link.a,link.b,link.kind,link.weight];
  const mapped=['linked','branch','word_group','suggested'].includes(kind)?kind:'linked';
  add(resolve(a),resolve(b),mapped,mapped==='suggested'?'candidate':'verified','Lichtung connections 同步缓存',weight);
 }
 // 2. External connections file (graph-connections.json and friends).
 const externalEdges=Array.isArray(external)?external:(external?.edges||external?.links||[]);
 for(const e of externalEdges){
  if(Array.isArray(e)){add(resolve(e[0]),resolve(e[1]),EDGE_LABELS[e[2]]?e[2]:'linked',e[2]==='suggested'?'candidate':'verified','外部 connections 文件',e[3]);continue;}
  const kind=EDGE_LABELS[e.kind]?e.kind:'linked';
  add(resolve(e.a??e.from??e.source),resolve(e.b??e.to??e.target),kind,
   e.status==='verified'||e.verified?'verified':'candidate',
   e.evidence||e.reason||'外部 connections 文件',e.weight??e.score);
 }
 const vocab=nodes.filter(n=>n.kind==='vocabulary'&&n.lemma);
 // 3. 同词义项: same graph word UID, different senses.
 for(const group of byWordUid.values())
  for(let i=0;i<group.length;i++)for(let j=i+1;j<group.length;j++)
   add(group[i],group[j],'sense','verified','同一图谱词 UID：'+group[i].wordUid);
 // 4. 成分: a kanji-only vocabulary lemma contained in a longer lemma.
 const components=vocab.filter(n=>kanjiOnly(n.lemma));
 for(const host of vocab){
  if(!hasKanji(host.lemma))continue;
  const found=components.filter(c=>c.id!==host.id&&c.lemma.length<host.lemma.length&&host.lemma.includes(c.lemma))
   .sort((a,b)=>b.lemma.length-a.lemma.length).slice(0,6);
  for(const c of found)add(host,c,'component','verified','「'+host.lemma+'」包含成分「'+c.lemma+'」');
 }
 // 5. 派生: same kanji stem, different okurigana / suffix.
 const byStem=new Map();
 for(const n of vocab){const stem=stemOf(n.lemma);if(stem&&stem!==n.lemma){if(!byStem.has(stem))byStem.set(stem,[]);byStem.get(stem).push(n);}}
 for(const [stem,group] of byStem){
  const unique=[...new Map(group.map(n=>[n.lemma,n])).values()].slice(0,8);
  for(let i=0;i<unique.length;i++)for(let j=i+1;j<unique.length;j++)
   add(unique[i],unique[j],'derivation','candidate','同词干「'+stem+'」：'+unique[i].lemma+' / '+unique[j].lemma);
 }
 // 6. 近义: identical Chinese gloss (whole gloss or one 、/； segment).
 const byGloss=new Map();
 for(const n of vocab){
  for(const part of n.gloss.split(/[、；;／/]/).map(s=>s.trim()).filter(s=>s.length>=2&&s.length<=12)){
   if(!byGloss.has(part))byGloss.set(part,[]);
   if(!byGloss.get(part).some(x=>x.id===n.id))byGloss.get(part).push(n);
  }
 }
 for(const [gloss,group] of byGloss){
  if(group.length<2||group.length>6)continue;
  for(let i=0;i<group.length;i++)for(let j=i+1;j<group.length;j++)
   add(group[i],group[j],'synonym','candidate','中文释义同为「'+gloss+'」');
 }
 // 7. 搭配: a collocation / pattern / expression form containing a vocab lemma.
 for(const form of nodes.filter(n=>['collocation','pattern','expression'].includes(n.kind))){
  const bare=bareForm(form.lemma);if(!bare)continue;
  const found=vocab.filter(v=>v.lemma.length>=2&&bare.includes(v.lemma)).sort((a,b)=>b.lemma.length-a.lemma.length).slice(0,4);
  for(const v of found)add(form,v,'collocation','verified','「'+form.lemma+'」中包含「'+v.lemma+'」');
 }
 // 8. 词频: nearest frequency neighbour (same best register, closest rank).
 if(frequency?.size){
  const ranked=nodes.filter(n=>frequency.has(n.wordUid));
  for(const n of ranked){
   const mine=frequency.get(n.wordUid);
   n.frequency={register:mine.register,rank:mine.rank,registers:mine.registers};
  }
  const byRegister=new Map();
  for(const n of ranked){const r=n.frequency.register;if(!byRegister.has(r))byRegister.set(r,[]);byRegister.get(r).push(n);}
  for(const [register,group] of byRegister){
   group.sort((a,b)=>a.frequency.rank-b.frequency.rank);
   for(let i=0;i+1<group.length;i++){
    const a=group[i],b=group[i+1];
    if(Math.abs(Math.log(a.frequency.rank/b.frequency.rank))<0.35)
     add(a,b,'frequency','candidate','词频相近（'+register+' rank '+a.frequency.rank+' / '+b.frequency.rank+'）');
   }
  }
 }
 return [...edges.values()].sort((a,b)=>a.kind.localeCompare(b.kind)||a.a.localeCompare(b.a)||a.b.localeCompare(b.b)).slice(0,8000);
}
// frequencyRows: [{word_uid,kind,rank}] from the Turso frequency table.
function frequencyMap(rows){
 const weights={newspaper:1,wikipedia:.9,web:.8,subtitles:.5},map=new Map();
 for(const row of rows||[]){
  const register=str(row?.kind,40).replace(/^frequency-/,''),rank=Number(row?.rank),uid=str(row?.word_uid||row?.wordUid,120);
  if(!uid||!Object.hasOwn(weights,register)||!Number.isFinite(rank)||rank<1)continue;
  if(!map.has(uid))map.set(uid,{registers:{}});
  const entry=map.get(uid);
  if(!entry.registers[register]||rank<entry.registers[register])entry.registers[register]=rank;
 }
 for(const entry of map.values()){
  const best=Object.entries(entry.registers).sort((a,b)=>(weights[b[0]]/b[1])-(weights[a[0]]/a[1]))[0];
  entry.register=best[0];entry.rank=best[1];
 }
 return map;
}
function buildBoard({name='yomu',learning=[],connections=null,external=null,frequencyRows=null,prior=null,layout=null,now=new Date().toISOString()}={}){
 const nodes=learning.filter(x=>x&&x.lemma&&x.contextEnabled!==false).map(nodeOf);
 const positions=new Map();
 for(const n of prior?.nodes||[]){positions.set(n.id,{x:n.x,y:n.y});if(n.uid)positions.set('uid:'+n.uid,{x:n.x,y:n.y});}
 const layoutRows=Array.isArray(layout)?layout:(layout?.nodes||Object.entries(layout?.positions||{}).map(([id,p])=>({id,...p})));
 for(const row of layoutRows||[])if(row?.id)positions.set(row.id,{x:row.x,y:row.y});
 layoutNodes(nodes,positions);
 const edges=deriveEdges(nodes,{connections,external,frequency:frequencyMap(frequencyRows)});
 const count=(list,key)=>Object.fromEntries([...new Set(list.map(x=>x[key]))].sort().map(k=>[k,list.filter(x=>x[key]===k).length]));
 return {
  format:'yomu-lichtung-board',version:1,name:str(name,80)||'yomu',
  createdAt:prior?.createdAt||now,updatedAt:now,
  nodes,edges,
  stats:{nodes:nodes.length,uidNodes:nodes.filter(n=>n.uid).length,edges:edges.length,
   byKind:count(nodes,'kind'),byStatus:count(nodes,'status'),byEdgeKind:count(edges,'kind'),
   verifiedEdges:edges.filter(e=>e.status==='verified').length,candidateEdges:edges.filter(e=>e.status==='candidate').length},
 };
}
function renderBoardHtml(board){
 const data=JSON.stringify(board).replace(/</g,'\\u003c');
 const title='Lichtung 白板 · '+str(board.name,80).replace(/[<>&"]/g,'');
 return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
:root{color-scheme:light dark;--bg:#f6f3ec;--card:#fffdf7;--ink:#26231d;--muted:#7a7466;--line:#ddd5c4;--accent:#9a5b2e}
@media(prefers-color-scheme:dark){:root{--bg:#171512;--card:#221f1a;--ink:#ece5d8;--muted:#a49a88;--line:#3a352c;--accent:#d99a5b}}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,"PingFang SC","Hiragino Sans",sans-serif;background:var(--bg);color:var(--ink);overflow:hidden}
header{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line);background:var(--card)}
header h1{font-size:16px;margin:0}header .meta{color:var(--muted);font-size:12px}
label{font-size:13px;color:var(--muted)}select,input[type=search]{font:inherit;padding:3px 8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
button{font:inherit;padding:3px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink);cursor:pointer}
#stage{position:absolute;inset:52px 0 0 0;overflow:hidden;cursor:grab}#stage.panning{cursor:grabbing}
#world{position:absolute;left:0;top:0;transform-origin:0 0}
#edges{position:absolute;left:-4000px;top:-4000px;overflow:visible;pointer-events:none}
.node{position:absolute;width:168px;min-height:56px;padding:7px 10px;border:1px solid var(--line);border-left:4px solid var(--muted);border-radius:10px;background:var(--card);cursor:grab;user-select:none;box-shadow:0 1px 4px rgba(0,0,0,.08)}
.node .lemma{font-size:17px;font-weight:600}.node .reading{color:var(--muted);font-size:12px;margin-left:6px}
.node .gloss{color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.node[data-status=learning]{border-left-color:#c96f2e}.node[data-status=encountered]{border-left-color:#b8a86a}.node[data-status=known]{border-left-color:#5d8a5a}
.node.selected{outline:2px solid var(--accent)}.node.dim,.edge.dim{opacity:.12}
#detail{position:absolute;right:12px;top:64px;width:300px;max-height:calc(100% - 80px);overflow:auto;padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--card);display:none}
#detail h2{margin:0 0 4px;font-size:20px}#detail .row{color:var(--muted);font-size:12px;word-break:break-all}
#detail ul{margin:8px 0 0;padding-left:18px}#detail li{margin:3px 0}
.tag{display:inline-block;padding:0 6px;border:1px solid var(--line);border-radius:99px;font-size:11px;color:var(--muted)}
#hint{position:absolute;left:12px;bottom:10px;color:var(--muted);font-size:12px}
</style></head><body>
<header>
<h1>${title}</h1><span class="meta" id="meta"></span>
<label>状态 <select id="f-status"><option value="">全部</option><option value="learning">学习中</option><option value="encountered">已遇见</option><option value="known">已掌握</option></select></label>
<label>类型 <select id="f-kind"><option value="">全部</option></select></label>
<label>连线 <select id="f-edge"><option value="">全部</option></select></label>
<label><input type="checkbox" id="f-candidate" checked> 候选边（虚线）</label>
<input type="search" id="f-search" placeholder="搜索词 / 读音 / 释义 / UID">
<button id="fit">适应视图</button><button id="relayout">按类型重排</button><button id="export">导出布局</button>
</header>
<div id="stage"><div id="world"><svg id="edges"></svg></div></div>
<aside id="detail"></aside>
<div id="hint">拖动空白处平移 · 滚轮缩放 · 拖动卡片移动（位置保存在本机浏览器，导出布局后可用 --layout 合并回白板）· 点击卡片看详情与连线证据</div>
<script>
var BOARD=${data};
var KIND_LABELS=${JSON.stringify(KIND_LABELS)},STATUS_LABELS=${JSON.stringify(STATUS_LABELS)};
var stage=document.getElementById('stage'),world=document.getElementById('world'),svg=document.getElementById('edges'),detail=document.getElementById('detail');
var byId={},els={},edgeEls=[];
BOARD.nodes.forEach(function(n){byId[n.id]=n;});
try{var saved=JSON.parse(localStorage.getItem('yomu-lichtung:'+BOARD.name)||'{}');
 BOARD.nodes.forEach(function(n){if(saved[n.id]){n.x=saved[n.id].x;n.y=saved[n.id].y;}});}catch(e){}
document.getElementById('meta').textContent=BOARD.stats.nodes+' 个节点（'+BOARD.stats.uidNodes+' 个带 UID）· '+BOARD.stats.edges+' 条边（已证 '+BOARD.stats.verifiedEdges+' / 候选 '+BOARD.stats.candidateEdges+'）· 更新于 '+BOARD.updatedAt.slice(0,16).replace('T',' ');
function fillSelect(id,values,labels){var sel=document.getElementById(id);values.forEach(function(v){var o=document.createElement('option');o.value=v;o.textContent=(labels[v]||v);sel.appendChild(o);});}
fillSelect('f-kind',Object.keys(BOARD.stats.byKind),KIND_LABELS);
var edgeLabels={};BOARD.edges.forEach(function(e){edgeLabels[e.kind]=e.label;});
fillSelect('f-edge',Object.keys(BOARD.stats.byEdgeKind),edgeLabels);
var NS='http://www.w3.org/2000/svg';
BOARD.edges.forEach(function(e){
 var line=document.createElementNS(NS,'line');
 line.setAttribute('class','edge');line.setAttribute('stroke',e.status==='verified'?'#9a5b2e':'#a49a88');
 line.setAttribute('stroke-width',e.status==='verified'?'1.4':'1');
 if(e.status!=='verified')line.setAttribute('stroke-dasharray','5 4');
 svg.appendChild(line);edgeEls.push({e:e,line:line});
});
BOARD.nodes.forEach(function(n){
 var el=document.createElement('div');el.className='node';el.dataset.status=n.status;el.dataset.id=n.id;
 var head=document.createElement('div');
 var lemma=document.createElement('span');lemma.className='lemma';lemma.textContent=n.lemma;head.appendChild(lemma);
 if(n.reading&&n.reading!==n.lemma){var r=document.createElement('span');r.className='reading';r.textContent=n.reading;head.appendChild(r);}
 var gloss=document.createElement('div');gloss.className='gloss';gloss.textContent=n.gloss||'';
 el.appendChild(head);el.appendChild(gloss);world.appendChild(el);els[n.id]=el;
});
function place(){BOARD.nodes.forEach(function(n){els[n.id].style.left=n.x+'px';els[n.id].style.top=n.y+'px';});
 edgeEls.forEach(function(x){var a=byId[x.e.a],b=byId[x.e.b];if(!a||!b)return;
  x.line.setAttribute('x1',a.x+84+4000);x.line.setAttribute('y1',a.y+28+4000);
  x.line.setAttribute('x2',b.x+84+4000);x.line.setAttribute('y2',b.y+28+4000);});}
var view={x:40,y:30,k:0.8};
function applyView(){world.style.transform='translate('+view.x+'px,'+view.y+'px) scale('+view.k+')';}
function fit(){if(!BOARD.nodes.length)return;
 var minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
 BOARD.nodes.forEach(function(n){minX=Math.min(minX,n.x);minY=Math.min(minY,n.y);maxX=Math.max(maxX,n.x+168);maxY=Math.max(maxY,n.y+64);});
 var w=stage.clientWidth,h=stage.clientHeight;
 view.k=Math.max(0.05,Math.min(1.2,Math.min(w/(maxX-minX+80),h/(maxY-minY+80))));
 view.x=(w-(maxX-minX)*view.k)/2-minX*view.k;view.y=(h-(maxY-minY)*view.k)/2-minY*view.k;applyView();}
function saveLayout(){try{var out={};BOARD.nodes.forEach(function(n){out[n.id]={x:Math.round(n.x),y:Math.round(n.y)};});
 localStorage.setItem('yomu-lichtung:'+BOARD.name,JSON.stringify(out));}catch(e){}}
var drag=null;
stage.addEventListener('pointerdown',function(ev){
 var card=ev.target.closest('.node');
 if(card){var n=byId[card.dataset.id];drag={type:'node',n:n,dx:ev.clientX/view.k-n.x,dy:ev.clientY/view.k-n.y,moved:false};}
 else drag={type:'pan',x:ev.clientX-view.x,y:ev.clientY-view.y};
 stage.setPointerCapture(ev.pointerId);stage.classList.add('panning');
});
stage.addEventListener('pointermove',function(ev){if(!drag)return;
 if(drag.type==='pan'){view.x=ev.clientX-drag.x;view.y=ev.clientY-drag.y;applyView();}
 else{drag.moved=true;drag.n.x=ev.clientX/view.k-drag.dx;drag.n.y=ev.clientY/view.k-drag.dy;place();}});
stage.addEventListener('pointerup',function(ev){
 if(drag&&drag.type==='node'){if(drag.moved)saveLayout();else select(drag.n);}
 else if(drag&&drag.type==='pan'&&ev.target===stage){detail.style.display='none';document.querySelectorAll('.node.selected').forEach(function(el){el.classList.remove('selected');});}
 drag=null;stage.classList.remove('panning');
});
stage.addEventListener('wheel',function(ev){ev.preventDefault();
 var k=Math.max(0.05,Math.min(2.5,view.k*Math.exp(-ev.deltaY*0.0012)));
 var rect=stage.getBoundingClientRect(),mx=ev.clientX-rect.left,my=ev.clientY-rect.top;
 view.x=mx-(mx-view.x)*k/view.k;view.y=my-(my-view.y)*k/view.k;view.k=k;applyView();},{passive:false});
function select(n){
 document.querySelectorAll('.node.selected').forEach(function(el){el.classList.remove('selected');});
 els[n.id].classList.add('selected');
 var rows=[];
 rows.push('<h2>'+escapeHtml(n.lemma)+(n.reading?' <span class="tag">'+escapeHtml(n.reading)+'</span>':'')+'</h2>');
 if(n.gloss)rows.push('<div>'+escapeHtml(n.gloss)+'</div>');
 rows.push('<div class="row">'+(KIND_LABELS[n.kind]||n.kind)+' · '+(STATUS_LABELS[n.status]||n.status)+' · 见过 '+n.seenCount+' 次'+(n.jlpt?' · '+escapeHtml(n.jlpt):'')+(n.pos?' · '+escapeHtml(n.pos):'')+'</div>');
 if(n.uid)rows.push('<div class="row">UID '+escapeHtml(n.uid)+'</div>');
 if(n.frequency)rows.push('<div class="row">词频 '+escapeHtml(n.frequency.register)+' rank '+n.frequency.rank+'</div>');
 var links=BOARD.edges.filter(function(e){return e.a===n.id||e.b===n.id;});
 if(links.length){rows.push('<ul>'+links.map(function(e){
   var other=byId[e.a===n.id?e.b:e.a];
   return '<li><b>'+escapeHtml(other?other.lemma:'?')+'</b> <span class="tag">'+escapeHtml(e.label)+' · '+(e.status==='verified'?'已证':'候选')+'</span><div class="row">'+escapeHtml(e.evidence)+'</div></li>';
  }).join('')+'</ul>');}
 detail.innerHTML=rows.join('');detail.style.display='block';
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function applyFilters(){
 var status=document.getElementById('f-status').value,kind=document.getElementById('f-kind').value,
 edgeKind=document.getElementById('f-edge').value,candidate=document.getElementById('f-candidate').checked,
 q=document.getElementById('f-search').value.trim().toLowerCase(),visible={};
 BOARD.nodes.forEach(function(n){
  var ok=(!status||n.status===status)&&(!kind||n.kind===kind)&&
   (!q||(n.lemma+' '+n.reading+' '+n.gloss+' '+n.uid).toLowerCase().indexOf(q)>=0);
  visible[n.id]=ok;els[n.id].style.display=ok?'':'none';
 });
 edgeEls.forEach(function(x){
  var ok=visible[x.e.a]&&visible[x.e.b]&&(!edgeKind||x.e.kind===edgeKind)&&(candidate||x.e.status==='verified');
  x.line.style.display=ok?'':'none';
 });
}
['f-status','f-kind','f-edge','f-candidate','f-search'].forEach(function(id){
 document.getElementById(id).addEventListener('input',applyFilters);});
document.getElementById('fit').addEventListener('click',fit);
document.getElementById('relayout').addEventListener('click',function(){
 var order=['vocabulary','grammar','collocation','pattern','expression'],groups={};
 BOARD.nodes.forEach(function(n){(groups[n.kind]=groups[n.kind]||[]).push(n);});
 var kinds=order.filter(function(k){return groups[k];}).concat(Object.keys(groups).filter(function(k){return order.indexOf(k)<0;}));
 var bandY=0;
 kinds.forEach(function(kind){
  var list=groups[kind].slice().sort(function(a,b){return a.lemma.localeCompare(b.lemma,'ja');});
  var cols=Math.max(4,Math.min(12,Math.ceil(Math.sqrt(list.length*1.8))));
  list.forEach(function(n,i){n.x=(i%cols)*196;n.y=bandY+Math.floor(i/cols)*88;});
  bandY+=Math.ceil(list.length/cols)*88+88;
 });
 place();saveLayout();fit();
});
document.getElementById('export').addEventListener('click',function(){
 var positions={};BOARD.nodes.forEach(function(n){positions[n.id]={x:Math.round(n.x),y:Math.round(n.y)};});
 var blob=new Blob([JSON.stringify({board:BOARD.name,positions:positions},null,2)],{type:'application/json'});
 var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=BOARD.name+'.layout.json';a.click();
 URL.revokeObjectURL(a.href);
});
place();applyFilters();fit();
</script></body></html>
`;
}
// --- Lichtung graph.json sync (the real whiteboard file) ---
// Document shape: {format:'lichtung',version:1,graph:{nodes,edges,ink,bin,
// boards?}}. Nodes keep the user's layout (x/y/w/h/color/children/history/
// reviews/pic); only title/reading/body/status/type and the yomu snapshot are
// refreshed from the archive, matched by yomu.id (or a recorded alias). New
// records get fresh slots below the existing content. Edges are tuples
// [fromId,toId,label,style,meta]; manual edges are preserved verbatim, edges
// this command wrote before (meta.source==='yomu-connections') are replaced
// from the connections file: graph-verified plain, candidate/derived dash,
// label=kind, meta carries tier/score/evidence.
const GRAPH_STATUS={encountered:1,learning:2,known:3};
const GRAPH_TYPE={vocabulary:'Vocabulary',grammar:'Grammar',collocation:'Collocation',pattern:'Pattern',expression:'Expression'};
const GRAPH_COLOR={Vocabulary:1,Grammar:3,Collocation:3,Pattern:3,Expression:3,Group:2};
function evidenceText(evidence){
 if(!evidence)return '';
 if(typeof evidence==='string')return str(evidence,400);
 const parts=[evidence.method,evidence.source].filter(Boolean).join('；');
 const detail=evidence.detail?JSON.stringify(evidence.detail):'';
 return str([parts,detail].filter(Boolean).join(' '),400);
}
function syncGraph({doc=null,boardName=null,learning=[],connections=null,account='',now=new Date().toISOString()}={}){
 if(!doc)doc={format:'lichtung',version:1,graph:{nodes:[],edges:[],ink:[],bin:[]}};
 if(doc.format!=='lichtung'||!doc.graph||!Array.isArray(doc.graph.nodes))
  throw Error('不是 Lichtung graph.json 格式（format=lichtung, graph.nodes）');
 const graph=doc.graph;
 let target=graph,createdBoard=false;
 if(boardName){
  if(!Array.isArray(graph.boards))graph.boards=[];
  target=graph.boards.find(b=>b&&b.name===boardName);
  if(!target){target={boardId:require('node:crypto').randomUUID(),name:boardName,
   purpose:boardName==='yomu'?'Learning':'',nodes:[],edges:[],ink:[],bin:[]};
   graph.boards.push(target);createdBoard=true;}
  if(!target.boardId)target.boardId=require('node:crypto').randomUUID();
  if(target.purpose==null)target.purpose=boardName==='yomu'?'Learning':'';
 }
 if(!Array.isArray(target.edges))target.edges=[];
 if(!Array.isArray(target.ink))target.ink=[];
 if(!Array.isArray(target.bin))target.bin=[];
 const byRecord=new Map();
 for(const node of target.nodes){
  const rid=node?.yomu?.id;
  if(rid&&!byRecord.has(rid))byRecord.set(rid,node);
  for(const alias of node?.yomu?.data?.aliases||[])
   if(alias&&!byRecord.has(alias))byRecord.set(alias,node);
 }
 const records=learning.filter(x=>x&&x.id&&x.lemma&&x.contextEnabled!==false);
 let nextId=target.nodes.reduce((m,n)=>Math.max(m,Number(n.id)||0),810000000000)+1;
 const maxY=target.nodes.reduce((m,n)=>Math.max(m,(Number(n.y)||0)+(Number(n.h)||166)),0);
 const fresh=records.filter(r=>!byRecord.has(r.id));
 const cols=Math.max(8,Math.min(24,Math.ceil(Math.sqrt(Math.max(fresh.length,1)*2))));
 let slot=0,added=0,updated=0;
 for(const record of records){
  const type=GRAPH_TYPE[record.kind]||'Vocabulary';
  const snapshot=JSON.parse(JSON.stringify(record));
  let node=byRecord.get(record.id);
  if(!node){
   node={title:'',reading:'',body:'',status:1,id:nextId++,type,source:'yomu',
    x:(slot%cols)*340,y:maxY+160+Math.floor(slot/cols)*260,w:244,h:166,
    color:GRAPH_COLOR[type]||1,pic:'',children:[],history:[],reviews:[],yomu:{}};
   slot++;added++;target.nodes.push(node);byRecord.set(record.id,node);
  }else updated++;
  node.title=str(record.lemma,200);
  node.reading=str(record.reading,120);
  node.body=str(record.sense||record.meaning,500);
  node.status=GRAPH_STATUS[record.status]??1;
  node.type=type;
  if(!node.source)node.source='yomu';
  node.yomu={...(node.yomu||{}),id:record.id,
   account:node.yomu?.account||account||'',
   data:snapshot,
   graphMapping:record.graphMapping?JSON.parse(JSON.stringify(record.graphMapping)):null};
 }
 // Edges: keep manual ones. Replace our previous connections edges only
 // when a connections file was actually supplied; when it is missing
 // (connections==null) keep existing graph/derived edges untouched.
 const priorConn=target.edges.filter(e=>Array.isArray(e)&&e[4]&&e[4].source==='yomu-connections');
 const manual=target.edges.filter(e=>!(Array.isArray(e)&&e[4]&&e[4].source==='yomu-connections'));
 const manualKeys=new Set(manual.filter(Array.isArray).map(e=>[e[0],e[1]].sort((a,b)=>a-b).join('|')+'|'+e[2]));
 const externalEdges=Array.isArray(connections)?connections:(connections?.edges||connections?.links||[]);
 const seen=new Set(),written=[];
 let verifiedEdges=0,candidateEdges=0,skippedEdges=0;
 for(const e of externalEdges){
  const aRef=Array.isArray(e)?e[0]:(e.a??e.from??e.source);
  const bRef=Array.isArray(e)?e[1]:(e.b??e.to??e.target);
  const a=byRecord.get(aRef),b=byRecord.get(bRef);
  const kind=str(Array.isArray(e)?e[2]:e.kind,60)||'linked';
  if(!a||!b||a.id===b.id){skippedEdges++;continue;}
  const key=[a.id,b.id].sort((x,y)=>x-y).join('|')+'|'+kind;
  if(seen.has(key)||manualKeys.has(key)){skippedEdges++;continue;}
  seen.add(key);
  const tier=Array.isArray(e)?'candidate':(e.tier||(e.status==='verified'||e.verified?'verified':'candidate'));
  const source=Array.isArray(e)?'derived':(e.source||'graph');
  const verified=tier==='verified'&&source==='graph';
  if(verified)verifiedEdges++;else candidateEdges++;
  written.push([a.id,b.id,kind,verified?'plain':'dash',{
   source:'yomu-connections',kind,tier,origin:source,
   score:Number(Array.isArray(e)?e[3]:e.score)||null,
   directed:Boolean(e.directed),
   a_uid:e.a_uid||null,b_uid:e.b_uid||null,
   evidence:evidenceText(Array.isArray(e)?null:(e.evidence||e.reason)),
   updatedAt:now,
  }]);
 }
 target.edges=connections==null?[...manual,...priorConn]:[...manual,...written];
 return {doc,board:boardName||null,boardId:target.boardId||null,
  purpose:target.purpose??graph.purpose??null,createdBoard,
  connectionsPreserved:connections==null?priorConn.length:0,
  nodes:target.nodes.length,edges:target.edges.length,
  added,updated,manualEdges:manual.length,connectionEdges:written.length,
  verifiedEdges,candidateEdges,skippedEdges,
  uidNodes:target.nodes.filter(n=>n.yomu?.graphMapping?.uid).length};
}

module.exports={buildBoard,renderBoardHtml,deriveEdges,frequencyMap,boardFileStem,syncGraph,KIND_LABELS,STATUS_LABELS,EDGE_LABELS};
