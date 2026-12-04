import {createHash} from 'node:crypto';
import {isOperatorCommandExpired,parseOperatorCommand} from './krx-operator-command.js';

export const commandApplyKind='market-desk-command-apply-v1';
export const commandApplyPurpose='operator-command-apply-receipt-v1';
export const commandApplyLifetime=20*60;
export const commandRevision=value=>typeof value==='string'&&(/^(?:"[\w.-]{1,128}"|[\w.-]{1,128})$/).test(value)&&value!=='empty';
export const commandDigest=command=>createHash('sha256').update(JSON.stringify(command)).digest('hex');
export const digestFormat=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);

export function applyClaims(value,now) {
  const seconds=Math.floor(now.getTime()/1000);
  return value&&commandRevision(value.revision)&&digestFormat(value.commandDigest)&&
    typeof value.nonce==='string'&&/^[a-f0-9]{32}$/.test(value.nonce)&&
    Number.isSafeInteger(value.issuedAt)&&value.issuedAt>0&&value.issuedAt<=now.getTime()+60000&&
    Number.isSafeInteger(value.exp)&&value.exp===Math.floor(value.issuedAt/1000)+commandApplyLifetime&&
    value.exp>seconds&&value.exp<=seconds+commandApplyLifetime+60?value:null;
}

export function decodeCommandApplyFile(raw,now) {
  if (typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>8192) throw Error('운용 명령 형식을 확인하세요.');
  let payload;
  try{payload=JSON.parse(raw.replace(/^\uFEFF/,''));}catch{throw Error('운용 명령 형식을 확인하세요.');}
  if(payload?.kind!==commandApplyKind) return {command:parseOperatorCommand(raw),receipt:null};
  if(Object.keys(payload).sort().join(',')!=='command,kind,receiptToken,version'||payload.version!==1||
      typeof payload.receiptToken!=='string'||payload.receiptToken.length>1500||
      !/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]{43}$/.test(payload.receiptToken))
    throw Error('PC 반영 확인 파일 형식을 확인하세요.');
  let claims;
  try{claims=applyClaims(JSON.parse(Buffer.from(payload.receiptToken.split('.')[0],'base64url').toString()),now);}catch{}
  if(!claims) throw Error('PC 반영 확인 파일이 만료됐거나 형식이 다릅니다. 사이트에서 다시 내려받으세요.');
  const command=parseOperatorCommand(JSON.stringify(payload.command));
  if(commandDigest(command)!==claims.commandDigest||isOperatorCommandExpired(command,now))
    throw Error('다운로드한 명령이 바뀌었거나 만료됐습니다. 사이트에서 다시 내려받으세요.');
  return {command,receipt:{token:payload.receiptToken,commandDigest:claims.commandDigest,revision:claims.revision}};
}
