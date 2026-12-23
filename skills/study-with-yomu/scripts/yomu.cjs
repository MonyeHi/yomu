#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const C=require('./app.js'),A=require('./archive.js')(C);
globalThis.crypto??=crypto.webcrypto;
const args=process.argv.slice(2);
function flag(name,fallback=''){const i=args.indexOf('--'+name);if(i<0)return fallback;if(i+1>=args.length)throw Error('缺少 --'+name+' 的值');return args.splice(i,2)[1];}
const root=path.resolve(flag('dir',process.env.YOMU_HOME||path.join(os.homedir(),'.local','share','yomu')));
const fields=flag('fields').split(',').filter(Boolean),limit=Math.max(1,Math.min(100,Number(flag('limit','12'))||12));
const bundledPlugin=fs.existsSync(path.resolve(__dirname,'../../../plugin.json'));
const source=flag('source',process.env.YOMU_SOURCE||(bundledPlugin?'chatgpt-plugin':'muse'));
if(!['local','github-pages','muse','chatgpt-skill','chatgpt-plugin','dot'].includes(source))throw Error('--source 请选择 local、github-pages、muse、chatgpt-skill、chatgpt-plugin 或 dot');
const cmd=args.shift()||'help',clock=()=>new Date().toISOString(),print=x=>console.log(JSON.stringify(x,null,2));
const file=p=>path.join(root,p),read=p=>fs.readFileSync(p,'utf8'),json=p=>JSON.parse(read(p));
const metaPath=file('.yomu-device.json'),indexPath='archive/v1/index.json',journal=file('.yomu-journal'),lock=file('.yomu-lock');
function write(p,t){fs.mkdirSync(path.dirname(p),{recursive:true,mode:0o700});const tmp=p+'.tmp-'+crypto.randomUUID();fs.writeFileSync(tmp,t,{mode:0o600});fs.renameSync(tmp,p);}
function replay(){if(!fs.existsSync(journal))return;for(const [p,data] of JSON.parse(read(journal))){if(!(p==='.yomu-device.json'||p===indexPath||/^archive\/v1\/[a-zA-Z-]+\/[0-9a-f]\.jsonl$/.test(p)))throw Error('损坏的写入日志');write(file(p),data);}fs.unlinkSync(journal);}
function lockArchive(){
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 for(let i=0;i<3;i++){
  try{fs.writeFileSync(lock,JSON.stringify({pid:process.pid}),{flag:'wx',mode:0o600});return;}catch(e){if(e.code!=='EEXIST')throw e;}
  let owner;try{owner=json(lock).pid;}catch{throw Error('档案正被打开，请稍后重试。');}
  if(!Number.isInteger(owner)||owner<=0)throw Error('无效锁文件。');
  try{process.kill(owner,0);}catch(e){if(e.code==='ESRCH'){fs.unlinkSync(lock);continue;}throw e;}
  throw Error('另一个 Yomu 操作正在写入，请稍后重试。');
 }throw Error('档案正在使用。');
}
function select(obj){return fields.length?Object.fromEntries(fields.filter(k=>Object.hasOwn(obj,k)).map(k=>[k,obj[k]])):obj;}
function shard(kind,id){if(!A.kinds.has(kind)||!id)throw Error('请给出有效记录类型和编号。');return A.part(kind,id);}
function loadPart(part){return fs.existsSync(file(part))?A.readLines(read(file(part))):[];}
function one(kind,id){const row=loadPart(shard(kind,id)).find(r=>r.id===id);return A.alive(row)?row.data:null;}
function allowed(kind,d){if(d?.contextEnabled===false)return false;if(kind==='message')return one('thread',d.tid)?.contextEnabled!==false;return true;}
function paths(kind){const dir=file('archive/v1/'+kind);return fs.existsSync(dir)?fs.readdirSync(dir).filter(x=>/^[a-f0-9]\.jsonl$/.test(x)).map(x=>'archive/v1/'+kind+'/'+x):[];}
function loadMap(){return A.fromRows([...A.kinds].flatMap(k=>paths(k)).flatMap(loadPart));}
function meta(){
 if(fs.existsSync(metaPath))return json(metaPath);
 return {device:crypto.randomUUID(),account:fs.existsSync(file(indexPath))?(json(file(indexPath)).account||''):'',cursor:'',lastFrom:'',hashes:{}};
}
function save(map,m,local){
 const canonical=C.sanitizeState(C.backupObject(local));
 const files=A.shards(map);files.set(indexPath,JSON.stringify(A.index(canonical,m.account,map),null,2)+'\n');const objectHash=body=>crypto.createHash('sha1').update('blob '+Buffer.byteLength(body)+'\0').update(body).digest('hex');
 m.localPending=[...files].some(([name,body])=>m.hashes?.[name]!==objectHash(body));
 files.set('.yomu-device.json',JSON.stringify(m)+'\n');
 const delta=[...files].filter(([name,body])=>!fs.existsSync(file(name))||read(file(name))!==body);
 if(delta.length){write(journal,JSON.stringify(delta));replay();}
}
const loc=(seq,id)=>{const x=seq.find(x=>x.id===id);if(!x)throw Error('找不到编号 '+id);return x;};
function latestMaterial(s){const activity=new Map();for(const row of s.history?.sentences||[]){const old=activity.get(row.pid)||'';if(row.at>old)activity.set(row.pid,row.at);}const stamp=p=>p.lastReadAt||activity.get(p.id)||(p.lastSentence?p.updatedAt:'')||'';return s.materials.slice().sort((a,b)=>stamp(b).localeCompare(stamp(a))||b.createdAt.localeCompare(a.createdAt))[0]||null;}
function unreadInfo(p){const read=new Set(p.readIds||[]);const list=p.sentences.filter(x=>C.hasLetters(x.text));const readIds=list.filter(x=>read.has(x.id)).map(x=>x.id);const first=list.find(x=>!read.has(x.id));return {list,readIds,first,unreadCount:list.length-readIds.length};}
const brief=t=>({id:t.id,title:t.title,instruction:t.instruction,status:t.status,hintLevel:t.maxHintLevel,draft:t.draft});
async function connectArchive(m,name){
 let token=process.env.YOMU_GITHUB_TOKEN||process.env.GH_TOKEN;
 if(!token)try{token=require('node:child_process').execFileSync('gh',['auth','token','--hostname','github.com'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{}
 if(!token)throw Error('此环境未连接 GitHub，可用已授权的连接器或交换文件。');
 const client=await require('./github.js')(A).connect(token,name||m.repo||'yomu-data');
 if(m.account&&m.account!==client.account)throw Error('账号不一致，请确认学习档案。');
 if(m.repo&&m.repo!==client.name)throw Error('仓库与此档案的同步目标不一致，请核对目录。');
 return client;
}
async function syncInfo(){
 if(fs.existsSync(lock)||fs.existsSync(journal))throw Error('档案正在写入或等待恢复，请稍后再查。');
 const m=meta(),index=fs.existsSync(file(indexPath))?json(file(indexPath)):{};
 const localPending=m.localPending??(Object.keys(index).length?null:false);
 const report={account:m.account||null,repo:m.repo||null,lastUpdate:index.lastUpdate||null,lastSyncedAt:m.lastSync?.at||null,localPending,remoteChecked:false,status:'remote-unknown'};
 if(!args.includes('--remote'))return report;
 try{
   const client=await connectArchive(m,args.find(a=>!a.startsWith('--')));
   const remote=await client.peek();
   const remoteChanged=remote.hash!==(m.hashes?.[indexPath]||null);
   return {...report,account:client.account,repo:client.name,remoteChecked:true,remoteLastUpdate:remote.lastUpdate,
     status:localPending===null?'needs-check':localPending?(remoteChanged?'both-changed':'local-ahead'):(remoteChanged?'remote-ahead':'up-to-date')};
 }catch(error){return {...report,reason:error.message};}
}
// Frequency/register rows for graph recommend, keyed by the learner's own
// graphMapping word UIDs. Token comes only from YOMU_TURSO_TOKEN in the
// environment; YOMU_TURSO_URL overrides the endpoint for local testing.
async function graphRecommendRows(s){
 const token=process.env.YOMU_TURSO_TOKEN||'';
 if(!token)return {rows:null,status:{status:'no-token'}};
 const wordUids=[...new Set(s.learning
  .filter(x=>x.kind==='vocabulary'&&x.status!=='known'&&x.contextEnabled!==false)
  .map(x=>x.graphMapping?.wordUid||String(x.graphMapping?.uid||'').split(':sense:')[0])
  .filter(Boolean))].slice(0,800);
 if(!wordUids.length)return {rows:null,status:{status:'no-uid'}};
 const url=process.env.YOMU_TURSO_URL||'https://yomu-graph-monye.aws-ap-northeast-1.turso.io/v2/pipeline';
 try{
  const rows=[];
  for(let i=0;i<wordUids.length;i+=200){
   const chunk=wordUids.slice(i,i+200),marks=chunk.map(()=>'?').join(',');
   const stmt={sql:'SELECT word_uid,kind,rank,data FROM frequency WHERE word_uid IN ('+marks+')',args:chunk.map(value=>({type:'text',value}))};
   const response=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({requests:[{type:'execute',stmt},{type:'close'}]}),signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw Error('Turso 查询失败（'+response.status+'）');
   const data=await response.json(),first=data.results?.[0];
   if(first?.type==='error')throw Error('Turso 查询失败：'+String(first.error?.message||'').slice(0,200));
   const result=first?.response?.result;if(!result)continue;
   const cols=result.cols.map(c=>c.name);
   for(const row of result.rows){
    const cell=Object.fromEntries(row.map((c,j)=>[cols[j],c?.value??null]));
    let population=null;try{population=JSON.parse(cell.data||'{}').rank_population;}catch{}
    rows.push({word_uid:cell.word_uid,kind:cell.kind,rank:Number(cell.rank),population:Number(population)});
   }
  }
  return rows.length?{rows,status:{status:'ok',candidates:C.graphRecommend(s,{graphRows:rows,limit:800}).length}}:{rows:null,status:{status:'no-rows'}};
 }catch(error){
  return {rows:null,status:{status:'error',reason:String(error.message||error).replaceAll(token,'[token 已隐藏]').slice(0,200)}};
 }
}
// Frequency/register rows for every UID-mapped record, for the lichtung
// board. Same token rules as graph recommend: environment only, never filed.
async function lichtungFrequencyRows(s){
 const token=process.env.YOMU_TURSO_TOKEN||'';
 if(!token)return {rows:null,status:'no-token'};
 const wordUids=[...new Set(s.learning.filter(x=>x.contextEnabled!==false)
  .map(x=>x.graphMapping?.wordUid||String(x.graphMapping?.uid||'').split(':sense:')[0]).filter(Boolean))].slice(0,1600);
 if(!wordUids.length)return {rows:null,status:'no-uid'};
 const url=process.env.YOMU_TURSO_URL||'https://yomu-graph-monye.aws-ap-northeast-1.turso.io/v2/pipeline';
 try{
  const rows=[];
  for(let i=0;i<wordUids.length;i+=200){
   const chunk=wordUids.slice(i,i+200),marks=chunk.map(()=>'?').join(',');
   const stmt={sql:'SELECT word_uid,kind,rank FROM frequency WHERE word_uid IN ('+marks+')',args:chunk.map(value=>({type:'text',value}))};
   const response=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({requests:[{type:'execute',stmt},{type:'close'}]}),signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw Error('Turso 查询失败（'+response.status+'）');
   const data=await response.json(),first=data.results?.[0];
   if(first?.type==='error')throw Error('Turso 查询失败：'+String(first.error?.message||'').slice(0,200));
   const result=first?.response?.result;if(!result)continue;
   const cols=result.cols.map(c=>c.name);
   for(const row of result.rows){
    const cell=Object.fromEntries(row.map((c,j)=>[cols[j],c?.value??null]));
    rows.push({word_uid:cell.word_uid,kind:cell.kind,rank:Number(cell.rank)});
   }
  }
  return rows.length?{rows,status:'ok'}:{rows:null,status:'no-rows'};
 }catch(error){
  return {rows:null,status:'error',reason:String(error.message||error).replaceAll(token,'[token 已隐藏]').slice(0,200)};
 }
}
async function main(){
 if(cmd==='sync-info')return syncInfo();
 if(cmd==='help'){return 'sync-info [--remote] | init | summary | where KIND ID | get KIND ID [--fields ...] | find KIND FIELD REGEX [--limit N --fields ...] | prepare-news [TEXTFILE] | split TEXTFILE | add TEXTFILE [TITLE] | import FILE | export FILE | backup FILE | reader HTML | review PID HTML [paper|bamboo|indigo] | config NAME [VALUE] | board-input PID SID | save-board PID SID JSONFILE | board-status PID SID [--remote] | read PID SID | finish PID | tasks [PID] | hint TID | draft TID TEXT | submit TID TEXT | inbox | request ID | answer ID JSONFILE | ask PID SID QUESTION [THREAD_ID] | save-record JSONFILE [ID] | audit | audit-confirm ID [--kind KIND --form FORM] | audit-reject ID | audit-add JSONFILE | sense-review | sense-accept [ID] | sense-replace ID UID | delete-record ID | merge KEEP_ID OTHER_ID... | sync [PRIVATE_REPO] | verify | unread [PID] | status | words [--limit N] | lookup QUERY | materials | lichtung [--board NAME|--main] [--app Lichtung.html] [--out graph.json] [--connections JSON] [--html [HTML]]';}
 if(cmd==='reader'){if(!args[0])throw Error('请提供 HTML 输出路径');fs.copyFileSync(path.join(__dirname,'../assets/yomu.html'),args[0]);return path.resolve(args[0]);}
 if(cmd==='where')return shard(...args);
 if(cmd==='split')return C.makeMaterial('',read(args[0])).sentences.filter(x=>C.hasLetters(x.text)).map(({id,text})=>({id,text}));
 lockArchive();
 try{
  replay();const m=meta();
  if(cmd==='get'){
   const d=one(...args);return d&&allowed(args[0],d)?select(d):null;
  }
  if(cmd==='find'){
   const [kind,field,pattern]=args;if(!A.kinds.has(kind)||!field||pattern==null)throw Error('find 需要类型、字段、正则');
   const regex=new RegExp(pattern,'iu'),out=[];
   for(const p of paths(kind))for(const r of loadPart(p))if(A.alive(r)&&allowed(kind,r.data)&&Object.hasOwn(r.data,field)&&regex.test(String(r.data[field]))&&out.length<limit)out.push(select({id:r.id,...r.data}));return out;
  }
  if(cmd==='request'){
   const r=one('request',args[0]);if(!r)throw Error('找不到请求');const s=C.freshState();
   for(const [k,id] of [['prompts',Object.keys(s.settings.prompts)],['study',Object.keys(s.settings.study)]])for(const n of id){const d=one('preference',k+'.'+n);if(d)s.settings[k][n]=d.value;}
   return C.agentRequest(s,r);
  }
  if(cmd==='inbox'&&fs.existsSync(file(indexPath)))return json(file(indexPath)).pendingRequests||[];
  if(cmd==='summary'&&fs.existsSync(file(indexPath))){
    const i=json(file(indexPath)),metrics={...(i.metrics||{})};
    if(i.lastReadingAt&&metrics.streak){
      const day=x=>Date.parse(new Intl.DateTimeFormat('sv-SE',{timeZone:metrics.timeZone||'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(x)));
      if(day(Date.now())-day(i.lastReadingAt)>86400000)metrics.streak=0;
    }return {metrics,lastReadingAt:i.lastReadingAt||null,latestMaterial:i.latestMaterial,nextTasks:i.nextTasks||[],pendingRequests:i.pendingRequests||[]};
  }
  let map=loadMap(),s=A.materialize(map,C.freshState());s.exchange={connections:m.connections};
  const before=new Map([...A.project(s)].map(([k,r])=>[k,structuredClone(r)]));
  let result,mutate=true;
  switch(cmd){
   case 'init':result={ready:true};break;
   case 'summary':result=A.index(s,m.account,map);mutate=false;break;
   case 'inbox':result=[];mutate=false;break;
   case 'verify':result={valid:true,records:map.size,metrics:C.studyProgress(s)};mutate=false;break;
   case 'unread':{
    const p=args[0]?loc(s.materials,args[0]):latestMaterial(s);if(!p)throw Error('没有文章');
    const u=unreadInfo(p);result={material:p.id,title:p.title,total:u.list.length,read:u.readIds,firstUnread:u.first?{id:u.first.id,text:u.first.text}:null,unreadCount:u.unreadCount};mutate=false;break;
   }
   case 'status':{
    const index=A.index(s,m.account,map),p=latestMaterial(s);let current=null;
    if(p){const u=unreadInfo(p);current={material:p.id,title:p.title,read:u.readIds.length,total:u.list.length,firstUnread:u.first?{id:u.first.id,text:u.first.text}:null};}
    result={metrics:index.metrics,lastReadingAt:index.lastReadingAt||null,current,pendingRequests:index.pendingRequests||[]};mutate=false;break;
   }
   case 'words':{
    result=s.learning.filter(x=>['learning','encountered'].includes(x.status)).sort((a,b)=>Number(b.status==='learning')-Number(a.status==='learning')||a.seenCount-b.seenCount||b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id)).slice(0,limit).map(x=>({id:x.id,kind:x.kind,lemma:x.lemma,display:C.displayForm(x.lemma),reading:x.reading,sense:x.sense||x.meaning,status:x.status,seenCount:x.seenCount,confidence:x.confidence}));mutate=false;break;
   }
   case 'lookup':{
    const q=args[0];if(!q)throw Error('请给出要查的词');
    const exact=[],partial=[];
    for(const x of s.learning){if(x.lemma===q||x.reading===q)exact.push(x);else if((x.lemma||'').includes(q)||(x.reading||'').includes(q))partial.push(x);}
    result=[...exact,...partial].slice(0,8).map(x=>({id:x.id,kind:x.kind,lemma:x.lemma,display:C.displayForm(x.lemma),reading:x.reading,sense:x.sense||x.meaning,status:x.status,seenCount:x.seenCount,confidence:x.confidence,examples:(x.examples||[]).slice(0,2)}));mutate=false;break;
   }
   case 'materials':{
    const activity=new Map();for(const row of s.history?.sentences||[]){const old=activity.get(row.pid)||'';if(row.at>old)activity.set(row.pid,row.at);}
    const stamp=p=>p.lastReadAt||activity.get(p.id)||(p.lastSentence?p.updatedAt:'')||'';
    result=s.materials.slice().sort((a,b)=>stamp(b).localeCompare(stamp(a))||b.createdAt.localeCompare(a.createdAt)).map(p=>{const u=unreadInfo(p);return {id:p.id,title:p.title,createdAt:p.createdAt,lastReadAt:p.lastReadAt||activity.get(p.id)||null,completed:!!p.completedAt,read:u.readIds.length,total:u.list.length,firstUnread:u.first?u.first.id:null};});mutate=false;break;
   }
   case 'prepare-news':{
    const text=args[0]?read(args[0]):'';
    // Graph recommend first when a Turso read-only token is in the
    // environment (never read from or written to any file). No token, no
    // UID-mapped items, or any query failure falls back to the legacy plan.
    const graph=await graphRecommendRows(s);
    const ctx=C.buildLearningContext(s,text,{graphRows:graph.rows});
    const plan=C.newsPlan(s,ctx,text,graph.rows);
    result={profile:s.profile,instructions:s.settings.study.news,...(plan?{plan}:{}),graph_recommend:graph.status,learning:ctx.data,recent_topics:s.materials.slice(-5).map(p=>p.title)};mutate=false;break;
   }
   case 'config':{
    const key=args[0],p=s.settings.study;if(!key){result=p;mutate=false;break;}
    const group=key.startsWith('prompts.')?s.settings.prompts:p,k=key.replace(/^prompts\./,'');if(!Object.hasOwn(group,k))throw Error('未知偏好 '+key);
    if(args.length>1){let val=args.slice(1).join(' ');if(typeof group[k]==='boolean'){if(!['true','false'].includes(val))throw Error('布尔值为 true 或 false');val=val==='true';}
     if(k==='timeZone')new Intl.DateTimeFormat('en',{timeZone:val});if(k==='theme'&&!['paper','indigo','bamboo'].includes(val))throw Error('未知配色');
     group[k]=typeof val==='string'?val.slice(0,12000):val;
    }else mutate=false;result={[key]:group[k]};break;
   }
   case 'add':{
    const text=read(args[0]);if(!C.hasLetters(text)||[...text].length>6000)throw Error('请提供 1–6000 字的日语原文。');
    const p=C.makeMaterial(args.slice(1).join(' '),text);s.materials.push(p);
    result={material:p.id,title:p.title,requests:C.askAnalysis(s,p).map(x=>x.id)};break;
   }
   case 'board-input':
   case 'save-board':
   case 'board-status':{
    const [pid,sid,filename]=args,p=loc(s.materials,pid),sentence=loc(p.sentences,sid);
    const support=p.analysis?.sentences.find(a=>a.id===sid);
    if(!support)throw Error('请先为本句生成阅读支持。');
    if(cmd==='board-input'){
      result={instructions:C.BOARD_RULES+' 只返回 {"board":{...}}。',input:{sentence:sentence.text,translation:support.translation,grammar:support.grammar}};
      mutate=false;
    }else if(cmd==='board-status'){
      const key=support.board&&await C.boardAudioKey(support.board);
      const client=key&&args.includes('--remote')?await connectArchive(m):null;
      const remote=client&&await client.boardFile(key,'json');
      result={board:support.board||null,key:key||null,status:remote?.status||(key?'待配音':'无板书')};
      mutate=false;
    }else{
      const raw=json(filename),board=C.saveBoard(raw.board||raw,sentence.text,support.tokens);
      if(!board)throw Error('板书不符合格式。');
      support.board=board;
      result={key:await C.boardAudioKey(board),status:'待配音，完成 GitHub 同步后提交'};
    }break;
   }
   case 'read':{const p=loc(s.materials,args[0]);loc(p.sentences,args[1]);C.creditSentence(s,p,args[1]);result=C.studyProgress(s);break;}
   case 'finish':{
    const p=loc(s.materials,args[0]);C.markComplete(s,p);const e=loc(s.history.finishHooks,p.id);if(e.instruction&&!e.answeredAt)C.askFinish(s,e);if(e.practice)C.ensureQueue(s,p.id);result={progress:e.metrics,reply:e.reply,requests:s.requests.filter(x=>!x.doneAt).map(x=>({id:x.id,type:x.type}))};break;
   }
   case 'tasks':C.ensureQueue(s,args[0]);result=C.queueSlots(s).filter(x=>x.pending&&!C.replaceable(s,x.pending)).map(x=>brief(x.pending));break;
   case 'hint':{const t=loc(s.output.tasks,args[0]);C.revealOutputHint(s,t.id);result={level:t.maxHintLevel,hints:t.hints.slice(0,t.maxHintLevel)};break;}
   case 'draft':{const t=loc(s.output.tasks,args[0]);t.draft=args.slice(1).join(' ').slice(0,2000);t.updatedAt=clock();result=brief(t);break;}
   case 'submit':{const t=loc(s.output.tasks,args[0]),value=args.slice(1).join(' ')||t.draft;const a=s.output.attempts.find(x=>x.taskId===t.id&&x.status==='pending'&&x.answer===value)||C.createOutputAttempt(s,t.id,value);
    const r=C.askGrade(s,a.id);result=C.agentRequest(s,r);break;}
   case 'answer':{const packet={format:'yomu-replies',version:1,account:m.account,replies:[{id:args[0],data:json(args[1])}]};const changed=C.acceptReplies(s,packet,m.account);result={applied:changed};break;}
   case 'ask':{const [pid,sid,q,tid]=args,p=loc(s.materials,pid),t=tid?loc(p.chats,tid):{sentenceId:sid==='-'?'':loc(p.sentences,sid).id,selection:'',messages:[]};const r=C.askChat(s,p,t,q);result={threadId:t.id,...C.agentRequest(s,r)};break;}
   case 'save-record':{const raw=json(args[0]),original=args[1]?loc(s.learning,args[1]):{};if(!raw||!(raw.lemma||original.lemma))throw Error('缺少 lemma');const item=C.saveManualLearning(s,{...original,...raw},{id:args[1]||null});if(typeof raw.contextEnabled==='boolean')C.setContextEnabled(item,raw.contextEnabled);result={id:item.id,kind:item.kind,lemma:item.lemma,display:C.displayForm(item.lemma),sense:item.sense};break;}
   case 'audit':{
    result=(s.history.formAudit||[]).filter(x=>x.status==='pending').map(x=>({id:x.id,kind:x.kind,form:x.form,connection:x.connection||'',function:x.function||'',surface:x.surface,meaning:x.meaning,issues:x.issues,source:x.source,at:x.at}));
    mutate=false;break;
   }
   case 'audit-confirm':{
    const kind=flag('kind'),form=flag('form'),fn=flag('function');
    const item=C.confirmFormAudit(s,args[0],{kind:kind||undefined,form:form||undefined,function:fn||undefined});
    result={id:item.id,kind:item.kind,lemma:item.lemma,status:item.status,origin:item.origin};break;
   }
   case 'audit-reject':{const entry=C.rejectFormAudit(s,args[0]);result={id:entry.id,status:entry.status};break;}
   case 'audit-add':{
    const raw=json(args[0]);
    const entry=C.addFormAudit(s,{kind:raw.kind,form:raw.form||raw.lemma,surface:raw.surface,meaning:raw.meaning,explanation:raw.explanation,connection:raw.connection,function:raw.function,example:raw.example,translation:raw.translation,jlpt:raw.jlpt},Array.isArray(raw.issues)?raw.issues:[],raw.source||'skill');
    result={id:entry.id,kind:entry.kind,form:entry.form,function:entry.function||'',status:entry.status};break;
   }
   case 'sense-review':{
    result=C.senseReviewItems(s).map(x=>({id:x.id,lemma:x.lemma,display:C.displayForm(x.lemma),reading:x.reading,meaning:x.meaning,uid:x.graphMapping?.uid,confidence:x.graphMapping?.confidence,reason:x.graphMapping?.reason,candidates:x.graphMapping?.candidates||[]}));
    mutate=false;break;
   }
   case 'sense-accept':{result={accepted:C.acceptSenseReview(s,args[0]||undefined)};break;}
   case 'sense-replace':{const item=C.replaceSense(s,args[0],args[1]);result={id:item.id,lemma:item.lemma,display:C.displayForm(item.lemma),uid:item.graphMapping?.uid,meaning:item.meaning,origin:item.graphMapping?.origin};break;}
   case 'delete-record':C.removeLearningRecords(s,[loc(s.learning,args[0]).id]);result={removed:args[0]};break;
   case 'merge':{if(args.length<2)throw Error('请选择保留项和待合并项');C.mergeSenseRecords(s,args[0],args.slice(1),{allowKindChange:true});result={kept:args[0]};break;}
   case 'import':{
    const pack=json(args[0]);
    if(pack.format==='yomu-news'){const p=C.importNews(s,pack);result={material:p.id,title:p.title};}
    else if(pack.format==='yomu-replies')result={applied:C.acceptReplies(s,pack,m.account)};
    else if(pack.format==='yomu-update'){A.applyPacket(map,pack,m.account);s=A.materialize(map,s);if(!m.account&&pack.account)m.account=pack.account;save(map,m,s);return {imported:pack.rows.length};}
    else {s=C.mergeBackup(s,pack,true);result={materials:s.materials.length,learning:s.learning.length};}break;
   }
   case 'export':{
    let pack=A.packet(map,m.account,m.cursor);if(pack.rows.length){m.lastFrom=m.cursor;m.cursor=pack.rows.map(A.newest).sort().at(-1);}else pack=A.packet(map,m.account,m.lastFrom);
    write(path.resolve(args[0]),JSON.stringify(pack,null,2));save(map,m,s);return {file:path.resolve(args[0]),rows:pack.rows.length};
   }
   case 'backup':write(path.resolve(args[0]),JSON.stringify({...C.backupObject(s),lastUpdate:A.latestUpdate(map)},null,2));return {file:path.resolve(args[0])};
   case 'review':{if(args[2]&&!['paper','indigo','bamboo'].includes(args[2]))throw Error('未知配色');write(path.resolve(args[1]),C.themedReview(s,loc(s.materials,args[0]),args[2]||s.settings.study.theme));return {file:path.resolve(args[1])};}
   case 'lichtung':{
    // Update the Lichtung whiteboard file (graph.json) in place from the
    // archive: matched nodes refresh title/reading/body/status and the yomu
    // snapshot (with graphMapping UID), layout/ink/bin/manual edges stay,
    // new records get fresh slots, connections edges are rewritten
    // (graph-verified plain, candidate/derived dash, evidence in meta).
    // Default board name is yomu in graph.boards[] (created if absent,
    // with boardId/purpose); --board NAME targets another named board,
    // --main updates the main graph instead. --out picks the file
    // (default <dir>/lichtung/graph.json). --html additionally renders the
    // standalone board page. Read-only for the archive itself.
    const L=require('./lichtung.js');
    let htmlArg=null;const htmlAt=args.indexOf('--html');
    if(htmlAt>=0){const next=args[htmlAt+1];
     if(next&&!next.startsWith('--')){htmlArg=path.resolve(next);args.splice(htmlAt,2);}
     else{htmlArg='';args.splice(htmlAt,1);}}
    const mainBoard=args.includes('--main');const boardName=mainBoard?null:(flag('board')||'yomu');const appArg=flag('app');
    const outArg=flag('out'),connectionsArg=flag('connections'),layoutArg=flag('layout');
    const graphFile=outArg?path.resolve(outArg):file('lichtung/graph.json');
    const prior=fs.existsSync(graphFile)?json(graphFile):null;
    if(prior&&(prior.format!=='lichtung'||!prior.graph))
     throw Error('已有文件不是 Lichtung graph.json 格式：'+graphFile);
    const candidates=[connectionsArg&&path.resolve(connectionsArg),
     process.env.YOMU_CONNECTIONS&&path.resolve(process.env.YOMU_CONNECTIONS),
     file('lichtung/graph-connections.json'),
     path.join(os.homedir(),'workspace','yomu-knowledge-engine','graph-connections.json')].filter(Boolean);
    const connectionsFile=candidates.find(p=>fs.existsSync(p))||null;
    const synced=L.syncGraph({doc:prior,boardName,learning:s.learning,
     connections:connectionsFile?json(connectionsFile):null,account:m.account||''});
    let backup=null;
    if(prior){backup=graphFile+'.bak-'+clock().replace(/[:.]/g,'-');
     fs.copyFileSync(graphFile,backup);}
    write(graphFile,JSON.stringify(synced.doc)); // compact, like the app writes it
    result={file:graphFile,backup,board:synced.board,createdBoard:synced.createdBoard,
     created:!prior,nodes:synced.nodes,edges:synced.edges,added:synced.added,
     updated:synced.updated,uidNodes:synced.uidNodes,manualEdges:synced.manualEdges,
     connectionEdges:synced.connectionEdges,verifiedEdges:synced.verifiedEdges,
     candidateEdges:synced.candidateEdges,skippedEdges:synced.skippedEdges,
     connectionsFile,boardId:synced.boardId,purpose:synced.purpose,
     connectionsPreserved:synced.connectionsPreserved,
     app:appArg?path.resolve(appArg):null,
     openWith:(appArg?('打开 '+path.resolve(appArg)+'（Lichtung.html），Settings → Sync 连私库自动同步 lichtung/graph.json，或 Restore workspace 导入 '+graphFile)
      :'打开你的 Lichtung.html 本地网页，Settings → Sync 连私库自动同步 lichtung/graph.json，或 Restore workspace 导入 '+graphFile)+'；白板：'+(synced.board||'主板')};
    if(htmlArg!==null){
     const frequency=await lichtungFrequencyRows(s);
     const stem=L.boardFileStem(boardName||'yomu');
     const dataFile=file('lichtung/'+stem+'.json');
     const priorBoard=fs.existsSync(dataFile)?json(dataFile):null;
     const board=L.buildBoard({name:boardName||'yomu',learning:s.learning,
      connections:m.connections||null,
      external:connectionsFile?json(connectionsFile):null,
      frequencyRows:frequency.rows,
      prior:priorBoard?.format==='yomu-lichtung-board'?priorBoard:null,
      layout:layoutArg?json(path.resolve(layoutArg)):null});
     write(dataFile,JSON.stringify(board,null,2)+'\n');
     const htmlFile=htmlArg||file('lichtung/'+stem+'.html');
     write(htmlFile,L.renderBoardHtml(board));
     result.html=htmlFile;result.htmlData=dataFile;result.frequency=frequency.status;
    }
    mutate=false;break;
   }
   case 'sync':{
    const client=await connectArchive(m,args[0]);
    const out=await client.sync(map,m.hashes||{},(rows,owner)=>A.index(A.materialize(rows,s),owner,rows),undefined,m.connections);m.connections=out.connections;map=out.map;m.hashes=out.hashes;m.account=client.account;m.repo=client.name;m.lastSync={at:clock(),head:out.head};s=A.materialize(map,s);save(map,m,s);return {account:m.account,head:out.head,lastSyncedAt:m.lastSync.at,lastUpdate:A.latestUpdate(map),localPending:m.localPending};
   }
   default:throw Error('未知命令 '+cmd);
  }
  if(mutate){
    // Seed default preferences only on the first actual write; capture later edits by field.
    A.capture(map,map.size?before:new Map(),s,A.writerId(cmd==='init'?'bootstrap':cmd==='import'?'import':source,m.device));save(map,m,s);
  }return result;
 }finally{fs.unlinkSync(lock);}
}
main().then(print).catch(e=>{console.error(e.message);process.exitCode=1;});
