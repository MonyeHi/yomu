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
test('syncGraph updates graph.json nodes in place, keeps layout/ink/manual edges, adds fresh slots',()=>{
 const doc={format:'lichtung',version:1,graph:{nodes:[
  {title:'旧題',reading:'',body:'旧',status:1,id:111,type:'Vocabulary',source:'yomu',x:4242,y:-777,w:244,h:166,color:5,pic:'',children:[222],history:[{a:1}],reviews:[],
   yomu:{id:'1',account:'github:1',data:{id:'1',lemma:'食事'},clock:{id:'c1'}}},
  {title:'Age',reading:'',body:'',status:0,id:222,type:'Group',x:0,y:0,w:260,h:208,color:2,children:[111],history:[],reviews:[]}],
  edges:[[111,222,'い','arrow',{}],[111,222,'manual','plain',{evidence:'手画的'}]],
  ink:[[[1,2]]],bin:[{node:{id:4}}]}};
 const connections={edges:[
  {a:'1',b:'7',kind:'same_word_sense',tier:'verified',source:'graph',score:1,evidence:{method:'shared word_uid',detail:{word_uid:'w1'}}},
  {a:'4',b:'7',kind:'derived_semantic',tier:'candidate',source:'derived',score:.5,evidence:'同词干'},
  {a:'1',b:'222',kind:'manual',tier:'verified',source:'graph'}, // manual edge wins, skipped
  {a:'1',b:'missing',kind:'x',tier:'verified',source:'graph'}]};
 const out=L.syncGraph({doc,learning,connections,account:'github:1'});
 assert.equal(out.updated,1);assert.equal(out.added,6); // 7 enabled records, 1 matched
 assert.equal(out.nodes,8); // 6 new + matched + group
 const kept=doc.graph.nodes.find(n=>n.id===111);
 assert.deepEqual([kept.x,kept.y,kept.color,kept.children],[4242,-777,5,[222]]);
 assert.equal(kept.title,'食事');assert.equal(kept.status,2); // learning
 assert.equal(kept.yomu.graphMapping.uid,'w1:sense:1');
 assert.equal(kept.yomu.data.graphMapping.uid,'w1:sense:1');
 assert.equal(kept.yomu.clock.id,'c1'); // clock preserved
 assert.deepEqual(doc.graph.ink,[[[1,2]]]);assert.equal(doc.graph.bin.length,1);
 const manual=doc.graph.edges.filter(e=>e[4]?.source!=='yomu-connections');
 assert.equal(manual.length,2);
 const written=doc.graph.edges.filter(e=>e[4]?.source==='yomu-connections');
 assert.equal(written.length,2);
 const verified=written.find(e=>e[2]==='same_word_sense');
 assert.equal(verified[3],'plain');assert.match(verified[4].evidence,/shared word_uid/);
 assert.equal(written.find(e=>e[2]==='derived_semantic')[3],'dash');
 // Re-run replaces our edges instead of duplicating them.
 const again=L.syncGraph({doc,learning,connections,account:'github:1'});
 assert.equal(again.added,0);assert.equal(doc.graph.edges.length,4);
 const positions=new Set(doc.graph.nodes.map(n=>n.x+':'+n.y));
 assert.equal(positions.size,doc.graph.nodes.length);
});

test('syncGraph --board creates/finds a named board in graph.boards, main graph untouched',()=>{
 const doc={format:'lichtung',version:1,graph:{nodes:[],edges:[],ink:[],bin:[]}};
 const first=L.syncGraph({doc,boardName:'我的白板',learning,connections:null});
 assert.equal(first.createdBoard,true);assert.equal(first.nodes,7);
 assert.equal(doc.graph.nodes.length,0);
 assert.equal(doc.graph.boards[0].name,'我的白板');
 assert.match(doc.graph.boards[0].boardId,/^[0-9a-f-]{36}$/);
 assert.equal(doc.graph.boards[0].purpose,'');
 const second=L.syncGraph({doc,boardName:'我的白板',learning,connections:null});
 assert.equal(second.createdBoard,false);assert.equal(second.added,0);
 assert.throws(()=>L.syncGraph({doc:{format:'nope'},learning}),/graph\.json/);
});

test('syncGraph keeps existing connections edges when connections file is missing',()=>{
 const doc={format:'lichtung',version:1,graph:{nodes:[],edges:[],ink:[],bin:[]}};
 const conn={edges:[{a:'1',b:'7',kind:'derived_semantic',tier:'candidate',source:'derived',score:.5}]};
 L.syncGraph({doc,boardName:'yomu',learning,connections:conn});
 const board=doc.graph.boards[0];
 assert.equal(board.purpose,'Learning');
 const before=board.edges.length;assert(before>0);
 const out=L.syncGraph({doc,boardName:'yomu',learning,connections:null});
 assert.equal(out.connectionsPreserved,before);
 assert.equal(board.edges.length,before);
 assert.equal(board.edges[0][4].origin,'derived');
});

test('CLI updates lichtung/graph.json by default, backs up, --board/--html optional',()=>{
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
 assert.equal(created.created,true);assert.equal(created.nodes,2);
 assert.equal(created.board,'yomu');assert.equal(created.createdBoard,true);
 assert.match(created.boardId,/^[0-9a-f-]{36}$/);assert.equal(created.purpose,'Learning');
 assert.match(created.openWith,/Lichtung\.html/);
 assert.equal(created.file,path.join(dir,'lichtung','graph.json'));
 assert.equal(created.backup,null);assert(!created.html);
 assert(!fs.existsSync(path.join(dir,'lichtung','yomu.html')));
 const data=JSON.parse(fs.readFileSync(created.file,'utf8'));
 assert.equal(data.format,'lichtung');assert.equal(data.graph.nodes.length,0);
 assert.equal(data.graph.boards[0].name,'yomu');
 assert.equal(data.graph.boards[0].nodes.length,2);
 assert.equal(data.graph.boards[0].nodes.find(n=>n.title==='食事').status,2);
 data.graph.boards[0].nodes[0].x=4242;data.graph.ink=[[[9,9]]];
 fs.writeFileSync(created.file,JSON.stringify(data));
 const updated=run('lichtung');
 assert.equal(updated.created,false);assert(fs.existsSync(updated.backup));
 const after=JSON.parse(fs.readFileSync(created.file,'utf8'));
 assert.equal(after.graph.boards[0].nodes[0].x,4242);assert.deepEqual(after.graph.ink,[[[9,9]]]);
 const main=run('lichtung','--main');
 assert.equal(main.board,null);assert.equal(main.nodes,2);
 const named=run('lichtung','--board','我的白板');
 assert.equal(named.createdBoard,true);assert.equal(named.nodes,2);
 const withHtml=run('lichtung','--html');
 assert(fs.existsSync(withHtml.html));
 const custom=run('lichtung','--out',path.join(dir,'elsewhere.json'));
 assert.equal(custom.file,path.join(dir,'elsewhere.json'));assert.equal(custom.created,true);
 fs.rmSync(dir,{recursive:true,force:true});
});
