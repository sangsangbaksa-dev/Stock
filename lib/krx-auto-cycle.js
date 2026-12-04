import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {normaliseKrxModelReview} from '../public/krx-watch-status.js';
import {normaliseKrxAutoReadiness} from '../public/krx-auto-readiness.js';

const statusFile=(root,source)=>join(root,source==='provided'?'auto-provided-status.json':'auto-status.json');

export async function runKrxAutoCycle({file, checkMarket, runClaude, rulesOnly, getReadiness, now=()=>new Date()}) {
  const source=file?'provided':'scheduled';
  const startedAt=now().toISOString();
  let stage='check',review,check,failureKind;
  const complete=async(state,result,failed=false)=>{
    const modelReview=normaliseKrxModelReview(review,state);
    const finished=now();
    let readiness=null;
    try {
      readiness=normaliseKrxAutoReadiness(await getReadiness?.({now:finished,source,check,failureKind}));
    } catch { /* Missing telemetry must not change the dispatch or observation outcome. */ }
    return {result,failed,health:{
      version:1,kind:'krx-auto-health',market:'KRX',source,state,startedAt,finishedAt:finished.toISOString(),
      ...(readiness?{readiness}:{}),
      ...(modelReview?{modelReview}:{}),
    }};
  };
  try {
    check=file?{file}:await checkMarket();
    if (!check?.file) {
      if (!['closed','busy','data'].includes(check?.mode)) return complete('check-error',{mode:'error'},true);
      return complete(check.mode==='data'?'no-data':check.mode,check);
    }
    if (check.mode==='duplicate') return complete('duplicate',check);
    let observation={...check,reason:'Claude 자동 호출 꺼짐'};
    if (runClaude) {
      try { observation=await runClaude(check.file); }
      catch { observation={mode:'observe',reason:'Claude 검토권 또는 로컬 자료 점검 실패 · 규칙 관찰만 유지'}; }
    }
    failureKind=observation.failureKind;
    review=normaliseKrxModelReview(observation.modelReview,observation.mode);
    if (observation.mode==='watched'||observation.mode==='partial-watch') return complete(observation.mode,observation);
    stage='rules';
    const fallback=await rulesOnly(check.file,{cause:observation.reason});
    const state=observation.mode==='no-opinion'?'no-opinion':fallback.mode==='stale'?'stale':'rules';
    return complete(state,{...observation,fallback});
  } catch {
    return complete(stage==='check'?'check-error':'rules-error',{mode:'error'},true);
  }
}

export async function saveKrxAutoHealth(root,health) {
  await mkdir(root,{recursive:true,mode:0o700});
  const path=statusFile(root,health.source);
  const temporary=path+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(temporary,JSON.stringify(health)+'\n',{mode:0o600,flag:'wx'});
    await rename(temporary,path);
  } finally {
    await rm(temporary,{force:true});
  }
}

export async function readKrxAutoHealth(root,source) {
  try {
    return JSON.parse(await readFile(statusFile(root,source),'utf8'));
  } catch(error) {
    if (error.code==='ENOENT') return null;
    throw error;
  }
}
