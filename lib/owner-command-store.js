import {privateBlob} from './private-blob.js';
import {parseOperatorCommand} from './krx-operator-command.js';
import {commandRevision,digestFormat} from './command-apply-format.js';

const commandFile='market-desk/operator-command-v1.json';
const receiptFile='market-desk/operator-command-apply-v1.json';
const saving={limit:16384,sameIsSaved:true};
const blob=privateBlob();

export const ownerCommandStore={
  async read(){
    const found=await blob.read(commandFile,saving);
    if(!found)return null;
    const record=found.value;
    if(typeof record?.updatedAt!=='string'||!Number.isFinite(Date.parse(record.updatedAt)))throw Error('status');
    return {command:parseOperatorCommand(JSON.stringify(record.command)),updatedAt:record.updatedAt,revision:found.etag};
  },
  async write(record,revision){
    const etag=await blob.write(commandFile,record,revision==='empty'?null:revision,saving);
    return etag===null?null:{...record,revision:etag};
  },
};

export const ownerCommandReceiptStore={
  async read(){
    const found=await blob.read(receiptFile,saving);
    if(!found)return null;
    const record=found.value;
    if(record?.version!==1||!commandRevision(record.revision)||!digestFormat(record.commandDigest)||
       typeof record.nonce!=='string'||!(/^[a-f0-9]{32}$/).test(record.nonce)||!Number.isSafeInteger(record.issuedAt)||
       !Number.isFinite(Date.parse(record.receivedAt)))throw Error('status');
    return {...record,etag:found.etag};
  },
  async write(record,etag){
    return await blob.write(receiptFile,record,etag,saving)!==null;
  },
};
