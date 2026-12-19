"""Local multilingual embeddings. No learning text is sent to the model host."""
import base64
import hashlib
import os
from pathlib import Path
import urllib.request

import numpy as np

REV = '2c4055b12046f11709e9df2c122e59ffbdc2f900'
BASE = 'https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/'+REV+'/'
FILES = {'onnx/model_quantized.onnx': ('model.onnx','66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc'),
         'tokenizer.json': ('tokenizer.json','b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441')}


def asset(name):
    local, expected = FILES[name]
    root = Path(os.environ.get('YOMU_MODEL_DIR', Path.home()/'.cache/yomu-model'))/REV
    root.mkdir(parents=True, exist_ok=True)
    target = root/local
    if not target.exists():
        with urllib.request.urlopen(BASE+name, timeout=120) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest()!=expected:
            raise ValueError('Unexpected model revision')
        target.write_bytes(data)
    if hashlib.sha256(target.read_bytes()).hexdigest()!=expected:
        raise ValueError('Model integrity check failed')
    return str(target)


def encode(texts):
    import onnxruntime as ort
    from tokenizers import Tokenizer
    tokenizer=Tokenizer.from_file(asset('tokenizer.json'))
    tokenizer.enable_truncation(max_length=64)
    tokenizer.enable_padding(pad_id=1,pad_token='<pad>')
    options=ort.SessionOptions()
    options.intra_op_num_threads=2
    session=ort.InferenceSession(asset('onnx/model_quantized.onnx'), options, providers=['CPUExecutionProvider'])
    for start in range(0,len(texts),32):
        batch=tokenizer.encode_batch(texts[start:start+32])
        ids=np.array([t.ids for t in batch],dtype=np.int64)
        mask=np.array([t.attention_mask for t in batch],dtype=np.int64)
        hidden=session.run(None,dict(input_ids=ids,attention_mask=mask,token_type_ids=np.zeros_like(ids)))[0]
        pooled=(hidden*mask[:,:,None]).sum(axis=1)
        for v in pooled:
            yield base64.b64encode(np.rint(v*127/max(abs(v).max(),1e-9)).astype('int8')).decode()


def discover(words, prior, output, encoder=encode):
    keys=[]
    missing={}
    for word in words.values():
        text=word['lemma']+' — '+(word.get('meaning') or word.get('sense') or '')[:160]
        key=hashlib.sha256((REV+text).encode()).hexdigest()
        keys.append(key)
        if key in prior:
            output[key]=prior[key]
        else:
            missing[key]=text
    if missing:
        output.update(zip(missing,encoder(list(missing.values())),strict=True))
    if len(keys)<2:
        return
    matrix=np.stack([np.frombuffer(base64.b64decode(output[k]),dtype='int8') for k in keys]).astype('float32')
    matrix/=np.maximum(np.linalg.norm(matrix,axis=1,keepdims=True),1e-8)
    ids=list(words)
    # Bounded scratch memory, reciprocal top-five only. No dense NxN allocation.
    neighbors=[]
    k=min(5,len(ids)-1)
    for start in range(0,len(ids),128):
        scores=matrix[start:start+128] @ matrix.T
        for i,row in enumerate(scores,start):
            row[i]=-1
            neighbors.append({int(j):float(row[j]) for j in np.argpartition(row,-k)[-k:] if row[j]>=.88})
    for i,near in enumerate(neighbors):
        for j,sim in near.items():
            if i<j and i in neighbors[j] and words[ids[i]]['lemma']!=words[ids[j]]['lemma']:
                yield ids[i],ids[j],round(sim,4)
