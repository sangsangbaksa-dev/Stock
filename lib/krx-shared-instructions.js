import {commandOrigin} from './command-sync.js';
import {commandRevision} from './command-apply-format.js';
import {getOperatorCommand,isOperatorCommandExpired,parseOperatorCommand} from './krx-operator-command.js';

const path='/api/operator-command';
const reader=/^md_reader_[A-Za-z0-9_-]{43}$/;
const general={version:1,mode:'normal',untilDate:null,note:''};
const cap={normal:0,'urgent-only':1,'observe-only':2};
const unavailable={authority:'unavailable',mode:'observe-only',note:'',
  reason:'공유 명령의 최신본을 확인하지 못해 로컬 규칙만 사용합니다.'};
const report=(command,rev,expired=false)=>({
  authority:'verified',revision:rev,mode:command.mode,note:command.note,expired,
});

// Called only by an opted-in paper runner. No cookies, redirects, write calls,
// local account details, or subprocess access to the reader credential.
export function createKrxInstructionReader({env=process.env,fetcher=globalThis.fetch}={}){
  if(env.KRX_SHARED_COMMAND_ENABLED!=='true')return null;
  const token=env.MARKET_DESK_COMMAND_READER_TOKEN;
  return async(clock=()=>new Date())=>{
    if(!reader.test(token??''))return unavailable;
    try {
      const response=await fetcher(commandOrigin+path,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},
        cache:'no-store',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(3500)});
      if(!response.ok||response.redirected||!(response.headers.get('content-type')??'').startsWith('application/json'))return unavailable;
      const stream=response.body?.getReader();
      if(!stream)return unavailable;
      const parts=[];let bytes=0;
      try {
        for(;;){
          const {done,value}=await stream.read();
          if(done)break;
          bytes+=value.byteLength;
          if(bytes>8192){await stream.cancel();return unavailable;}
          parts.push(Buffer.from(value));
        }
      } finally {stream.releaseLock();}
      const value=JSON.parse(Buffer.concat(parts).toString('utf8'));
      if(value?.role!=='reader'||typeof value.expired!=='boolean'||typeof value.revision!=='string'||
        (value.revision!=='empty'&&!commandRevision(value.revision)))return unavailable;
      if(value.command===null){
        return value.revision==='empty'&&value.updatedAt===null&&!value.expired&&value.effectiveMode==='normal'
          ?report(general,'empty'):unavailable;
      }
      if(value.revision==='empty'||typeof value.updatedAt!=='string'||!Number.isFinite(Date.parse(value.updatedAt)))return unavailable;
      const parsed=parseOperatorCommand(JSON.stringify(value.command));
      if(parsed.mode==='normal'&&parsed.untilDate!==null)return unavailable;
      if(value.expired){
        return parsed.mode==='normal'&&!parsed.note&&value.effectiveMode==='normal'?report(general,value.revision,true):unavailable;
      }
      if(value.effectiveMode!==parsed.mode||isOperatorCommandExpired(parsed,clock()))return unavailable;
      return report(parsed,value.revision);
    }catch{return unavailable;}
  };
}

export function effectiveKrxInstruction(local,shared){
  if(!shared)return local;
  if(shared.authority!=='verified')return {...local,...unavailable};
  const remoteCaps=cap[shared.mode]>cap[local.mode];
  return {...local,mode:remoteCaps?shared.mode:local.mode,
    // Supplying approved reporting focus never broadens permissions and isn't a shell command.
    note:shared.note||local.note,
    sharedRevision:shared.expired||shared.revision==='empty'?null:shared.revision,
    reason:remoteCaps?(shared.mode==='urgent-only'?'공유 명령: 확인된 긴급 신호만':'공유 명령: 규칙 관찰만'):local.reason};
}

// This is a read-only point-in-time diagnostic, never an application receipt.
export async function checkKrxSharedConnection(folder,{env=process.env,fetcher=globalThis.fetch,clock=()=>new Date()}={}){
  const read=createKrxInstructionReader({env,fetcher});
  const credential=reader.test(env.MARKET_DESK_COMMAND_READER_TOKEN??'');
  const shared=read?await read(clock):null;
  const local=await getOperatorCommand(folder,clock());
  const effective=effectiveKrxInstruction(local,shared);
  const state=!read?'disabled':!credential?'reader-setup-required':shared.authority!=='verified'?'unavailable':
    shared.revision==='empty'?'verified-empty':shared.expired?'verified-expired':'verified-saved';
  return {kind:'krx-shared-command-check',checkedAt:clock().toISOString(),state,
    revision:shared?.authority==='verified'&&shared.revision!=='empty'?shared.revision:null,
    localMode:local.mode,effectiveMode:effective.mode,memoPresent:state==='verified-saved'&&!!shared.note,
    localFilesChanged:false,claudeCalled:false};
}
