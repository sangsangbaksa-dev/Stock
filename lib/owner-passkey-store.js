import {privateBlob} from './private-blob.js';

const name='market-desk/owner-passkeys-v1.json';
const limit=65536;
const blob=privateBlob();
const validKey=/^[A-Za-z0-9_-]{1,4096}$/;
const validTime=value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
export const ownerPasskeyStore={
  async read(){
    const found=await blob.read(name,{limit});
    if(!found) return null;
    const data=found.value;
    if(data?.version!==1 || !(data.activatedAt===null||validTime(data.activatedAt)) ||
       !validTime(data.pendingUntil) || !Array.isArray(data.credentials)||data.credentials.length<1||data.credentials.length>5||
       !Array.isArray(data.used)||data.used.length>100 ||
       !data.credentials.every(c=>validKey.test(c?.id??'')&&validKey.test(c.publicKey??'')&&Number.isSafeInteger(c.counter)&&c.counter>=0&&validTime(c.createdAt))||
       !data.used.every(c=>/^[a-f0-9]{64}$/.test(c?.digest??'')&&validTime(c.exp))) throw Error('record');
    return {...data,revision:found.etag};
  },
  async save(record,revision){
    // 같은 확인 요청이 겹쳐 오면 하나만 통과해야 하므로 내용이 같아도 충돌로 남긴다.
    return await blob.write(name,record,revision==='empty'?null:revision,{limit})!==null;
  },
};
