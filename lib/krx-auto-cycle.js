import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {normaliseKrxModelReview,normaliseKrxUnansweredRules} from '../public/krx-watch-status.js';
import {normaliseKrxAutoReadiness} from '../public/krx-auto-readiness.js';
import {krxSymbol} from '../public/krx-result.js';

const statusFile=(root,source)=>join(root,source==='provided'?'auto-provided-status.json':'auto-status.json');

export async function runKrxAutoCycle({file, checkMarket, runClaude, rulesOnly, getReadiness, recoverDuplicate, now=()=>new Date()}) {
  const source=file?'provided':'scheduled';
  const startedAt=now().toISOString();
  let stage='check',review,check,failureKind;
  const complete=async(state,result,failed=false)=>{
    const modelReview=normaliseKrxModelReview(review,state);
    const fallback=result.fallback?.mode;
    const unansweredRules=modelReview?normaliseKrxUnansweredRules(
      fallback==='observe'&&!failed?(result.recovered==='scoped-rules'?'recovered':'complete'):
        fallback==='stale'?'stale':'error',state):null;
    const finished=now();
    let readiness=null;
    try {
      readiness=normaliseKrxAutoReadiness(await getReadiness?.({now:finished,source,check,failureKind}));
    } catch { /* Missing telemetry must not change the dispatch or observation outcome. */ }
    return {result,failed,health:{
      version:1,kind:'krx-auto-health',market:'KRX',source,state,startedAt,finishedAt:finished.toISOString(),
      ...(readiness?{readiness}:{}),
      ...(modelReview?{modelReview}:{}),
      ...(unansweredRules?{unansweredRules}:{}),
    }};
  };
  try {
    check=file?{file}:await checkMarket();
    if (!check?.file) {
      if(check?.mode==='feed-blocked')return complete('feed-blocked',check,true);
      if (!['closed','busy','data'].includes(check?.mode)) return complete('check-error',{mode:'error'},true);
      return complete(check.mode==='data'?'no-data':check.mode,check);
    }
    let recovery=null;
    if (check.mode==='duplicate') {
      try {recovery=await recoverDuplicate?.(check.file,now());}
      catch {recovery={action:'blocked'};}
      if(recovery?.action==='blocked')return complete('check-error',{mode:'error'},true);
      if(!['retry','rules-only','scoped-rules'].includes(recovery?.action))return complete('duplicate',check);
    }
    let observation={...check,...(recovery?{mode:'observe'}:{}),reason:recovery?.reason??'Claude 자동 호출 꺼짐'};
    if (recovery?.action==='scoped-rules') {
      observation={mode:recovery.mode==='no-opinion'?'no-opinion':'partial-watch',modelReview:recovery.modelReview,
        symbols:recovery.symbols,unansweredSymbols:recovery.unansweredSymbols};
    } else if (runClaude&&recovery?.action!=='rules-only') {
      try { observation=await runClaude(check.file); }
      catch { observation={mode:'observe',reason:'Claude 검토권 또는 로컬 자료 점검 실패 · 규칙 관찰만 유지'}; }
    }
    failureKind=observation.failureKind;
    review=normaliseKrxModelReview(observation.modelReview,observation.mode);
    if (observation.mode==='watched') return complete('watched',
      {...observation,...(recovery?{recovered:'model'}:{})});
    stage='rules';
    if (['partial-watch','no-opinion'].includes(observation.mode)) {
      // A valid model reply was already returned. Preserve it and complement only omitted
      // symbols with local rules, without retriggering the model or rewriting its watch evidence.
      const symbols=observation.unansweredSymbols,requested=new Set(Array.isArray(observation.symbols)?observation.symbols:[]);
      if (!review||!Array.isArray(symbols)||!symbols.length||symbols.length!==review.requested-review.responded||
          requested.size!==review.requested||new Set(symbols).size!==symbols.length||
          symbols.some(symbol=>!krxSymbol(symbol)||!requested.has(symbol))) {
        return complete(observation.mode,{...observation,fallback:{mode:'error'}},true);
      }
      try {
        const fallback=recovery?.staleFallback??await rulesOnly(check.file,{symbols,cause:'Claude 의견이 없는 요청 종목만 규칙 관찰'});
        // A model response is not proof that the omitted symbols were checked. The
        // rules writer can resolve normally with a historical artifact (mode: stale).
        const scoped=fallback?.scope==='unanswered-model-symbols';
        if (!scoped||!['observe','stale'].includes(fallback.mode)) {
          return complete(observation.mode,{...observation,fallback:{mode:'error'}},true);
        }
        const finishedScope=fallback.mode==='observe';
        return complete(observation.mode,{...observation,fallback,...(recovery&&finishedScope?{recovered:'scoped-rules'}:{})},!finishedScope);
      } catch {
        return complete(observation.mode,{...observation,fallback:{mode:'error'}},true);
      }
    }
    const fallback=await rulesOnly(check.file,{cause:observation.reason});
    if (!['observe','stale'].includes(fallback?.mode)||fallback.scope) return complete('rules-error',{mode:'error'},true);
    return complete(fallback.mode==='stale'?'stale':'rules',{...observation,fallback,...(recovery?{recovered:'rules'}:{})});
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
