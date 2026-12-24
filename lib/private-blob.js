import {get,put,BlobPreconditionFailedError} from '@vercel/blob';

// @vercel/blob은 실패한 쓰기를 간격을 늘려 가며 최대 10번 다시 보내고, 읽기에는 시간 제한이 없다.
// 저장소가 느릴 때 화면이 몇 분씩 멈추지 않도록 한 번의 읽기·쓰기 전체 시간을 묶는다.
const requestMs=8000;

async function within(ms,run){
  // AbortSignal.timeout()의 TimeoutError는 SDK가 재시도한다. abort()의 AbortError만 바로 멈춘다.
  const control=new AbortController();
  let timer;
  const work=Promise.resolve().then(()=>run(control.signal));
  work.catch(()=>{});
  try{
    return await Promise.race([work,new Promise((_,reject)=>{
      timer=setTimeout(()=>{control.abort();reject(Error('blob-timeout'));},ms);
    })]);
  }finally{clearTimeout(timer);}
}

export function privateBlob({client={get,put},token=()=>process.env.BLOB_READ_WRITE_TOKEN,ms=requestMs}={}){
  const options=signal=>({access:'private',token:token(),abortSignal:signal});
  const load=(name,limit)=>within(ms,async signal=>{
    const found=await client.get(name,{...options(signal),useCache:false});
    if(!found)return null;
    if(!found.blob.etag||found.blob.size>limit)throw Error('blob-record');
    const text=await new Response(found.stream).text();
    if(Buffer.byteLength(text)>limit)throw Error('blob-record');
    return {text,etag:found.blob.etag};
  });
  return {
    async read(name,{limit}){
      const found=await load(name,limit);
      return found&&{value:JSON.parse(found.text),etag:found.etag};
    },
    // 새 버전의 etag를 돌려준다. 다른 저장이 먼저 끝났으면 null이다. etag가 null이면 새로 만든다.
    async write(name,value,etag,{limit,sameIsSaved=false}){
      const creating=etag===null,body=JSON.stringify(value);
      if(creating&&await load(name,limit))return null;
      try{
        const saved=await within(ms,signal=>client.put(name,body,{...options(signal),contentType:'application/json',
          addRandomSuffix:false,allowOverwrite:!creating,...(creating?{}:{ifMatch:etag})}));
        return saved.etag;
      }catch(error){
        const conflict=error instanceof BlobPreconditionFailedError;
        if(!conflict&&!creating)throw error;
        // 저장은 됐지만 응답이 끊기면 SDK의 재시도가 자기 저장본과 충돌한다.
        // 한 번만 써야 하는 기록(패스키, 시도 횟수)에는 sameIsSaved를 켜지 않는다.
        const current=conflict?await load(name,limit).catch(()=>null):await load(name,limit);
        if(sameIsSaved&&current?.text===body)return current.etag;
        if(conflict||current)return null;
        throw error;
      }
    },
  };
}
