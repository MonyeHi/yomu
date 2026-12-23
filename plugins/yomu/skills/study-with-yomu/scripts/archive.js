function createYomuArchive(C) {
  const historyKinds=['sentences','passages','chats','api','activity','senseMerges','senseAssignments','reviews','learningRemovals','finishHooks','formAudit'];
  const kinds=new Set(['profile','preference','material','support','read','thread','message','learning','archive','task','attempt','output','request',...historyKinds.map(k=>'history-'+k)]);
  const prefKeys=['study','prompts','context','outputPrefs','autoLearn','codebook','fontSize','furigana','translations','hideKnown','readingOnly','speechProvider','speechVoiceURI','speechRate'];
  const safeKey=k=>typeof k==='string'&&!['__proto__','prototype','constructor'].includes(k);
  const mapKey=(k,id)=>JSON.stringify([k,id]);
  const stable=(key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value;
  const same=(a,b)=>JSON.stringify(a,stable)===JSON.stringify(b,stable);
  const copy=x=>JSON.parse(JSON.stringify(x));
  function strip(data,keys){return Object.fromEntries(Object.entries(data).filter(([k])=>!keys.includes(k)));}
  function project(s) {
    const rows=new Map();
    const add=(kind,id,data)=>rows.set(mapKey(kind,id),{kind,id,data});
    add('profile','reader',s.profile);
    for(const k of prefKeys){
      const v=s.settings[k];if(v===undefined)continue;
      if(k==='prompts'||k==='study'){for(const [name,value] of Object.entries(v))add('preference',k+'.'+name,{value});}
      else add('preference',k,{value:v});
    }
    add('output','settings',{epoch:s.output.epoch,resetAt:s.output.resetAt});
    for(const p of s.materials){
      add('material',p.id,{...strip(p,['sentences','analysis','chats','readIds']),summary:p.analysis?.summary||''});
      for(const a of p.analysis?.sentences||[])add('support',p.id+'/'+a.id,{pid:p.id,support:a});
      for(const sid of p.readIds)add('read',p.id+'/'+sid,{pid:p.id,sid});
      for(const t of p.chats){
        add('thread',t.id,{...strip(t,['messages']),pid:p.id});
        for(const m of t.messages)add('message',m.id,{...m,pid:p.id,tid:t.id});
      }
    }
    for(const [kind,list] of [['request',s.requests||[]],['learning',s.learning],['archive',s.learningArchive],['task',s.output.tasks],['attempt',s.output.attempts]])for(const row of list)add(kind,row.id,row);
    for(const k of historyKinds)for(const row of s.history[k]||[])add('history-'+k,row.id,row);
    return rows;
  }
  function valid(row){
    if(!row||!kinds.has(row.kind)||typeof row.id!=='string'||!row.id.length||row.id.length>2200||!row.data||typeof row.data!=='object'||Array.isArray(row.data)||!row.clock||typeof row.clock!=='object'||Array.isArray(row.clock))throw Error('学习记录的类型、编号或版本无效。');
    const stampOK=v=>typeof v==='string'&&/^\d{13,15}-[a-zA-Z0-9_-]{1,100}$/.test(v);
    if((row.deleted&&!stampOK(row.deleted))||Object.entries(row.clock).some(([k,v])=>!safeKey(k)||!stampOK(v))||Object.keys(row.data).some(k=>!safeKey(k)||!Object.hasOwn(row.clock,k)))throw Error('学习记录含有无效字段或时间版本。');
    if(row.kind==='preference'&&!prefKeys.includes(row.id)&&!(row.id.startsWith('prompts.')&&Object.hasOwn(C.PROMPTS,row.id.slice(8)))&&!(row.id.startsWith('study.')&&Object.hasOwn(C.studyPrefs(),row.id.slice(6))))throw Error('未知的可同步设置。');
    return row;
  }
  function newest(r){return [r.deleted||'',...Object.values(r.clock)].sort().at(-1)||'';}
  const sourceNames={'local':'本地网页版','github-pages':'GitHub 网页版',muse:'Muse','chatgpt-skill':'ChatGPT Skill','chatgpt-plugin':'ChatGPT 插件',dot:'Dot',import:'文件导入',unknown:'未知来源','local-web':'本地网页版',skill:'Skill',plugin:'插件'};
  function writerId(source,device){
    const tag=source==='bootstrap'||Object.hasOwn(sourceNames,source)?source:'unknown';
    return 'yomu_'+tag+'_'+String(device).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,65);
  }
  function latestUpdate(rows){
    let latest='';
    for(const row of rows.values()){
      if(['history-activity','history-api','request','output'].includes(row.kind))continue;
      if(row.deleted>latest)latest=row.deleted;
      for(const [field,stamp] of Object.entries(row.clock||{})){
        if(row.kind==='material'&&['lastReadAt','lastSentence','updatedAt'].includes(field))continue;
        if(stamp>latest)latest=stamp;
      }
    }
    if(!latest||latest.startsWith('0000000000001-'))return null;
    const match=/^(\d{13,15})-yomu_([a-z-]+)_/.exec(latest);
    const source=match&&Object.hasOwn(sourceNames,match[2])?match[2]:'unknown';
    return {at:new Date(Number(latest.split('-')[0])).toISOString(),source};
  }
  function alive(r){return !!r&&Object.values(r.clock).some(v=>v>(r.deleted||''));}
  function hash(value){let h=2166136261;for(const char of value)h=Math.imul(h^char.codePointAt(0),16777619);return h>>>0;}
  function part(kind,id){return 'archive/v1/'+kind+'/'+(hash(id)%16).toString(16)+'.jsonl';}
  function combineArray(k,a,b){
    const keys={hintLog:x=>x.id,learningEvents:x=>x,creditOrigins:x=>x,askedEvents:x=>x,aliases:x=>x,variants:x=>x,sources:x=>x.id,examples:x=>x.ja,evidence:x=>x.eventId||x.outputAttemptId||x.at+'|'+x.text,encodings:x=>x.id};
    if(!Object.hasOwn(keys,k)||!Array.isArray(a)||!Array.isArray(b))return b;
    const byId=new Map();for(const x of [...a,...b]){const id=keys[k](x);if(id!==undefined)byId.set(id,x);}
    return [...byId.values()];
  }
  function join(left,right){
    valid(right);if(!left)return copy(right);
    const deleted=[left.deleted||'',right.deleted||''].sort()[1],clock={},data={};
    for(const k of [...new Set([...Object.keys(left.clock),...Object.keys(right.clock)])].sort()){
      const l=left.clock[k]||'',r=right.clock[k]||'';
      const win=r>l||r===l&&JSON.stringify(right.data[k])>JSON.stringify(left.data[k])?right:left;
      const version=win.clock[k];
      if(version<=deleted)continue;
      clock[k]=version;
      if(Object.hasOwn(win.data,k)){
        let value=win.data[k];
        if(l>deleted&&r>deleted){const other=win===right?left:right;value=combineArray(k,other.data[k],value);if(k==='maxHintLevel')value=Math.max(left.data[k]||0,right.data[k]||0);}
        data[k]=value;
      }
    }
    return {kind:left.kind,id:left.id,data,clock,deleted};
  }
  function fromRows(rows=[]){const map=new Map();for(const r of rows){const k=mapKey(r.kind,r.id);map.set(k,join(map.get(k),r));}return map;}
  function newStamp(map,writer){let t=Date.now();for(const r of map.values())t=Math.max(t,Number(newest(r).split('-')[0]||0)+1);return String(t)+'-'+writer;}
  function capture(rows,before,s,writer){
    const after=project(s);const stamp=writer.startsWith('yomu_bootstrap_')?'0000000000001-'+writer:newStamp(rows,writer);
    for(const [key,row] of after){
      const old=before.get(key);if(old&&same(old.data,row.data))continue;
      const prior=rows.get(key),r=prior?copy(prior):{kind:row.kind,id:row.id,data:{},clock:{},deleted:''};
      for(const k of new Set([...Object.keys(old?.data||{}),...Object.keys(row.data)])){
        if(old&&same(old.data[k],row.data[k]))continue;
        r.clock[k]=stamp;if(row.data[k]===undefined)delete r.data[k];else r.data[k]=copy(row.data[k]);
      }
      rows.set(key,r);
    }
    for(const [key,old] of before)if(!after.has(key)){rows.set(key,{kind:old.kind,id:old.id,data:{},clock:{},deleted:stamp});}
    // Projected values contain live references to app objects. The next diff needs a frozen baseline.
    return new Map([...after].map(([k,v])=>[k,copy(v)]));
  }
  function materialize(map,local){
    const s=C.freshState();s.id=local.id;s.createdAt=local.createdAt;s.settings={...local.settings,prompts:{...local.settings.prompts},study:C.studyPrefs(local.settings.study)};
    const values=[...map.values()].filter(alive).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0),materials=new Map(),threads=new Map();
    for(const r of values){
      const d=copy(r.data);
      switch(r.kind){
        case 'profile':s.profile=d;break;
        case 'preference':if(r.id.startsWith('prompts.'))s.settings.prompts[r.id.slice(8)]=d.value;else if(r.id.startsWith('study.'))s.settings.study[r.id.slice(6)]=d.value;else s.settings[r.id]=d.value;break;
        case 'output':Object.assign(s.output,{epoch:d.epoch,resetAt:d.resetAt});break;
        case 'material':{const p={...d,id:r.id,readIds:[],chats:[],analysis:{summary:d.summary||'',sentences:[]}};delete p.summary;materials.set(r.id,p);s.materials.push(p);break;}
        case 'thread':threads.set(r.id,{...d,id:r.id,messages:[]});break;
        case 'request':s.requests.push({...d,id:r.id});break;
        case 'learning':s.learning.push({...d,id:r.id});break;
        case 'archive':s.learningArchive.push({...d,id:r.id});break;
        case 'task':s.output.tasks.push({...d,id:r.id});break;
        case 'attempt':s.output.attempts.push({...d,id:r.id});break;
        default:if(r.kind.startsWith('history-')){const k=r.kind.slice(8);(s.history[k]||(s.history[k]=[])).push({...d,id:r.id});}
      }
    }
    for(const r of values){const d=r.data;
      if(r.kind==='support'&&materials.has(d.pid))materials.get(d.pid).analysis.sentences.push(d.support);
      if(r.kind==='read'&&materials.has(d.pid))materials.get(d.pid).readIds.push(d.sid);
      if(r.kind==='message'&&threads.get(d.tid)?.pid===d.pid)threads.get(d.tid).messages.push(strip(d,['pid','tid']));
    }
    for(const t of threads.values()){t.messages.sort((a,b)=>String(a.at).localeCompare(String(b.at)));materials.get(t.pid)?.chats.push(t);}
    for(const p of materials.values()){if(!p.analysis.sentences.length&&!p.analysis.summary)p.analysis=null;else p.analysis.sentences.sort((a,b)=>Number(a.id.slice(1))-Number(b.id.slice(1)));}
    const clean=C.sanitizeState(s);if(local.cleanerUndo)clean.cleanerUndo=local.cleanerUndo;return clean;
  }
  function packet(rows,account='',since=''){return {format:'yomu-update',version:1,account,createdAt:new Date().toISOString(),lastUpdate:latestUpdate(rows),rows:[...rows.values()].filter(r=>newest(r)>since)};}
  function applyPacket(map,pack,account=''){
    if(pack?.format!=='yomu-update'||pack.version!==1||!Array.isArray(pack.rows)||pack.rows.length>600000||typeof pack.account!=='string'||(pack.account!==''&&!/^github:\d+$/.test(pack.account)))throw Error('不支持的学习更新格式。');
    if(account&&pack.account&&account!==pack.account)throw Error('这份更新属于另一个 GitHub 账号。');
    const staged=fromRows(pack.rows);for(const [k,r] of staged)map.set(k,join(map.get(k),r));return map;
  }
  function shards(map){const files=new Map();for(const r of map.values()){const key=part(r.kind,r.id);if(!files.has(key))files.set(key,[]);files.get(key).push(r);}
    return new Map([...files].map(([path,rows])=>[path,rows.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(r=>JSON.stringify(r,stable)).join('\n')+'\n']));}
  function readLines(text){return text.split('\n').filter(Boolean).map(line=>valid(JSON.parse(line)));}
  function index(s,account,rows=project(s)){const p=C.continueReadingMaterial(s);return {format:'yomu-archive',version:1,account,lastUpdate:latestUpdate(rows),metrics:C.studyProgress(s),lastReadingAt:[...s.history.sentences,...s.history.passages].map(x=>x.at).sort().at(-1)||'',latestMaterial:p?.id||null,nextTasks:C.queueSlots(s).map(x=>x.pending?.id).filter(Boolean),pendingHooks:(s.history.finishHooks||[]).filter(x=>x.instruction&&!x.answeredAt).map(x=>x.id),pendingRequests:(s.requests||[]).filter(x=>!x.doneAt).map(x=>({id:x.id,type:x.type})).sort((a,b)=>a.id.localeCompare(b.id)),parts:[...new Set([...rows.values()].map(r=>part(r.kind,r.id)))].sort(),layout:'archive/v1/{kind}/{fnv32-mod16}.jsonl'};}
  return {kinds,sourceNames,writerId,latestUpdate,project,valid,newest,alive,hash,part,join,fromRows,mapKey,capture,materialize,packet,applyPacket,shards,readLines,index};
}
if(typeof module!=='undefined'&&module.exports)module.exports=createYomuArchive;
