// Run with Playwright and an installed Chromium: node tests/mobile.cjs
const {chromium}=require('playwright'),path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os'),http=require('node:http');
const assert=require('node:assert/strict');
(async()=>{
 const html=path.resolve(__dirname,'../docs/index.html'),tmp=await fs.mkdtemp(path.join(os.tmpdir(),'yomu-mobile-')),errors=[],remote=[];
 const server=http.createServer(async(req,res)=>{res.setHeader('content-type','text/html');res.end(await fs.readFile(html));});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 async function page(url){const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/^https/.test(r.url()))remote.push(r.url());});await p.goto(url);await p.locator('#main h1').first().waitFor();return p;}
 async function click(p,action){await p.locator('[data-action="'+action+'"]:visible').first().click({timeout:5000});}
 async function download(p,action,name){const wait=p.waitForEvent('download');await click(p,action);const d=await wait;assert.equal(d.suggestedFilename(),name);const f=path.join(tmp,name);await d.saveAs(f);return JSON.parse(await fs.readFile(f,'utf8'));}
 async function importFile(p,name,data){const f=path.join(tmp,name);await fs.writeFile(f,JSON.stringify(data));await p.locator('#backup-file').setInputFiles(f);await click(p,'exchange-apply');await p.locator('[data-action=exchange-apply]').waitFor({state:'hidden'});}
 try{
  const p=await page('file://'+html);
  await p.goto('file://'+html+'#settings');await p.locator('#agent-study-form').waitFor();
  await p.locator('[name=finished]').fill('我已经坚持 {streak} 天，读过 {words} 词次。');await p.locator('#agent-study-form button[type=submit]').click();
  await p.goto('file://'+html+'#library');await click(p,'new-material');await p.locator('[name=text]').fill('ねこです。\nいいです。');await p.locator('[name=title]').fill('自选短文');await p.locator('[name=analyze]').check();await p.locator('button[form=new-material-form]').click();
  await p.locator('[name=agent-selected]').first().waitFor();const msg=await download(p,'exchange-send','yomu-requests.json');
  assert.equal(msg.requests.filter(x=>x.type==='analysis').length,2);
  const res=msg.requests.map(({id,input})=>{const x=input.sentences[0],word=x.text.includes('ねこ')?'ねこ':'いい';return {id,data:{sentences:[{id:x.id,translation:word==='ねこ'?'是猫。':'很好。',tokens:[{surface:word,lemma:word,reading:word,pos:word==='ねこ'?'名词':'形容词',sense:word==='ねこ'?'猫':'好',meaning:word==='ねこ'?'猫':'好'},{surface:'です',lemma:'です',reading:'です',pos:'助动词',sense:'礼貌',meaning:'表示礼貌'}],grammar:[{surface:'です',form:'〜です',meaning:'以礼貌体表达判断',explanation:'本句结尾使用です，向听者表示礼貌。'}]}]}};});
  await importFile(p,'yomu-replies.json',{format:'yomu-replies',version:1,account:'',replies:res});
  await p.locator('.token').first().waitFor();await click(p,'complete');await p.locator('.queue-panel').waitFor();
  assert.equal(await p.locator('.queue-panel [data-action=open-output]').count(),3);
  await click(p,'open-output');await p.locator('#output-answer').fill('ねこです。');await p.locator('#output-answer-form button[type=submit],button[form=output-answer-form]').first().click();await p.locator('input[name=agent-selected]').first().waitFor();
  const requests=await download(p,'exchange-send','yomu-requests.json');assert.ok(requests.requests.some(x=>x.type==='finish'&&x.input.instruction.includes('1 天')));
  const req=requests.requests.find(x=>x.type==='review');assert.ok(req);
  await importFile(p,'grade.json',{format:'yomu-replies',version:1,replies:[{id:req.id,data:{verdict:'correct',confidence:.98,feedback:'表达清楚。',revised_answer:'ねこです。',targets:req.input.targets.map(t=>({ref:t.ref,verdict:'not_used',reason:'使用了其他表达',confidence:.95,evidence:''}))}}]});
  assert.ok(await p.locator('.output-feedback').innerText().then(t=>t.includes('表达清楚')));
  const update=await download(p,'exchange-export','yomu-update.json');
  const hosted=await page('http://127.0.0.1:'+server.address().port+'/');await importFile(hosted,'update-from-file.json',update);
  assert.ok(await hosted.locator('#main').innerText().then(t=>t.includes('自选短文')));
  await importFile(hosted,'again.json',update);const titles=await hosted.locator('#main h3').allTextContents();assert.ok(titles.filter(x=>x==='自选短文').length<=1);
  assert.ok(!Object.keys(update).includes('token'));assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
  console.log('PASS · standalone mobile file and hosted page, annotation exchange, reading, three tasks, grading, export, repeat import, zero remote requests.');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
