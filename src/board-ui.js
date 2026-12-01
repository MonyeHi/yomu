let boardPlayer = null;

function disposeBoardPlayer() {
  if (!boardPlayer) return;
  clearTimeout(boardPlayer.timer);
  boardPlayer.audio?.pause();
  if (boardPlayer.url) URL.revokeObjectURL(boardPlayer.url);
  boardPlayer = null;
}

async function cachedBoardAudio(key, update) {
  let cache;
  try {
    cache = await new Promise((resolve,reject)=>{
      const req = indexedDB.open('yomu-board-audio',1);
      req.onupgradeneeded = ()=>req.result.createObjectStore('audio');
      req.onsuccess = ()=>resolve(req.result);
      req.onerror = ()=>reject(req.error);
      req.onblocked = ()=>reject(Error('缓存暂不可用'));
    });
    return await new Promise((resolve,reject)=>{
      const tx=cache.transaction('audio',update?'readwrite':'readonly'), store=tx.objectStore('audio');
      const req=update?store.put(update,key):store.get(key);
      tx.oncomplete=()=>resolve(req.result);
      tx.onerror=tx.onabort=()=>reject(tx.error);
    });
  } catch {return null;}
  finally {cache?.close();}
}

function boardSentence(p,sid,term=-1) {
  const sentence=p.sentences.find(s=>s.id===sid);
  const tokens=p.analysis?.sentences.find(a=>a.id===sid)?.tokens;
  if(!tokens?.length)return esc(sentence.text);
  let start=0;
  return tokens.map((token,index)=>{
    const hit=term===start;
    start+=token.surface.length;
    return token.gap?esc(token.surface):'<button class="board-word'+(hit?' board-word-speaking':'')+'" data-action="board-word" data-index="'+index+'">'+esc(token.surface)+'</button>';
  }).join('');
}

function renderBoardFrame(player,time) {
  if(boardPlayer!==player)return;
  if(Number.isFinite(time)&&player.track){
    let index=player.track.steps.findLastIndex(step=>step.start<=time+0.001);
    player.step=Math.max(0,index);
  }
  const frame=player.board.steps[player.step],timing=player.track?.steps[player.step];
  const active=Number.isFinite(time)?timing?.words?.find(word=>time>=word.start&&time<word.end)?.offset:undefined;
  if(player.lastStep!==player.step){
    player.lastStep=player.step;
    const card=$('#board-frame');
    card.innerHTML='<div class="board-node board-focus" lang="ja">'+esc(frame.focus||player.board.ja)+'</div><div class="board-connector" aria-hidden="true">↓</div><div class="board-node board-note">'+esc(frame.note)+'</div>';
  }
  if(player.lastWord!==active||!$('#board-source').hasChildNodes()){
    player.lastWord=active;
    $('#board-source').innerHTML=boardSentence(player.material,player.sid,active);
  }
  $('#board-position').textContent=(player.step+1)+' / '+player.board.steps.length;
  $('#board-prev').disabled=player.step===0;
  $('#board-next').disabled=player.step===player.board.steps.length-1;
}

function attachBoardAudio(player,record,cached=true) {
  if(boardPlayer!==player||player.audio||record?.track?.version!==1||record.track.key!==player.key||
     !(record.blob instanceof Blob)||!record.blob.size||record.track.steps?.length!==player.board.steps.length||
     !record.track.steps.every((row,i,rows)=>Number.isFinite(row.start)&&row.start>=0&&(!i||rows[i-1].start<row.start)))return false;
  player.track=record.track;
  player.url=URL.createObjectURL(record.blob);
  const audio=document.createElement('audio');
  player.audio=audio;audio.controls=true;audio.preload='metadata';audio.src=player.url;
  for(const event of ['timeupdate','seeking','seeked','ended'])audio.addEventListener(event,()=>renderBoardFrame(player,audio.currentTime));
  audio.addEventListener('loadedmetadata',()=>{if(boardPlayer===player&&player.step)audio.currentTime=player.track.steps[player.step].start;});
  $('#board-audio').replaceChildren(audio);$('#board-status').textContent=(cached?'已缓存':'已下载')+' · 英语讲解 / 日语朗读（VOICEVOX: 四国めたん）';
  $('#board-sync').hidden=true;
  return true;
}

async function loadBoardAudio(player) {
  if(boardPlayer!==player||player.loading||player.audio)return;
  clearTimeout(player.timer);player.loading=true;
  try{
    const key=player.key||=await Core.boardAudioKey(player.board);
    if(boardPlayer!==player)return;
    const client=exchange.client,owner=client?.account||exchange.owner||'';
    const cacheKey=[owner,client?.name||exchange.name,key].join('/');
    const local=await cachedBoardAudio(cacheKey);
    if(boardPlayer!==player)return;
    if(local&&attachBoardAudio(player,local))return;
    if(!client){$('#board-status').textContent='连接私有学习档案后可获取配音。';return;}
    const track=await client.boardFile(key,'json');
    if(boardPlayer!==player||client!==exchange.client)return;
    if(track?.status==='failed'){
      $('#board-status').textContent='配音未完成，可重新提交。';
      $('#board-retry').hidden=false;
      return;
    }
    const blob=track?.status==='ready'?await client.boardFile(key,'mp3'):null;
    if(boardPlayer!==player||client!==exchange.client)return;
    if(blob){
      const record={track,blob};
      const saved=await cachedBoardAudio(cacheKey,record);
      if(attachBoardAudio(player,record,!!saved))return;
    }
    $('#board-status').textContent='等待云端配音，可先翻看板书。';
    player.timer=setTimeout(()=>loadBoardAudio(player),20000);
  }catch{
    if(boardPlayer===player)$('#board-status').textContent='暂时无法获取配音，可刷新重试。';
  }finally{player.loading=false;}
}

function showSentenceBoard(material,sid,message=null) {
  const support=material.analysis?.sentences.find(a=>a.id===sid);
  const board=message?message.board:support?.board;
  showModal('互动白板','<div class="yomu-board"><p id="board-source" class="board-source" lang="ja"></p>'+
    (board?'<div id="board-frame" aria-live="polite"></div><div class="board-controls"><button class="button secondary small" id="board-prev" data-action="board-step" data-value="-1">上一步</button><span id="board-position"></span><button class="button secondary small" id="board-next" data-action="board-step" data-value="1">下一步</button></div><div id="board-audio"></div><p class="field-help" id="board-status" role="status">正在检查配音…</p><div class="board-controls"><button id="board-sync" class="button ghost small" data-action="board-sync">刷新配音</button><button id="board-retry" class="button ghost small" data-action="board-retry" hidden>重新提交配音</button><button class="button ghost small" data-action="board-ask">问这一步</button></div>':'<p id="board-status" class="field-help">这句还没有板书。</p><button class="button secondary small" data-action="board-generate">生成板书</button>')+
    '</div>', '', {type:'board',large:true});
  boardPlayer={material,sid,message,support,board,step:0};
  if(board){renderBoardFrame(boardPlayer);void loadBoardAudio(boardPlayer);}
  else $('#board-source').innerHTML=boardSentence(material,sid);
}

async function boardAction(action,el) {
  if(action==='open-board'){
    const p=getMaterial();if(p)showSentenceBoard(p,el.dataset.sid);
    return true;
  }
  if(action==='chat-board'){
    const p=getMaterial(ui.chat?.pid),thread=ui.chat?.thread,m=thread?.messages.find(x=>x.id===el.dataset.id);
    if(p&&m&&p.sentences.some(s=>s.id===thread.sentenceId))showSentenceBoard(p,thread.sentenceId,m);
    return true;
  }
  const player=boardPlayer;if(!player||!action.startsWith('board-'))return false;
  const {material,sid,support,message}=player;
  if(action==='board-step'){
    player.step=Math.max(0,Math.min(player.board.steps.length-1,player.step+Number(el.dataset.value)));
    if(player.audio&&player.audio.readyState)player.audio.currentTime=player.track.steps[player.step].start;
    renderBoardFrame(player);
  }else if(action==='board-sync'){
    if(exchange.client)await syncNow(true);
    await loadBoardAudio(player);
  }else if(action==='board-retry'){
    const board=Core.saveBoard(player.board,player.board.ja);
    (message||support).board=board;
    await persist();showSentenceBoard(material,sid,message);
  }else if(action==='board-generate'){
    if(isWorking()||!sessionKey){if(!sessionKey)toast('请先在 AI 工作台配置 DeepSeek。',true);return true;}
    el.disabled=true;
    $('#board-status').textContent='正在生成板书…';
    const sentence=material.sentences.find(s=>s.id===sid);
    await runTask('正在生成板书',async signal=>{
      const data=await withRetry(async()=>{
        const payload=await callAI([{role:'system',content:Core.BOARD_RULES+' 只返回 {"board":{...}}。'},{role:'user',content:JSON.stringify({sentence:sentence.text,translation:support?.translation,grammar:support?.grammar,answer:message?.content})}],{json:true,maxTokens:1800,signal});
        const result=Core.saveBoard(payload.board,sentence.text,support?.tokens);
        if(!result)throw Error('AI 没有返回完整板书。');
        return result;
      },{signal});
      (message||support).board=data;
      await persist();
      if(boardPlayer===player)showSentenceBoard(material,sid,message);
    });
    if(boardPlayer===player){el.disabled=false;$('#board-status').textContent=ui.lastError||'可以重新尝试生成板书。';}
  }else if(action==='board-word'||action==='board-ask'){
    const token=support?.tokens[Number(el.dataset.index)];
    const selection=token?.surface||player.board?.steps[player.step]?.focus||'';
    const target=token?tokenItem(token,{text:player.board?.ja||material.sentences.find(s=>s.id===sid)?.text}):null;
    openChat(material,selection,sid,null,target);
  }else return false;
  return true;
}
