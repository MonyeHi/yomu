function createYomuGitHub(A,fetcher=fetch) {
  const indexPath='archive/v1/index.json';
  const validPart=p=>/^archive\/v1\/([A-Za-z-]+)\/[a-f0-9]\.jsonl$/.test(p)&&A.kinds.has(p.split('/')[2]);
  const bytes=new TextEncoder(),decoder=new TextDecoder();
  const boardTools=typeof boardRequestFiles==='function'?{boardRequestFiles,boardAudioKey}:require('./board.js');
  const isBoardRequest=p=>/^board-audio\/requests\/[a-f0-9]{64}\.json$/.test(p);
  async function blobId(text){const body=bytes.encode(text),header=bytes.encode('blob '+body.length+'\0'),raw=new Uint8Array(header.length+body.length);raw.set(header);raw.set(body,header.length);return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1',raw)),x=>x.toString(16).padStart(2,'0')).join('');}
  const decode=s=>decoder.decode(Uint8Array.from(atob(s.replace(/\s/g,'')),c=>c.charCodeAt(0)));
  async function connect(token,name='yomu-data'){
    if(!token||! /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name))throw Error('请填写令牌和自己的私有仓库名称。');
    async function api(path,body,method=body?'POST':'GET'){
      const response=await fetcher('https://api.github.com'+path,{method,redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
      if(!response.ok){const error=Error('GitHub '+response.status+'：'+({401:'授权无效或已过期',403:'权限不足或暂时达到 API 限额',404:'未找到仓库或授权范围不符',409:'仓库有并行更新',422:'版本冲突或提交未被接受'}[response.status]||'网络请求未完成'));error.status=response.status;throw error;}
      return response.status===204?{}:response.json();
    }
    const user=await api('/user'),repoPath='/repos/'+encodeURIComponent(user.login)+'/'+encodeURIComponent(name);
    async function check(){const repo=await api(repoPath);if(!repo.private||repo.owner?.id!==user.id)throw Error('学习档案只能连接当前账号拥有的私有仓库。');return repo;}
    const repo=await check(),account='github:'+user.id,headPath='/git/ref/heads/'+repo.default_branch.split('/').map(encodeURIComponent).join('/');
    async function tree(allowInitialize){
      let ref;try{ref=await api(repoPath+headPath);}catch(err){
        if(!allowInitialize||![404,409].includes(err.status))throw err;
        const stub=JSON.stringify({format:'yomu-archive',version:1,account})+'\n';
        try{await api(repoPath+'/contents/'+indexPath,{message:'Initialize private Yomu archive',content:btoa(stub),branch:repo.default_branch},'PUT');}catch(e){if(![409,422].includes(e.status))throw e;}
        ref=await api(repoPath+headPath);
      }
      const commit=await api(repoPath+'/git/commits/'+ref.object.sha), listing=await api(repoPath+'/git/trees/'+commit.tree.sha+'?recursive=1');
      if(listing.truncated)throw Error('仓库目录过大，请使用专用的学习档案仓库。');
      const files=Object.fromEntries(listing.tree.filter(x=>x.type==='blob'&&(validPart(x.path)||isBoardRequest(x.path)||x.path===indexPath)).map(x=>[x.path,x.sha]));
      return {head:ref.object.sha,base:commit.tree.sha,files};
    }
    async function readBlob(sha){const b=await api(repoPath+'/git/blobs/'+sha);if(b.encoding!=='base64')throw Error('无法读取学习档案编码。');return decode(b.content);}
    async function peek(){
      // Reading the index must not initialize a repository or push a change.
      try{
        const file=await api(repoPath+'/contents/'+indexPath+'?ref='+encodeURIComponent(repo.default_branch));
        const index=JSON.parse(decode(file.content));
        if(index.format!=='yomu-archive'||index.version!==1||index.account!==account)throw Error('远程档案格式或归属不符。');
        return {hash:file.sha,lastUpdate:index.lastUpdate||null};
      }catch(error){if(error.status===404)return {hash:null,lastUpdate:null};throw error;}
    }
    async function sync(input,cache,indexFor,stillActive=()=>true){
      await check();const map=A.fromRows(input.values());let known={...cache};
      for(let cycle=0;cycle<4;cycle++){
        if(!stillActive())throw Error('已切换档案。');
        const remote=await tree(true);
        if(remote.files[indexPath]&&remote.files[indexPath]!==known[indexPath]){
          const meta=JSON.parse(await readBlob(remote.files[indexPath]));
          if(meta.format!=='yomu-archive'||meta.version!==1||meta.account!==account)throw Error('远程档案格式或归属不符。');
        }
        const changed=Object.entries(remote.files).filter(([p,sha])=>validPart(p)&&known[p]!==sha);
        for(let i=0;i<changed.length;i+=4){const part=changed.slice(i,i+4);
          const chunks=await Promise.all(part.map(([,sha])=>readBlob(sha)));
          chunks.forEach((chunk,j)=>{const rows=A.readLines(chunk);if(rows.some(r=>A.part(r.kind,r.id)!==part[j][0]))throw Error('远程档案分片不一致。');A.applyPacket(map,{format:'yomu-update',version:1,account,rows},account);});
        }
        known=remote.files;
        const files=A.shards(map);files.set(indexPath,JSON.stringify(indexFor(map,account),null,2)+'\n');
        const queued=await Promise.all(boardTools.boardRequestFiles(map).map(async(board)=>[await boardTools.boardAudioKey(board),board]));
        for(const [key,board] of queued){
          const path='board-audio/requests/'+key+'.json';
          if(!known[path])files.set(path,JSON.stringify(board)+'\n');
        }
        const entries=[];const hashes={...known};
        for(const [path,content] of files){const sha=await blobId(content);hashes[path]=sha;if(known[path]!==sha)entries.push({path,mode:'100644',type:'blob',content});}
        if(!entries.length)return {map,hashes,head:remote.head};
        if(!stillActive())throw Error('已切换档案。');
        const treeObj=await api(repoPath+'/git/trees',{base_tree:remote.base,tree:entries});
        const commit=await api(repoPath+'/git/commits',{message:'Sync Yomu learning records',tree:treeObj.sha,parents:[remote.head]});
        try{if(!stillActive())throw Error('已切换档案。');await api(repoPath+headPath.replace('/git/ref/','/git/refs/'),{sha:commit.sha,force:false},'PATCH');return {map,hashes,head:commit.sha};}
        catch(e){if(![409,422].includes(e.status)||cycle===3)throw e;}
      }
    }
    async function boardFile(key,ext){
      if(!/^[a-f0-9]{64}$/.test(key)||!['json','mp3'].includes(ext))throw Error('无效的板书音频地址。');
      try{
        const data=await api(repoPath+'/contents/board-audio/results/'+key+'.'+ext+'?ref='+encodeURIComponent(repo.default_branch));
        if(data.encoding!=='base64'||typeof data.content!=='string')throw Error('无法读取板书音频。');
        return ext==='json'?JSON.parse(decode(data.content)):new Blob([Uint8Array.from(atob(data.content.replace(/\s/g,'')),c=>c.charCodeAt(0))],{type:'audio/mpeg'});
      }catch(error){if(error.status===404)return null;throw error;}
    }
    return {account,login:user.login,name,branch:repo.default_branch,peek,sync,boardFile};
  }
  return {connect,blobId};
}
if(typeof module!=='undefined'&&module.exports)module.exports=createYomuGitHub;
