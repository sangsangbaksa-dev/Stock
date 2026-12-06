// The scanner's original bytes and the much smaller derived receipts have
// different budgets. Dispatch and restart must agree on the former.
import {lstat,open} from 'node:fs/promises';
export const krxAutoPacketLimit=8*1024*1024,krxAutoReceiptLimit=1024*1024;

const unchanged=(a,b)=>b.isFile()&&b.nlink===1n&&
  a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;

// undefined: definitively absent at the initial lookup. null: present but
// unusable (including a file that disappears or changes while being read).
export async function readKrxAutoBytes(path,max) {
  if(max!==krxAutoPacketLimit&&max!==krxAutoReceiptLimit)throw Error('Unexpected automatic artifact size limit.');
  let first,handle;
  try{first=await lstat(path,{bigint:true});}
  catch(error){if(error.code==='ENOENT')return undefined;throw error;}
  if(!first.isFile()||first.nlink!==1n||first.size<1n||first.size>BigInt(max))return null;
  try{
    handle=await open(path,'r');
    const same=async()=>unchanged(first,await handle.stat({bigint:true}));
    if(!await same())return null;
    const size=Number(first.size),buf=Buffer.alloc(size+1);
    let n=0;
    while(n<buf.length){
      const {bytesRead}=await handle.read(buf,n,buf.length-n,n);
      if(!bytesRead)break;
      n+=bytesRead;
    }
    if(n!==size||!await same()||!unchanged(first,await lstat(path,{bigint:true})))return null;
    return buf.subarray(0,n);
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
  finally{await handle?.close();}
}

export function decodeKrxAutoBytes(bytes) {
  if(bytes==null)return bytes;
  try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}
  catch{return null;}
}
