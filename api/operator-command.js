import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
import {commandSyncHandler} from '../lib/command-sync.js';
import {parseOperatorCommand} from '../lib/krx-operator-command.js';
import {getPasskeySecret} from '../lib/owner-passkey-session.js';
import {ownerPasskeyStore} from '../lib/owner-passkey-store.js';

const pathname='market-desk/operator-command-v1.json';
const token=()=>process.env.BLOB_READ_WRITE_TOKEN;
const blobOptions=()=>({access:'private',token:token()});
const store={
  async read(){
    const blob=await get(pathname,{...blobOptions(),useCache:false});
    if (!blob) return null;
    const record=await new Response(blob.stream).json();
    if (typeof record.updatedAt!=='string'||!Number.isFinite(Date.parse(record.updatedAt))) throw Error('status');
    return {command:parseOperatorCommand(JSON.stringify(record.command)),updatedAt:record.updatedAt,revision:blob.blob.etag};
  },
  async write(record,revision){
    const creating=revision==='empty';
    if (creating&&await this.read()) return null;
    try {
      const blob=await put(pathname,JSON.stringify(record),{...blobOptions(),contentType:'application/json',
        addRandomSuffix:false,allowOverwrite:!creating,...(!creating?{ifMatch:revision}:{})});
      return {...record,revision:blob.etag};
    } catch(error) {
      if(error instanceof BlobPreconditionFailedError || creating&&await this.read()) return null;
      throw error;
    }
  },
};
export default commandSyncHandler({store,legacyOwnerActive:async()=>!!(await ownerPasskeyStore.read())?.activatedAt,config:()=>({
  owner:process.env.MARKET_DESK_OWNER_HASH,reader:process.env.MARKET_DESK_READER_HASH,
  storage:!!token(),passkeySecret:getPasskeySecret(),
})});
