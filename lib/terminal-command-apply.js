import {mkdir} from 'node:fs/promises';
import {commandOrigin} from './command-sync.js';
import {decodeCommandApplyFile} from './command-apply-format.js';
import {installOperatorCommand} from './krx-operator-command.js';

export async function applyTerminalCommand(folder,raw,{clock=()=>new Date(),send=globalThis.fetch}={}){
  const {command,receipt}=decodeCommandApplyFile(raw,clock());
  if(!receipt){
    await installOperatorCommand(folder,JSON.stringify(command));
    return {state:'offline'};
  }
  const submit=action=>send(commandOrigin+'/api/operator-command-receipt',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,token:receipt.token,commandDigest:receipt.commandDigest}),
  });
  // The terminal can inspect the envelope but cannot authenticate its server MAC.
  // Verify the signature and current revision remotely before changing local mode.
  await mkdir(folder,{recursive:true,mode:0o700});
  let validation=null;
  try {
    const response=await submit('validate');
    if(response.ok)validation=await response.json();
  }catch{/* Never print transport secrets or treat an unavailable check as verified. */}
  if(validation?.validated!==true||validation.revision!==receipt.revision){
    throw Error('공유 명령의 서명 또는 최신 버전을 확인하지 못해 기존 로컬 명령을 유지했습니다.');
  }
  // The export may have expired while the authorization response was in flight.
  decodeCommandApplyFile(raw,clock());
  await installOperatorCommand(folder,JSON.stringify(command));
  try{
    const response=await submit('confirm');
    if(!response.ok)return {state:'unconfirmed',reason:response.status===409?'공유본이 바뀌었거나 새 보고가 먼저 들어왔습니다. 사이트에서 최신본을 확인하세요.':
      '확인 파일이 만료됐거나 사이트가 보고를 받지 못했습니다.'};
    const result=await response.json();
    if(result?.revision===receipt.revision&&typeof result.receivedAt==='string'&&Number.isFinite(Date.parse(result.receivedAt)))
      return {state:'confirmed',revision:result.revision,receivedAt:result.receivedAt};
  }catch{/* The local atomic install remains intact; don't print transport errors or credentials. */}
  return {state:'unconfirmed',reason:'웹 수신을 확인하지 못했습니다. 로컬 적용은 완료됐습니다.'};
}
