/* Shared by the reader, the agent CLI, and the audio worker. */
const BOARD_RULES = `同时生成可播放板书，字段 "board":{"steps":[{"focus":"原句中的连续片段","note":"简短的中文板书文字","en":"One short spoken explanation in simple English."}]}。
每句或回答给 1 到 4 步。每步聚焦一个语法或词义，用不同的步骤讲清关系。focus 必须原样取自原句，找不到合适片段则用空字符串。note 用中文，可保留日语原文。en 只写简单英文旁白，不含日文、罗马音或标记；需要指向日语时说 the highlighted word 等。原句由另一条音轨朗读。`;

function normalizeBoard(raw, sentence = raw?.ja, tokens) {
  if (typeof sentence !== 'string' || !sentence.trim() || sentence.length > 1000 ||
      !Array.isArray(raw?.steps) || raw.steps.length < 1 || raw.steps.length > 4) return null;
  const steps = [];
  for (const step of raw.steps) {
    const note = typeof step?.note === 'string' ? step.note.trim() : '';
    const en = typeof step?.en === 'string' ? step.en.trim() : '';
    const focus = typeof step?.focus === 'string' ? step.focus : '';
    if (!note || note.length > 180 || !/^[\x20-\x7E\u2018-\u201D\u2013\u2014\n]+$/.test(en) ||
        !/[a-z]/i.test(en) || en.length > 320 || (focus && !sentence.includes(focus))) return null;
    steps.push({focus,note,en});
  }
  let cursor = 0;
  const readingWords = [];
  let validWords = true;
  for (const token of tokens ?? (Array.isArray(raw.words) ? raw.words : [])) {
    if (!tokens && Number.isInteger(token?.start) && token.start >= cursor && !/[\p{L}\p{N}]/u.test(sentence.slice(cursor,token.start))) cursor=token.start;
    const surface = token?.surface ?? token?.text;
    if (typeof surface !== 'string' || !surface || !sentence.startsWith(surface,cursor)) { validWords = false; break; }
    const start = cursor;
    cursor += surface.length;
    if (!/[\p{L}\p{N}]/u.test(surface)) continue;
    let reading = token?.furigana;
    if (tokens && token?.rubyParts?.length) {
      let end=0, converted='';
      for (const part of token.rubyParts) {converted+=surface.slice(end,part.start)+part.reading;end=part.end;}
      reading=converted+surface.slice(end);
    }
    reading ||= (/^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(surface) ? surface : token?.reading);
    if (typeof reading !== 'string' || !/^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(reading)) { validWords = false; break; }
    readingWords.push({text:surface,reading:reading.replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96)),start,end:cursor});
  }
  if (!tokens && !/[\p{L}\p{N}]/u.test(sentence.slice(cursor))) cursor=sentence.length;
  return {
    version: 1,
    revision: /^[a-z0-9-]{8,64}$/.test(raw.revision || '') ? raw.revision : '',
    ja: sentence,
    steps,
    words: validWords && cursor === sentence.length ? readingWords : []
  };
}

function saveBoard(raw, sentence, tokens) {
  const board = normalizeBoard(raw,sentence ?? "",tokens);
  if (board) board.revision = globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  return board;
}

async function boardAudioKey(board) {
  const bytes = new TextEncoder().encode(JSON.stringify(normalizeBoard(board)));
  const digest = await globalThis.crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

function boardRequestFiles(rows) {
  const live = row => row && Object.values(row.clock).some(v=>v>(row.deleted||''));
  const materials = new Set([...rows.values()].filter(r=>r.kind==='material'&&live(r)).map(r=>r.id));
  const threads = new Set([...rows.values()].filter(r=>r.kind==='thread'&&live(r)).map(r=>r.id));
  return [...rows.values()].flatMap(row=>{
    if (!live(row) || !['support','message'].includes(row.kind) || !materials.has(row.data.pid)) return [];
    if (row.kind==='message' && (!threads.has(row.data.tid)||row.data.role!=='assistant')) return [];
    const board = normalizeBoard(row.kind==='support' ? row.data.support?.board : row.data.board);
    return board ? [board] : [];
  });
}

function drawcastBoard(board) {
  return {
    drawcast: 1,
    steps: board.steps.map(({focus,note,en},i)=>({
      say: en,
      do: [
        ...(i ? [{at:0,remove:['source-'+(i-1),'note-'+(i-1),'link-'+(i-1)]}] : []),
        {at:0,add:{id:'source-'+i,type:'rectangle',x:100,y:70,width:1080,height:210,label:focus||board.ja,color:'teal'}},
        {at:0,add:{id:'note-'+i,type:'rectangle',x:100,y:380,width:1080,height:220,label:note,color:'blue'}},
        {at:0,add:{id:'link-'+i,type:'arrow',from:'source-'+i,to:'note-'+i}}
      ]
    }))
  };
}
if(typeof module!=='undefined'&&module.exports)module.exports={BOARD_RULES,normalizeBoard,saveBoard,boardAudioKey,boardRequestFiles,drawcastBoard};
