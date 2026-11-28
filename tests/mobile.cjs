// Mobile viewport, isolated browser profiles, synthetic model responses.
const {chromium}=require('playwright');
const path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os'),http=require('node:http');
const assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
(async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'yomu-mobile-'));
 const hosted=await fs.readFile(path.resolve(__dirname,'../docs/index.html'),'utf8');
 const local=await fs.readFile(path.resolve(__dirname,'../skills/study-with-yomu/assets/yomu.html'),'utf8');
 const keys={deepseek:'browser-test-deepseek',gemini:'browser-test-gemini'};
 const personal=path.join(tmp,'reader.html');
 await fs.writeFile(personal,local.replace('</head>','<script type="application/json" id="yomu-private-keys">'+JSON.stringify(keys)+'</script></head>'));
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(hosted);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 const errors=[],batches=[],depth=[],answers=[];let round=0;
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Content-Type':'application/json'};
 const click=(p,action)=>p.locator('[data-action="'+action+'"]:visible').first().click({timeout:6500});
 async function createPage(url){
   const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});
   p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message));
   await p.route('https://api.deepseek.com/**',async route=>{
     const req=route.request();if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
     try{
       assert.equal(req.headers().authorization,'Bearer '+keys.deepseek);
       const data=req.postDataJSON(),content=data.messages.at(-1).content,input=JSON.parse(content.slice(content.indexOf('{')));let out;
       if(input.slots){batches.push(input.slots);out={tasks:input.slots.map((slot,i)=>({slot,type:'reply',title:['买苹果','问时间','约见面'][slot]+batches.length,instruction:['向店员说想买苹果。','询问朋友现在几点。','跟同学约明天见。'][slot]+(batches.length>1?'换个地点。':''),target_refs:(input.candidates||[]).slice(0,1).map(x=>x.ref),hints:['一个关键词','礼貌句式','____ です。']}))};}
       else if(input.sentences){out={sentences:input.sentences.map(x=>({id:x.id,translation:'是猫。',tokens:[{surface:'ねこ',lemma:'ねこ',reading:'ねこ',pos:'名词',sense:'猫',meaning:'猫'},{surface:'です',lemma:'です',reading:'です',pos:'助动词',sense:'礼貌',meaning:'表示礼貌'}],grammar:[{surface:'です',form:'〜です',meaning:'以礼貌体表达判断',explanation:'句末使用です，向听者表示礼貌。'}]}))};}
       else if(input.answer){const ok=input.answer.includes('ねこ');answers.push(ok);out={verdict:ok?'correct':'needs_work',confidence:.98,feedback:ok?'表达清楚。':'再试一次。',revised_answer:'ねこです。',targets:input.targets.map(t=>({ref:t.ref,verdict:ok?'correct':'not_used',evidence:ok?'ねこ':'',reason:'检查用法',confidence:.98}))};}
       else if(input.question){round++;if(round===2)assert.ok(input.history?.length);out={answer:[{type:'paragraph',text:'对话回复'+round}],learning_updates:[]};}
       else if(input.facts)out={reply:'今天读完了一篇。'};
       else throw Error('Unexpected request fields '+Object.keys(input));
       await route.fulfill({headers,body:JSON.stringify({choices:[{message:{content:JSON.stringify(out)},finish_reason:'stop'}]})});
     }catch(e){errors.push(e.message);await route.fulfill({status:400,headers,body:'{}'});}
   });
   await p.route('https://generativelanguage.googleapis.com/**',async r=>{if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});depth.push(r.request().postDataJSON().model);await r.fulfill({status:429,headers,body:'{}'});});
   await p.goto(url);await p.locator('#main h1').first().waitFor();return p;
 }
 async function download(p,action){const wait=p.waitForEvent('download');await click(p,action);const d=await wait;const dest=path.join(tmp,d.suggestedFilename());await d.saveAs(dest);const str=await fs.readFile(dest,'utf8');for(const key of Object.values(keys))assert.ok(!str.includes(key));return str;}
 try{
   const url=pathToFileURL(personal).href,p=await createPage(url+'#settings');
   assert.equal(await p.locator('#api-key').inputValue(),keys.deepseek);assert.equal(await p.locator('#decision-api-key').inputValue(),keys.gemini);
   await click(p,'exchange-open');assert.equal(await p.locator('[data-sync-status]:visible').count(),0);await click(p,'close-modal');
   await p.goto(url+'#library');assert.equal(await p.locator('#topbar [data-action=exchange-requests]').count(),0);
   await click(p,'new-material');await p.locator('[name=text]').fill('ねこです。');await p.locator('[name=title]').fill('猫の話');await p.locator('[name=analyze]').check();await p.locator('button[form=new-material-form]').click();
   await p.locator('.token').first().waitFor();await click(p,'sentence-chat');
   const q=p.locator('#chat-input');for(const [index,question]of ['这句是什么？','为什么这样说？'].entries()){await q.fill(question);await p.locator('#chat-form button[type=submit]').click();await p.locator('#chat-transcript').getByText('对话回复'+(index+1),{exact:true}).first().waitFor();}
   await click(p,'close-modal');await p.goto(url+'#library');await click(p,'history');await p.locator('#chat-input').waitFor();await p.locator('#chat-transcript').getByText('对话回复2',{exact:true}).first().waitFor();await click(p,'close-modal');
   await p.goto(url+'#output');const rows=p.locator('.queue-panel [data-action=open-output]');await rows.nth(2).waitFor();assert.equal(batches.length,1);
   await rows.first().click();const answer=p.locator('#output-answer');for(const [value,feedback]of [['はい。','再试一次。'],['ねこです。','表达清楚。']]){await answer.fill(value);await p.locator('#output-answer-form button[type=submit],button[form=output-answer-form]').first().click();await p.getByText(feedback,{exact:true}).first().waitFor();}
   await p.goto(url+'#output');await rows.nth(2).waitFor();assert.deepEqual(batches.map(x=>x.length),[3,1]);assert.deepEqual(answers,[false,true]);assert.ok(depth.length>=1);
   const packet=JSON.parse(await download(p,'exchange-export'));assert.equal(packet.lastUpdate.source,'local-web');
   await p.goto(url+'#settings');await download(p,'backup');await download(p,'export-app');
   const online='http://127.0.0.1:'+server.address().port+'/',web=await createPage(online+'#settings');
   assert.equal(await web.locator('#api-key').inputValue(),'');await web.locator('#provider-import-file').setInputFiles(personal);
   await web.waitForFunction(()=>document.querySelector('#api-key')?.value==='browser-test-deepseek');await web.reload();assert.equal(await web.locator('#decision-api-key').inputValue(),keys.gemini);
   const dataPath=path.join(tmp,'transfer.json');await fs.writeFile(dataPath,JSON.stringify(packet));await web.locator('#backup-file').setInputFiles(dataPath);await click(web,'exchange-apply');
   await web.goto(online+'#data');await web.locator('.recent-update').waitFor();
   assert.match(await web.locator('.recent-update').innerText(),/本地网页版/);
   await web.goto(online+'#settings');await web.locator('[name=finished]').fill('已读 {words} 词。');await web.locator('#agent-study-form button[type=submit]').click();
   const webPacket=JSON.parse(await download(web,'exchange-export'));assert.equal(webPacket.lastUpdate.source,'github-pages');
   assert.deepEqual(errors,[]);console.log('PASS mobile device & Pages · direct annotation, second-turn chat, queue 3→2→3, grade, Gemini fallback, keys, exports, provenance');
 }finally{await browser.close();server.close();await fs.rm(tmp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
