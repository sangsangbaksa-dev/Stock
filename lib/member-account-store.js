import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
const name=file=>'market-desk/member-accounts-v1/'+file;
const options=()=>({access:'private',token:process.env.BLOB_READ_WRITE_TOKEN});
export const memberAccountStore={
  async read(file){
    const blob=await get(name(file),{...options(),useCache:false});
    if(!blob)return null;
    if(!blob.blob.etag||!Number.isSafeInteger(blob.blob.size)||blob.blob.size>40000)throw Error('member-record');
    return {value:await new Response(blob.stream).json(),revision:blob.blob.etag};
  },
  async write(file,value,revision){
    const creating=revision===null;
    if(creating&&await this.read(file))return null;
    try{
      const blob=await put(name(file),JSON.stringify(value),{...options(),contentType:'application/json',
        addRandomSuffix:false,allowOverwrite:!creating,...(!creating?{ifMatch:revision}:{})});
      return {revision:blob.etag};
    }catch(error){
      if(error instanceof BlobPreconditionFailedError||creating&&await this.read(file))return null;
      throw error;
    }
  },
};
