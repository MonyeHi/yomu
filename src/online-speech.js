let onlineSpeechController=null,onlineSpeechAudio=null,onlineSpeechObjectURL=null,onlineSpeechCooldownUntil=0,onlineSpeechOffer='';
const onlineSpeechCache=new Map();
function stopOnlineSpeech(){
  onlineSpeechController?.abort();onlineSpeechController=null;
  if(onlineSpeechAudio){try{onlineSpeechAudio.pause();onlineSpeechAudio.removeAttribute('src');onlineSpeechAudio.load();}catch{}onlineSpeechAudio=null;}
  if(onlineSpeechObjectURL){URL.revokeObjectURL(onlineSpeechObjectURL);onlineSpeechObjectURL=null;}
}
function onlinePronunciationLink(text){return 'https://translate.google.com/?sl=ja&tl=zh-CN&text='+encodeURIComponent(String(text||'').slice(0,2000))+'&op=translate';}
function onlineBackupHTML(text){return '<a class="online-tts-backup" href="'+esc(onlinePronunciationLink(text))+'" target="_blank" rel="noopener noreferrer">备用：在 Google 翻译听发音 '+icon('link')+'</a>';}
function onlineSpeechBarHTML(message,text,extra=''){
  return '<div class="online-tts-top"><div>'+icon('volume')+'<span class="online-tts-message">'+esc(message)+'</span></div><button class="icon-button" data-action="stop-speech" aria-label="关闭朗读">'+icon('close')+'</button></div>'+extra+'<div class="online-tts-credit"><a href="https://voicevox.hiroshiba.jp/product/shikoku_metan/" target="_blank" rel="noopener noreferrer">'+ONLINE_TTS_CREDIT+'</a></div>'+onlineBackupHTML(text);
}
function setOnlineSpeechBar(html){const bar=$('#speech-bar');bar.className='speech-bar online-speech';bar.innerHTML=html;bar.hidden=false;return bar;}
function offerOnlineSpeech(text){
  onlineSpeechOffer=text;
  setOnlineSpeechBar(onlineSpeechBarHTML('无需安装日语语音，也可以在线朗读',text,'<p class="online-tts-help">直接生成日语发音，无需安装系统日语语音。</p><button class="button small" data-action="use-online-speech">'+icon('volume')+'使用免费在线朗读</button>'));
}
function showOnlineSpeechFailure(error,text){
  if(error.retryAfter)onlineSpeechCooldownUntil=Date.now()+error.retryAfter*1000;
  stopSpeech();
  setOnlineSpeechBar(onlineSpeechBarHTML('在线语音暂未就绪',text,'<p class="online-tts-help">'+esc(error.message||'请稍后重试。')+'</p>'));
}
function rememberOnlineSpeech(text,result){
  onlineSpeechCache.delete(text);onlineSpeechCache.set(text,result);
  let bytes=[...onlineSpeechCache.values()].reduce((n,x)=>n+x.blob.size,0);
  while(onlineSpeechCache.size>12||bytes>15*1024*1024){const key=onlineSpeechCache.keys().next().value;bytes-=onlineSpeechCache.get(key).blob.size;onlineSpeechCache.delete(key);}
}
async function playOnlineSpeechResult(result,text,turn){
  if(turn!==speechRunId)return;
  setOnlineSpeechBar(onlineSpeechBarHTML('日语语音已就绪',text,'<audio id="online-tts-audio" controls preload="metadata" aria-label="在线日语朗读播放器"></audio><button class="button secondary small online-play-now" data-action="play-online-speech" hidden>'+icon('volume')+'点击播放</button>'));
  const audio=$('#online-tts-audio');onlineSpeechAudio=audio;
  onlineSpeechObjectURL=URL.createObjectURL(result.blob);audio.src=onlineSpeechObjectURL;audio.playbackRate=state.settings.speechRate;audio.defaultPlaybackRate=state.settings.speechRate;audio.preservesPitch=true;
  const message=value=>{if(turn===speechRunId&&$('.online-tts-message'))$('.online-tts-message').textContent=value;};
  audio.onplaying=()=>{message('正在朗读日语');const button=$('.online-play-now');if(button)button.hidden=true;};
  audio.onpause=()=>{if(!audio.ended)message('已暂停 · 可以继续播放');};
  audio.onended=()=>message('播放完毕 · 可以再次播放');
  audio.onerror=()=>{if(turn!==speechRunId)return;onlineSpeechCache.delete(text);showOnlineSpeechFailure(new Error('当前音频无法播放，请重试，或使用下方的备用发音。'),text);};
  try{await audio.play();}catch(error){
    if(turn!==speechRunId)return;
    if(error.name==='NotAllowedError'){message('语音已就绪，点击播放即可');const button=$('.online-play-now');if(button)button.hidden=false;}
    else{onlineSpeechCache.delete(text);showOnlineSpeechFailure(new Error('浏览器暂时无法播放这段音频，请重试或使用备用发音。'),text);}
  }
}
async function speakOnlineJapanese(text){
  text=String(text||'').trim();if(!text)return;
  if([...text].length>1000){toast('免费在线朗读每次最多 1,000 字，请选中较短的一段再朗读。',true);return;}
  stopSpeech();const turn=speechRunId;
  const cached=onlineSpeechCache.get(text);
  if(cached){rememberOnlineSpeech(text,cached);await playOnlineSpeechResult(cached,text,turn);return;}
  const controller=new AbortController();onlineSpeechController=controller;
  setOnlineSpeechBar(onlineSpeechBarHTML('正在请求免费日语语音…',text,'<div class="online-tts-wait"><span class="spinner"></span><span>无需系统日语语音 · 免费服务可能排队</span></div>'));
  try{
    const message=value=>{if(turn===speechRunId&&$('.online-tts-message'))$('.online-tts-message').textContent=value;};
    if(Date.now()<onlineSpeechCooldownUntil){message('服务限流，'+Math.ceil((onlineSpeechCooldownUntil-Date.now())/1000)+' 秒后自动尝试');await abortableTtsDelay(onlineSpeechCooldownUntil-Date.now(),controller.signal);}
    const result=await withRetry(attempt=>synthesizeOnlineSpeech(text,{signal:controller.signal,onProgress:value=>message(value+' · '+attempt+' / 3')}),{signal:controller.signal,onRetry:({nextAttempt,delay,error})=>{if(error.retryAfter)onlineSpeechCooldownUntil=Date.now()+error.retryAfter*1000;message('生成未完成，'+Math.ceil(delay/1000)+' 秒后自动重试 · '+nextAttempt+' / 3');}});
    if(turn!==speechRunId)return;rememberOnlineSpeech(text,result);await playOnlineSpeechResult(result,text,turn);
  }catch(error){if(turn!==speechRunId||error.name==='AbortError')return;showOnlineSpeechFailure(error,text);}
  finally{if(onlineSpeechController===controller)onlineSpeechController=null;}
}
async function speakJapanese(text){return state.settings.speechProvider==='system'?speakSystemJapanese(text):speakOnlineJapanese(text);}
function speechSettingsHTML(){
  const system=state.settings.speechProvider==='system',voices=availableJapaneseVoices();
  return '<section class="panel speech-settings"><div class="panel-heading"><h2>免费日语朗读与词典</h2><span class="pill neutral">无需 API Key</span></div><p class="field-help">没有日语系统语音，也可以用在线方式直接在这里听发音，不消耗 Agent 额度。</p><div class="field-row" style="margin-top:18px"><div class="field"><label for="speech-provider">朗读方式</label><select id="speech-provider"><option value="online"'+(!system?' selected':'')+'>免费在线 · VOICEVOX</option><option value="system"'+(system?' selected':'')+'>设备语音 · 已安装的日语语音</option></select></div><div class="field"><label for="speech-rate">朗读速度</label><select id="speech-rate">'+[[0.7,'慢速 · 0.7×'],[0.9,'稍慢 · 0.9×'],[1,'自然 · 1.0×'],[1.15,'稍快 · 1.15×']].map(([v,l])=>'<option value="'+v+'"'+(state.settings.speechRate===v?' selected':'')+'>'+l+'</option>').join('')+'</select></div></div>'+
    (system?'<div class="field"><label for="speech-voice">设备日语语音</label><select id="speech-voice">'+speechOptionsHTML()+'</select><p id="speech-availability" class="field-help">'+(voices.length?'检测到 '+voices.length+' 个日语语音。':'此设备没有可用的日语语音，请将“朗读方式”切换为“免费在线 · VOICEVOX”。')+'</p></div>':'<div class="online-tts-notice"><p>'+icon('volume')+'<strong>'+ONLINE_TTS_CREDIT+'</strong></p></div>')+
    '<div class="speech-settings-foot" style="margin-top:17px"><button class="button secondary small" data-action="test-speech">'+icon('volume')+'试听日语</button>'+(system?'':'<a class="link-button" href="https://voicevox.su-shiki.com/su-shikiapis/ttsquest/" target="_blank" rel="noopener noreferrer">服务说明</a>')+'</div><div class="divider"></div><p class="field-help">备用发音：若在线服务暂时繁忙，可打开 Google 翻译，点击日语文本下的扬声器。打开链接时文字会交给该网站。</p><div style="margin-top:9px">'+onlineBackupHTML('こんにちは。')+'</div><div class="divider"></div><p class="field-help">点击词语可打开 Jisho（日英）或 Weblio（日中）。词典需要联网，查询词会发送到对应网站。</p></section>';
}
function refreshSpeechSettings(){const panel=$('.speech-settings');if(panel)panel.outerHTML=speechSettingsHTML();}

