function learningNoticeForEvent(eventId){
  const items=state.learning.filter(x=>arr(x.learningEvents).includes(eventId));if(!items.length)return '';
  const label=x=>x.lemma+(x.kind==='vocabulary'&&x.sense?' · '+x.sense:'');
  const locked=items.filter(x=>x.manualStatus&&x.status!=='learning');
  return '已记录本轮学习需求：'+items.slice(0,8).map(label).join('、')+'。'+(locked.length?'其中 '+locked.length+' 项保留你手动确认的状态；需要重学时可在条目中改为“学习中”。':'对应义项已标为学习中。');
}
function mountEntryLearning(item){
  let html=senseMappingHTML(item);
  html+=(item.kind==='vocabulary'?'<p class="sense-caption">独立义项：'+esc(item.sense||item.meaning||'尚未区分')+'</p>':'');
  if(item.legacySense)html+='<p class="legacy-sense-hint">这是旧版保留的条目。原有状态、笔记和累计次数未拆分；若含多个意思，可分别添加义项。旧记录不会自动套用到其他意思。</p>';
  html+='<div class="entry-encoding"><button class="button secondary small" data-action="entry-encoding">'+icon('spark')+'记忆编码</button>'+(item.kind==='vocabulary'?'<button class="button ghost small" data-action="add-sense">'+icon('plus')+'添加其他义项</button>':'')+'</div>';
  const saved=arr(item.encodings).slice(-2).reverse();
  if(saved.length)html+='<section class="detail-section"><h3>保存的记忆编码</h3>'+saved.map(e=>'<details class="encoding-snapshot"><summary>'+fmtDate(e.at)+' · '+(e.codebookUsed?'使用了密码本':'建议编码')+'</summary><div class="structured-answer">'+renderAnswerBlocks(e.blocks)+'</div></details>').join('')+'</section>';
  $('.meaning-text')?.insertAdjacentHTML('afterend',html);
}
function contextSettingsHTML(){const cfg=state.settings.context||CONTEXT_DEFAULTS;
  return '<section class="panel context-settings"><div class="panel-heading"><h2>学习上下文与用量</h2><button type="button" class="button ghost small" data-action="reset-context">恢复推荐</button></div><p class="field-help">默认只附加当前原句或分析批次匹配的义项，不发送整个学习档案。浏览器在本机匹配词语、已见形式与常见活用；已有注释可进一步锁定义项。AI 仍须核对本句意思，不能把另一义项的掌握状态套用过来。</p><div class="field-row">'+[['related','匹配义项上限',0,200],['maxChars','学习数据字符上限',1000,30000],['weakWords','额外复现词（默认 0）',0,200]].map(([key,label,min,max])=>'<div class="field"><label for="context-'+key+'">'+label+'</label><input id="context-'+key+'" name="context_'+key+'" type="number" min="'+min+'" max="'+max+'" step="1" value="'+cfg[key]+'"></div>').join('')+'</div><p class="field-help">额外复现设为 0 时，不加入原文以外的学习中词或新词。想在例句里顺便复习时可设为 3–5；它不会增加遇见次数。词条笔记仅在直接询问该词时附加短摘录。选词聊天按当前句筛选，略过仅由 AI 新收录、还没有阅读或学习记录的条目；当前提问目标优先。分析文章时保留匹配义项名称，帮助避免重复建义项。</p><details class="prompt-details"><summary>历史对话上限</summary><div class="field-row">'+[['historyMessages','历史消息条数',0,24],['historyChars','历史消息字符上限',1000,16000]].map(([key,label,min,max])=>'<div class="field"><label for="context-'+key+'">'+label+'</label><input id="context-'+key+'" name="context_'+key+'" type="number" min="'+min+'" max="'+max+'" value="'+cfg[key]+'"></div>').join('')+'</div></details><details class="prompt-details"><summary>学习记录与次数怎样更新？</summary><p class="field-help">分析文章会收录词汇和语法，不等于你已经读过或掌握。把句子标为已读时，该句中每个义项的遇见次数加 1；同一句多次出现仍计 1。重开文章、重做分析、重新标记同一句不会重复累计。直接询问某义项时记录一次提问及学习需求，自动重试不重复计数；手动确认的掌握状态优先保留。AI 例句、上下文匹配与闪卡复习不增加阅读遇见次数。</p></details><p class="field-help">字符上限只计算学习档案，不是 token 数；原文、提示词、问题与允许的历史另计。普通选词聊天附原句与必要相邻句，询问全文时才附全文。停用上下文的记录和消息不会作为历史资料自动附加。</p></section>';
}
function codebookSettingsHTML(){return '<section class="panel codebook-settings" id="codebook-settings"><div class="panel-heading"><h2>我的日语密码本</h2><span class="pill neutral">仅编码请求使用</span></div><form id="codebook-form"><div class="field"><label for="codebook-text">假名、声音与画面的对应规则</label><textarea id="codebook-text" name="codebook" rows="9" maxlength="24000" spellcheck="false" placeholder="可直接粘贴自己的密码本，格式不限。建议每行一条：&#10;假名＝形象（使用条件）&#10;也可写长音、促音、浊音、音序规则与宫殿站点。">'+esc(state.settings.codebook||'')+'</textarea><p class="field-help">使用独立的普通文本框，无需 JSON 或专门语法。它与词条笔记分开保存，只在你点击“记忆编码”并生成时发送给 AI；普通讲解、文章分析和学习更新均不发送。AI 的新建议不会自动写进密码本。</p><p class="field-help" id="codebook-count">'+(state.settings.codebook||'').length+' / 24,000 字符</p></div><div class="settings-save"><button class="button ghost small" type="button" data-action="codebook-template">填入空白格式</button><button class="button secondary" type="submit">'+icon('check')+'保存密码本</button></div></form></section>';}
function encodingDialog(entry=ui.entry){
  if(entry){ui.encoding={raw:{...entry.raw},id:entry.id||null,pid:entry.pid||null,sid:entry.sid||''};}
  const target=ui.encoding;if(!target)return;
  const item=(target.id?findLearning(state,target.id):findLearning(state,target.raw))||target.raw;
  const history=arr(item.encodings).slice().reverse();
  const content='<div class="encoding-target"><div class="word-display" lang="ja">'+esc(displayForm(item.lemma))+'</div><p>'+esc(item.reading||'读音由 AI 核对')+'</p><p>'+esc(item.sense||item.meaning||'请先补充当前义项')+'</p></div><div class="notice">'+icon('shield')+'<p>'+(state.settings.codebook?.trim()?'本次生成会使用 AI 工作台里保存的密码本。缺失映射会标注为建议，不会自动改写你的规则。':'你尚未填写密码本。可以先去 AI 工作台粘贴；直接生成时，所有新映射都会明确标注为建议。')+'</p></div>'+(!state.settings.codebook?.trim()?'<button class="button secondary small" data-action="open-codebook">先填写密码本</button>':'')+'<div class="encoding-history">'+(history.length?history.map((e,i)=>'<details class="encoding-snapshot"'+(!i?' open':'')+'><summary>'+fmtDate(e.at)+' · '+(e.codebookUsed?'使用了密码本':'建议编码')+'</summary><div class="structured-answer">'+renderAnswerBlocks(e.blocks)+'</div></details>').join(''):'<p class="field-help">示例将依次说明假名拆分、画面顺序、词义线索和回忆检查。结果保存在该义项中，删除文章后仍可查看。</p>')+'</div>';
  showModal('为这个义项生成记忆编码',content,modalFooter('<button class="button secondary" data-action="close-modal">完成</button><button class="button" data-action="generate-encoding"'+(job?' disabled':'')+'>'+icon('spark')+(history.length?'生成新的编码示例':'生成编码示例')+'</button>'),{type:'encoding',large:true});
}
async function generateEncoding(){
  if(!ui.encoding||isWorking())return;
  if(!sessionKey){toast('请先在 AI 工作台填写并保存 API Key。',true);return;}
  const target=ui.encoding,p=getMaterial(target.pid),existing=target.id?findLearning(state,target.id):findLearning(state,target.raw);
  const item=existing||upsertLearning(state,target.raw,{material:p});if(!item){toast('请先保存这个学习条目。',true);return;}target.id=item.id;
  const requestId=uid(),eventId='encoding|'+requestId;
  if(state.settings.autoLearn)recordQuestionItem(state,p,item,eventId,'主动请求此义项的假名顺序、场景和词义记忆编码。');
  await persist();
  await runTask('正在构造记忆编码',async signal=>{
    encodingDialog(null);updateJob('核对假名顺序、当前义项及密码本映射');
    const context=buildLearningContext(state,item.lemma,{config:job.config.context,targetIds:[item.id],reservePlanChars:0});
    const payload={reading_profile:state.profile,target:aiTarget(state,item),example:p?.sentences.find(x=>x.id===target.sid)?.text||(item.contextEnabled===false?'':item.examples?.[0]?.ja)||'',codebook:job.config.codebook||'',codebook_missing:!job.config.codebook?.trim(),learning_context:context.data};
    const data=await callAI([{role:'system',content:job.config.prompts.encoding+'\n'+ANSWER_SCHEMA+'\n本请求的学习目标已由应用记录，learning_updates 返回空数组。以假名拆分、场景顺序、词义和自测为主要内容；不确定读音时先说明。'},{role:'user',content:JSON.stringify(payload)}],{json:true,maxTokens:4000,signal});
    const answer=parseChatResponse(data),at=now(),snapshot={id:requestId,at,blocks:answer.blocks,codebookUsed:!!job.config.codebook?.trim()};
    item.encodings=[...arr(item.encodings),snapshot];item.updatedAt=at;
    if(p){
      const c={id:uid(),title:'记忆编码 · '+item.lemma,selection:item.surface||item.lemma,sentenceId:target.sid,target:normalizeChatTarget(item),createdAt:at,updatedAt:at,messages:[{id:uid(),role:'user',content:'请为「'+item.lemma+'」的“'+(item.sense||item.meaning)+'”这个义项生成记忆编码。',at,learningDone:true},{id:uid(),role:'assistant',content:answerPlainText(answer.blocks),blocks:answer.blocks,at}]};
      p.chats.push(c);p.updatedAt=at;state.history.chats.push({id:c.id+'|'+c.messages[0].id,pid:p.id,at});
    }
    await persist();toast('编码示例已保存到这个义项'+(p?'，也收录在文章对话中':'')+'。');
  });
}
