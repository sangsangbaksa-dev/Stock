import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
import {officeDeviceHandler} from '../lib/office-device-settings.js';
import {getPasskeySecret} from '../lib/owner-passkey-session.js';

const path='market-desk/office-device-settings-v1.json';
const options=()=>({access:'private',token:process.env.BLOB_READ_WRITE_TOKEN});
const store={
  async read(){
    const blob=await get(path,{...options(),useCache:false});
    if(!blob)return null;
    if(!blob.blob.etag||!Number.isSafeInteger(blob.blob.size)||blob.blob.size>1024)throw Error('record');
    return {etag:blob.blob.etag,value:await new Response(blob.stream).json()};
  },
  async write(value,etag){
    try{
      const blob=await put(path,JSON.stringify(value),{...options(),contentType:'application/json',addRandomSuffix:false,
        allowOverwrite:etag!==null,...(etag===null?{}:{ifMatch:etag})});
      return blob.etag;
    }catch(e){
      if(e instanceof BlobPreconditionFailedError||(etag===null&&await this.read()))return null;
      throw e;
    }
  },
};
export default officeDeviceHandler({store,config:()=>process.env.BLOB_READ_WRITE_TOKEN?getPasskeySecret():null});
