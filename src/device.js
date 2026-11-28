// Device credentials live outside the learning archive and all exports.
const providerStorage='yomu-device-providers-v1';
const githubStorage='yomu-device-github-v1';
const personalKeysId='yomu-private-keys';
let packagedDeepSeek='';
function readerSource(){
  if(['file:','content:','blob:'].includes(location.protocol))return 'local-web';
  return document.querySelector('meta[name="yomu-edition"]')?.content==='pages'?'github-pages':'local-web';
}
function providerOptions(){
  try{return JSON.parse(localStorage.getItem(providerStorage)||'{}')||{};}catch{return {};}
}
function readPrivateKeys(){
  const node=document.getElementById(personalKeysId);
  if(!node)return {};
  node.remove();
  if(readerSource()!=='local-web')return {};
  try{return JSON.parse(node.textContent)||{};}catch{return {};}
}
function rememberProvider(name,key,remember){
  const options=providerOptions();
  if(remember&&key)options[name]=key;else delete options[name];
  if(name==='deepseek')options.officialDeepSeek=!!(remember&&packagedDeepSeek&&key===packagedDeepSeek);
  if(name==='gemini')options.geminiEnabled=state.settings.decision.enabled;
  try{localStorage.setItem(providerStorage,JSON.stringify(options));}
  catch{if(remember)toast('本机存储不可用，密钥仅在本页使用。',true);}
}
function restoreProviders(seed){
  const options=providerOptions(),cfg=state.settings,decision=cfg.decision;
  packagedDeepSeek=options.officialDeepSeek&&options.deepseek?options.deepseek:typeof seed.deepseek==='string'?seed.deepseek:'';
  sessionKey=options.deepseek||cfg.apiKey||packagedDeepSeek;
  decisionSessionKey=options.gemini||decision.apiKey||(typeof seed.gemini==='string'?seed.gemini:'');
  if(sessionKey&&sessionKey===packagedDeepSeek)cfg.apiBase='https://api.deepseek.com';
  if(cfg.rememberKey&&cfg.apiKey&&!options.deepseek)rememberProvider('deepseek',cfg.apiKey,true);
  if(decision.rememberKey&&decision.apiKey&&!options.gemini)rememberProvider('gemini',decision.apiKey,true);
  cfg.apiKey='';decision.apiKey='';
  cfg.rememberKey=!!options.deepseek||cfg.rememberKey;decision.rememberKey=!!options.gemini||decision.rememberKey;
  decision.enabled=options.geminiEnabled??(decision.enabled||!!seed.gemini);
}
async function importPersonalProviders(file){
  if(!file||file.size>12000000)throw Error('请选择个人版 Yomu HTML 文件。');
  const html=await file.text();
  const match=/<script\b[^>]*\bid=["']yomu-private-keys["'][^>]*>([\s\S]*?)<\/script\s*>/i.exec(html);
  if(!match)throw Error('这份 HTML 没有预填的个人密钥。');
  const keys=JSON.parse(match[1]);
  if(typeof keys.deepseek!=='string'||!keys.deepseek.trim()||typeof keys.gemini!=='string'||!keys.gemini.trim())throw Error('个人版密钥不完整。');
  state.settings.apiBase='https://api.deepseek.com';
  packagedDeepSeek=keys.deepseek;sessionKey=keys.deepseek;decisionSessionKey=keys.gemini;
  state.settings.rememberKey=true;state.settings.decision.rememberKey=true;state.settings.decision.enabled=true;
  rememberProvider('deepseek',sessionKey,true);rememberProvider('gemini',decisionSessionKey,true);
  await persist();render(true);toast('已在此浏览器保存两项密钥。');
}
function vaultAvailable(){return !!(db.handle&&globalThis.crypto?.subtle);}
function githubVault(action,value){
  if(!vaultAvailable())return Promise.resolve(null);
  return new Promise((resolve,reject)=>{
    const tx=db.handle.transaction('data',action==='get'?'readonly':'readwrite');
    const store=tx.objectStore('data');
    const req=action==='get'?store.get(githubStorage):action==='put'?store.put(value,githubStorage):store.delete(githubStorage);
    tx.oncomplete=()=>resolve(req.result||null);
    tx.onabort=tx.onerror=()=>reject(tx.error||Error('浏览器无法保存连接。'));
  });
}
async function rememberGithub(token,client){
  if(!vaultAvailable())throw Error('当前浏览器无法记住令牌，本次连接仍然可用。');
  const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(token));
  await githubVault('put',{account:client.account,repo:client.name,key,iv,cipher});
}
async function restoreGithubConnection(){
  if(exchange.client||exchange.busy||!exchange.owner||!vaultAvailable())return;
  const scope=db.scope;
  exchange.busy=true;
  try{
    const stored=await githubVault('get');
    if(!stored||stored.account!==scope||stored.repo!==exchange.name)return;
    const key=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:stored.iv},stored.key,stored.cipher));
    const client=await github.connect(key,stored.repo);
    if(db.scope!==scope||client.account!==scope)return;
    exchange.client=client;exchange.note='已连接 @'+client.login+' / '+client.name;
  }catch(err){
    if(err.status===401){await githubVault('delete');exchange.note='令牌已失效，请重新连接。';}
    else exchange.note='暂时无法自动连接，学习进度已保存在本机。';
  }finally{exchange.busy=false;syncIndicator();}
  if(exchange.client){await syncNow(false);if(ui.page==='settings'&&!ui.modal)render(true);}
}
