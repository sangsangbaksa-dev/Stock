import {get,put,BlobPreconditionFailedError} from '@vercel/blob';

const name='market-desk/owner-passkeys-v1.json';
const config=()=>({access:'private',token:process.env.BLOB_READ_WRITE_TOKEN});
const validKey=/^[A-Za-z0-9_-]{1,4096}$/;
const validTime=value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
export const ownerPasskeyStore={
  async read(){
    const blob=await get(name,{...config(),useCache:false});
    if(!blob) return null;
    const data=await new Response(blob.stream).json();
    if(data?.version!==1 || !(data.activatedAt===null||validTime(data.activatedAt)) ||
       !validTime(data.pendingUntil) || !Array.isArray(data.credentials)||data.credentials.length<1||data.credentials.length>5||
       !Array.isArray(data.used)||data.used.length>100 ||
       !data.credentials.every(c=>validKey.test(c?.id??'')&&validKey.test(c.publicKey??'')&&Number.isSafeInteger(c.counter)&&c.counter>=0&&validTime(c.createdAt))||
       !data.used.every(c=>/^[a-f0-9]{64}$/.test(c?.digest??'')&&validTime(c.exp))) throw Error('record');
    return {...data,revision:blob.blob.etag};
  },
  async save(record,revision){
    const creating=revision==='empty';
    if(creating&&await this.read())return false;
    try{
      await put(name,JSON.stringify(record),{...config(),contentType:'application/json',addRandomSuffix:false,
        allowOverwrite:!creating,...(!creating?{ifMatch:revision}:{})});
      return true;
    }catch(error){
      if(error instanceof BlobPreconditionFailedError || creating&&await this.read())return false;
      throw error;
    }
  },
};
