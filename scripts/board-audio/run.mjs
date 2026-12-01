import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setTimeout as pauseFor } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import boardTools from '../../src/board.js';
import { audioQuery, engineUp, moraWordTimings, synthesizeWav } from '../../skills/yomu-audio/tool/lib/voicevox.mjs';
import { preprocess } from '../../skills/yomu-audio/tool/lib/kokoro.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] || '.');
const queue = path.join(root,'board-audio/requests');
const results = path.join(root,'board-audio/results');
const mode = process.argv[3];
const rate = 48000;
const pause = Buffer.alloc(rate * 2 / 4);
const speaker = 2;
const jaSpeed = 0.9;
const enSpeed = 0.95;

function pending() {
  if(!existsSync(queue))return [];
  return readdirSync(queue).filter(name=>/^[a-f0-9]{64}\.json$/.test(name)&&!existsSync(path.join(results,name)));
}

function run(program,args,options={}) {
  const result = spawnSync(program,args,{timeout:120000,maxBuffer:24*1024*1024,...options});
  if(result.status!==0)throw Error(program+' failed: '+(result.error?.message||result.stderr?.toString().trim()||result.status));
  return result.stdout;
}

async function withVoicevoxRetry(operation) {
  for(let attempt=1;attempt<=3;attempt++){
    try{return await operation();}
    catch(error){
      const transient=error instanceof TypeError||['TimeoutError','AbortError'].includes(error.name)||/failed \(5\d\d\)/.test(error.message);
      if(!transient||attempt===3)throw error;
      console.warn('VOICEVOX connection interrupted. Retrying ('+(attempt+1)+'/3).');
      await pauseFor(750*attempt);
    }
  }
}

function loadEnglish() {
  const models=process.env.YOMU_KOKORO_DIR;
  if(!models)throw Error('YOMU_KOKORO_DIR is missing');
  const sherpa=createRequire(import.meta.url)('sherpa-onnx-node');
  return new sherpa.OfflineTts({model:{
    kokoro:{model:path.join(models,'model.onnx'),voices:path.join(models,'voices.bin'),tokens:path.join(models,'tokens.txt'),lexicon:path.join(models,'lexicon-en-us.txt'),lang:'en-us'},
    provider:'cpu',numThreads:2
  }});
}

function englishPcm(english,text) {
  const audio=english.generate({text:preprocess(text),sid:0,speed:enSpeed});
  if(!audio.samples?.length)throw Error('Kokoro returned no audio');
  return run('ffmpeg',['-v','error','-f','f32le','-ar',String(audio.sampleRate),'-ac','1','-i','pipe:0','-f','s16le','-ac','1','-ar',String(rate),'pipe:1'],{input:Buffer.from(audio.samples.buffer,audio.samples.byteOffset,audio.samples.byteLength)});
}
function writeResult(key,result) {
  const filename=path.join(results,key+'.json');
  writeFileSync(filename+'.tmp',JSON.stringify(result)+'\n');
  renameSync(filename+'.tmp',filename);
}
async function build(key,board,english,work) {
  const script=path.join(work,'board.drawcast.json'), request=path.join(work,'request.json');
  const cli=path.join(dir,'node_modules','drawcast','dist','cli.js');
  writeFileSync(script,JSON.stringify(boardTools.drawcastBoard(board)));
  run(process.execPath,[cli,'check',script]);
  run(process.execPath,[cli,'narration','export',script,'-o',request]);
  const narration=JSON.parse(readFileSync(request,'utf8'));
  if(narration.steps.length!==board.steps.length||narration.steps.some(step=>!step.sentences.length))throw Error('Drawcast narration does not match the board');

  const pieces=[], steps=[];
  let frames=0;
  function append(pcm){pieces.push(pcm);frames+=pcm.length/2;}
  for(const [index,step] of narration.steps.entries()){
    const entry={start:frames/rate,words:[]};
    steps.push(entry);
    for(const sentence of step.sentences){
      append(englishPcm(english,sentence.text));append(pause);
    }
    if(index===0){
      const ja=await withVoicevoxRetry(()=>synthesizeWav(board.ja,speaker,jaSpeed));
      const pcm=run('ffmpeg',['-v','error','-i','pipe:0','-f','s16le','-ac','1','-ar',String(rate),'pipe:1'],{input:ja.wav});
      const jaStart=frames/rate;
      if(board.words.length){
        const timing=moraWordTimings(ja.query,board.words,jaSpeed);
        const drift=Math.abs(timing.duration-pcm.length/2/rate);
        if(timing.ok && drift<0.18){
          entry.words=timing.words.map((w,i)=>({offset:board.words[i].start,start:jaStart+w.start,end:jaStart+w.end}));
        }else{
          console.warn('Japanese word timing unavailable for '+key.slice(0,12)+': '+(timing.ok?'audio differs by '+drift.toFixed(3)+' s':'the supplied readings differ from VOICEVOX moras')+'.');
        }
      }
      append(pcm);append(pause);
    }
  }
  const mp3=path.join(results,key+'.mp3'), temp=path.join(work,'audio.mp3');
  run('ffmpeg',['-y','-v','error','-f','s16le','-ac','1','-ar',String(rate),'-i','pipe:0','-codec:a','libmp3lame','-b:a','40k',temp],{input:Buffer.concat(pieces)});
  if(readFileSync(temp).length>950000)throw Error('Board audio exceeds the download limit');
  writeFileSync(mp3,readFileSync(temp));
  writeResult(key,{version:1,key,status:'ready',duration:frames/rate,steps});
}

const requests=pending();
if(mode==='pending'){console.log(requests.length);process.exit(0);}
if(!requests.length)process.exit(0);
mkdirSync(results,{recursive:true});
if(!await engineUp())throw Error('VOICEVOX is unavailable');
await withVoicevoxRetry(()=>audioQuery('日本語',speaker));
const english=loadEnglish();
let failures=0;
for(const name of requests){
  const key=name.slice(0,-5), work=mkdtempSync(path.join(tmpdir(),'yomu-board-'));
  try{
    const raw=readFileSync(path.join(queue,name),'utf8');
    if(raw.length>32000)throw Error('Board request too large');
    const board=boardTools.normalizeBoard(JSON.parse(raw));
    if(!board||await boardTools.boardAudioKey(board)!==key)throw Error('Invalid board request');
    await build(key,board,english,work);
    console.log('Completed '+key.slice(0,12));
  }catch(error){
    failures++;
    console.error('Board '+key.slice(0,12)+': '+error.message);
    writeResult(key,{version:1,key,status:'failed'});
  }finally{rmSync(work,{force:true,recursive:true});}
}
if(failures)process.exitCode=1;
