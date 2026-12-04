import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
import {parseOperatorCommand} from './krx-operator-command.js';
import {commandRevision,digestFormat} from './command-apply-format.js';

const token=()=>process.env.BLOB_READ_WRITE_TOKEN;
const blobOptions=()=>({access:'private',token:token()});
const commandFile='market-desk/operator-command-v1.json';
const receiptFile='market-desk/operator-command-apply-v1.json';

export const ownerCommandStore={
  async read(){
    const blob=await get(commandFile,{...blobOptions(),useCache:false});
    if(!blob)return null;
    const record=await new Response(blob.stream).json();
    if(typeof record.updatedAt!=='string'||!Number.isFinite(Date.parse(record.updatedAt)))throw Error('status');
    return {command:parseOperatorCommand(JSON.stringify(record.command)),updatedAt:record.updatedAt,revision:blob.blob.etag};
  },
  async write(record,revision){
    const creating=revision==='empty';
    if(creating&&await this.read())return null;
    try{
      const blob=await put(commandFile,JSON.stringify(record),{...blobOptions(),contentType:'application/json',
        addRandomSuffix:false,allowOverwrite:!creating,...(!creating?{ifMatch:revision}:{})});
      return {...record,revision:blob.etag};
    }catch(error){
      if(error instanceof BlobPreconditionFailedError||creating&&await this.read())return null;
      throw error;
    }
  },
};

export const ownerCommandReceiptStore={
  async read(){
    const blob=await get(receiptFile,{...blobOptions(),useCache:false});
    if(!blob)return null;
    const record=await new Response(blob.stream).json();
    if(record?.version!==1||!commandRevision(record.revision)||!digestFormat(record.commandDigest)||
       typeof record.nonce!=='string'||!(/^[a-f0-9]{32}$/).test(record.nonce)||!Number.isSafeInteger(record.issuedAt)||
       !Number.isFinite(Date.parse(record.receivedAt)))throw Error('status');
    return {...record,etag:blob.blob.etag};
  },
  async write(record,etag){
    const creating=etag===null;
    if(creating&&await this.read())return false;
    try{
      await put(receiptFile,JSON.stringify(record),{...blobOptions(),contentType:'application/json',addRandomSuffix:false,
        allowOverwrite:!creating,...(!creating?{ifMatch:etag}:{})});
      return true;
    }catch(error){
      if(error instanceof BlobPreconditionFailedError||creating&&await this.read())return false;
      throw error;
    }
  },
};
