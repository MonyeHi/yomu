// Verify a second client can answer while the reader keeps the chat and its draft open.
const {chromium}=require('playwright'),{pathToFileURL}=require('node:url'),path=require('node:path');
const assert=require('node:assert/strict'),C=require('../src/app'),A=require('../src/archive')(C),G=require('../src/github');
const remote=require('./mock-github.cjs')(),delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://api.github.com/**',async route=>{
   const req=route.request(),headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET, POST, PATCH, PUT, OPTIONS','Content-Type':'application/json'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   const r=await remote.fetch(req.url(),{method:req.method(),headers:{Authorization:req.headers().authorization},body:req.postData()});
   return route.fulfill({status:r.status,headers,body:JSON.stringify(await r.json())});
  });
  const url=pathToFileURL(path.resolve(__dirname,'../docs/index.html')).href;
  await page.route('https://api.deepseek.com/**',route=>route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Content-Type':'application/json'},body:JSON.stringify({choices:[{message:{content:JSON.stringify({answer:[{type:'paragraph',text:'词形解释。'}],learning_updates:[]})}}]})}));
  await page.goto(url+'#settings');
  await page.locator('#api-key').fill('browser-only-key');
  await page.locator('#settings-form [name=rememberKey]').check();
  await page.locator('#settings-form button[type=submit]').click();
  await page.locator('[data-action=exchange-open]').first().click();
  await page.locator('[name=token]').fill('test');await page.locator('[name=carry]').check();await page.locator('[name=rememberToken]').check();
  await page.locator('#exchange-connect-form button[type=submit]').click();await page.waitForSelector('[data-action=resume-reading]');
  await page.locator('[data-action=resume-reading]:visible').first().click();await page.locator('[data-action=ask-sentence]:visible,[data-action=sentence-chat]:visible,[data-action=open-chat]:visible').first().click({timeout:6000});
  const thread=page.locator('#chat-input');
  await thread.fill('这句是什么意思？');await page.locator('#chat-form button[type=submit]').click();
  await page.locator('#chat-transcript').getByText('词形解释。',{exact:true}).waitFor();
  await thread.fill('还没发送的追问。');await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  const learner=await G(A,remote.fetch).connect('test'),base=C.freshState();
  const makeIndex=(map,id)=>A.index(A.materialize(map,base),id,map);
  let reply,rows,hashes={};
  for(let i=0;i<28&&!reply;i++){
   await delay(450);
   const result=await learner.sync(rows||new Map(),hashes,makeIndex);rows=result.map;hashes=result.hashes;
   reply=[...rows.values()].find(r=>r.kind==='message'&&r.data.role==='assistant');
  }
  if(!reply)console.error('Missing remote message',remote.count(),[...rows.values()].filter(r=>r.kind==='thread'||r.kind==='message').map(r=>r.kind),await page.locator('[data-sync-status]').allTextContents(),errors);
  assert.ok(reply,'the open chat must upload its answer');const updated=A.materialize(rows,base),before=structuredClone(A.project(updated));
  const material=updated.materials.find(p=>p.id===reply.data.pid),chat=material.chats.find(t=>t.id===reply.data.tid);
  const followup=C.askChat(updated,material,chat,'请再举一个例子。');
  C.acceptReplies(updated,{format:'yomu-replies',version:1,replies:[{id:followup.id,data:{answer:[{type:'paragraph',text:'意思是正在下雨。'}],learning_updates:[]}}]});
  A.capture(rows,before,updated,A.writerId('chatgpt-plugin','other'));await learner.sync(rows,hashes,makeIndex);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.locator('#chat-transcript').getByText('意思是正在下雨。',{exact:true}).waitFor({timeout:10000});
  assert.equal(await thread.inputValue(),'还没发送的追问。');
  await page.goto(url+'#settings');await page.reload();await page.locator('[data-action=exchange-open]').first().click();
  await page.locator('[data-action=exchange-sync]').waitFor({timeout:8000});
  await page.locator('[data-action=exchange-leave]').click();await page.waitForSelector('[data-action=resume-reading]');
  await page.goto(url+'#settings');await page.reload();await page.locator('[data-action=exchange-open]').first().click();
  await page.locator('#exchange-connect-form [name=token]').waitFor();assert.deepEqual(errors,[]);
  console.log('PASS · open mobile chat syncs the question and receives the agent reply without losing its draft.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
