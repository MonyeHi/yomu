const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const L=require('../skills/study-with-yomu/scripts/lichtung.js');
const item=(id,lemma,extra={})=>({id,lemma,kind:'vocabulary',status:'learning',seenCount:1,...extra});
const learning=[
 item('1','食事',{reading:'しょくじ',sense:'吃饭',graphMapping:{uid:'w1:sense:1',wordUid:'w1'}}),
 item('2','食事',{reading:'しょくじ',sense:'餐食',status:'known',graphMapping:{uid:'w1:sense:2',wordUid:'w1'}}),
 item('3','食',{reading:'しょく',sense:'食物',status:'known'}),
 item('4','食べる',{reading:'たべる',sense:'吃'}),
 item('5','食べ物',{reading:'たべもの',sense:'食物'}),
 item('6','写真を撮る',{kind:'collocation',meaning:'拍照'}),
 item('7','写真',{reading:'しゃしん',sense:'照片',status:'encountered'}),
 item('8','秘密',{reading:'ひみつ',sense:'秘密',contextEnabled:false}),
];
test('board nodes carry UID, disabled records stay out, edges are labelled with evidence',()=>{
 const board=L.buildBoard({name:'yomu',learning,
  connections:{links:[['1','7','linked',1],['4','7','suggested',.9]]},
  frequencyRows:[{word_uid:'w1',kind:'frequency-newspaper',rank:100}]});
 assert.equal(board.format,'yomu-lichtung-board');
 assert.equal(board.stats.nodes,7);
 assert.equal(board.stats.uidNodes,2);
 assert(!board.nodes.some(n=>n.id==='8'));
 const kinds=Object.fromEntries(board.edges.map(e=>[e.kind,e]));
 assert.equal(kinds.sense.status,'verified'); // same word UID
 assert.equal(kinds.component.status,'verified'); // 食事 contains 食
 assert.equal(kinds.collocation.status,'verified'); // 写真を撮る contains 写真
 assert.equal(kinds.synonym.status,'candidate'); // 食 / 食べ物 both 食物
 assert.equal(kinds.derivation.status,'candidate'); // 食べる / 食べ物 share 食 stem... via 食べ? stem is 食
 assert.equal(kinds.linked.status,'verified');
 assert.equal(kinds.suggested.status,'candidate');
 for(const e of board.edges)assert(e.evidence.length>0);
 assert.equal(board.nodes.find(n=>n.id==='1').frequency.rank,100);
 const positions=new Set(board.nodes.map(n=>n.x+':'+n.y));
 assert.equal(positions.size,board.nodes.length);
});
test('external connections resolve by UID and default to candidate',()=>{
 const board=L.buildBoard({learning,external:{edges:[{a:'w1:sense:1',b:'7',kind:'synonym',evidence:'图谱近义'}]}});
 const edge=board.edges.find(e=>e.evidence==='图谱近义');
 assert.deepEqual([edge.a,edge.b,edge.status].sort(),['1','7','candidate'].sort());
});
test('re-running preserves layout and createdAt, new nodes get fresh slots',()=>{
 const first=L.buildBoard({learning,now:'2026-01-01T00:00:00.000Z'});
 first.nodes[0].x=4242;first.nodes[0].y=-777;
 const second=L.buildBoard({learning:[...learning,item('9','飲む',{reading:'のむ',sense:'喝'})],
  prior:first,now:'2026-01-02T00:00:00.000Z'});
 assert.equal(second.createdAt,first.createdAt);
 const kept=second.nodes.find(n=>n.id===first.nodes[0].id);
 assert.deepEqual([kept.x,kept.y],[4242,-777]);
 const added=second.nodes.find(n=>n.id==='9');
 assert(Number.isFinite(added.x)&&Number.isFinite(added.y));
 const positions=new Set(second.nodes.map(n=>n.x+':'+n.y));
 assert.equal(positions.size,second.nodes.length);
});
test('board name sanitizes to a safe file stem',()=>{
 assert.equal(L.boardFileStem('yomu'),'yomu');
 assert.equal(L.boardFileStem('我的 白板'),'我的-白板');
 assert.throws(()=>L.boardFileStem('///'));
});
test('rendered page is a single file with filters, zoom and embedded data',()=>{
 const html=L.renderBoardHtml(L.buildBoard({name:'yomu',learning}));
 assert.match(html,/Lichtung 白板 · yomu/);
 assert.match(html,/f-status/);assert.match(html,/f-kind/);assert.match(html,/wheel/);
 assert(html.includes('食事')&&html.includes('w1:sense:1'));
 assert(!/<script[^>]+src=|<link[^>]+href=http/.test(html));
});
test('CLI creates the default board, updates it in place and honours --board/--out',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yomu-lichtung-'));
 const cli=path.join(__dirname,'../skills/study-with-yomu/scripts/yomu.cjs');
 const run=(...args)=>JSON.parse(execFileSync(process.execPath,[cli,'--dir',dir,...args],{encoding:'utf8'}));
 run('init');
 const rec=path.join(dir,'rec.json');
 for(const r of [{lemma:'食事',reading:'しょくじ',sense:'吃饭',kind:'vocabulary',status:'learning'},
                 {lemma:'食',reading:'しょく',sense:'食物',kind:'vocabulary',status:'known'}]){
  fs.writeFileSync(rec,JSON.stringify(r));run('save-record',rec);
 }
 const created=run('lichtung');
 assert.equal(created.board,'yomu');assert.equal(created.created,true);
 assert.equal(created.nodes,2);assert(fs.existsSync(created.file));assert(fs.existsSync(created.dataFile));
 const data=JSON.parse(fs.readFileSync(created.dataFile,'utf8'));
 data.nodes[0].x=4242;fs.writeFileSync(created.dataFile,JSON.stringify(data));
 const updated=run('lichtung');
 assert.equal(updated.created,false);assert.equal(updated.file,created.file);
 assert.equal(JSON.parse(fs.readFileSync(created.dataFile,'utf8')).nodes[0].x,4242);
 const named=run('lichtung','--board','我的白板','--out',path.join(dir,'custom.html'));
 assert.equal(named.board,'我的白板');assert.equal(named.file,path.join(dir,'custom.html'));
 assert(fs.existsSync(path.join(dir,'lichtung','我的白板.json')));
 fs.rmSync(dir,{recursive:true,force:true});
});
