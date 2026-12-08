import {createHash,randomUUID} from 'node:crypto';
import {access,lstat,mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {getOperatorCommand,commandAllows,publicCommand} from './krx-operator-command.js';
import {seoulDay} from './krx-universe.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {budgetPlan,budgetTier,dailyUsage,krxBudgetCaps,krxBudgetId,krxSlotCaps} from '../public/krx-budget.js';
import {planKrxPortfolio,validKrxPositions} from '../public/krx-sweep.js';
import {validateAuditAlternatives} from './krx-audit-evidence.js';
import {acquireKrxClaimLock} from './krx-scan-lock.js';
import {buildKrxTriageScreen} from './krx-triage.js';

const digest=raw=>createHash('sha256').update(raw).digest('hex');
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const slotFor=stamp=>Math.floor(Date.parse(stamp)/krxBarMs);
const dateFor=stamp=>seoulDay(new Date(stamp));
const empty=reason=>({mode:'observe',reason,symbols:[]});
const records=async folder=>(await readdir(folder).catch(error=>{
  if (error.code==='ENOENT') return [];
  throw error;
})).filter(file=>/^\d+(?:-\d+)?\.json$/.test(file));
const inSlot=(file,slot)=>file===slot+'.json'||file.startsWith(slot+'-');
// This is a second guard, distinct from per-slot manual+auto claim limits
// and the 4.5% conservative cap against weekly allowance.
const automaticDayCaps=Object.freeze({full:krxBudgetCaps.full,urgent:krxBudgetCaps.urgent});
const automaticCounts=claims=>Object.fromEntries(['full','urgent'].map(role=>
  [role,claims.filter(item=>item.automatic===true&&item.role===role).length]));
const autoDayCapReason=role=>'KST 거래일 자동 '+(role==='urgent'?'긴급':'일반')+' 검토 '+automaticDayCaps[role]+'회 상한에 도달했습니다.';

export const urgentStartWindowMs=5*60000;
const managedUrgency=item=>item.role==='urgent'&&!item.automatic&&item.manualUrgency?.version===1;
const consumesUrgentSignal=item=>!managedUrgency(item)||Number.isFinite(Date.parse(item.manualUrgency.startedAt));
const holdsUrgentSignal=(item,now)=>consumesUrgentSignal(item)||+now<Date.parse(item.manualUrgency.startBy);

// Observation alone or a denied claim must never consume an urgent event.
function selectedSignals(keys,symbols) {
  const allowed=new Set(symbols);
  return [...new Set((Array.isArray(keys)?keys:[]).filter(key=>
    typeof key==='string' && key.length<=1024 && allowed.has(key.slice(0,6)) &&
    /^.{6}:(?:price|headline|article):.+/.test(key)))].slice(0,200);
}
function exclusionKeys(keys,roleSlot=false) {
  return keys.flatMap(key=>{
    const type=key.slice(7);
    return roleSlot&&!type.startsWith('price:')?[key,type]:[key];
  });
}

export async function claimedKrxSignals(folder,day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('거래일 형식 오류');
  const path=join(folder,day,'claims');
  const claims=await Promise.all((await records(path)).map(file=>read(join(path,file))));
  return new Set(claims.filter(c=>c.role==='urgent'&&consumesUrgentSignal(c)).flatMap(c=>
    selectedSignals(c.signalKeys,Array.isArray(c.symbols)?c.symbols:[])));
}

async function readBudgetContext(folder,day,existing) {
  const usage=await read(join(folder,day+'-usage.json')).catch(error=>{
    if (error.code==='ENOENT') return null;
    throw error;
  });
  const totalReservations=existing.reduce((sum,item)=>sum+(Number.isInteger(item.reserveBps)&&item.reserveBps>0
    ?item.reserveBps:item.automatic?(item.role==='urgent'?dailyUsage.urgent:dailyUsage.full)
    :(item.role==='urgent'?dailyUsage.manualUrgent:dailyUsage.manualFull)),0);
  const reservedBps=Math.max(totalReservations,...existing.map(item=>Number.isFinite(item.protectedUsedBps)?item.protectedUsedBps:0));
  const lastClaimAt=existing.map(item=>item.claimedAt).filter(Boolean).sort().at(-1)??null;
  const claims={full:existing.filter(item=>item.role==='full').length,urgent:existing.filter(item=>item.role==='urgent').length};
  const protectedUrgentBps=claims.urgent?0:dailyUsage.urgent;
  return {usage,reservedBps,lastClaimAt,claims,protectedUrgentBps};
}

export async function readKrxBudgetStatus(folder,now=new Date()) {
  const day=seoulDay(now), dir=join(folder,day,'claims');
  const files=await records(dir);
  const existing=await Promise.all(files.map(file=>read(join(dir,file))));
  const context=await readBudgetContext(folder,day,existing);
  const {usage,claims,reservedBps,protectedUrgentBps}=context;
  const latestSlot=slotFor(now.toISOString());
  const manualUrgentReservations=(await Promise.all(existing.map(async(claim,i)=>{
    if (!managedUrgency(claim)) return null;
    const claimId=files[i].slice(0,-5);
    let state=consumesUrgentSignal(claim)?'started':holdsUrgentSignal(claim,now)?'reserved':'expired';
    const stamp=Date.parse(claim.checkedAt);
    if (state==='started'&&Number.isFinite(stamp)) {
      const archive=new Date(stamp).toISOString().replaceAll(':','-')+'.claim-'+claimId+'.json';
      const saved=await read(join(folder,'decisions',archive)).catch(()=>null);
      if (saved?.claimId===claimId&&saved.packetHash===claim.packetHash&&saved.result?.checkedAt===claim.checkedAt) state='recorded';
    }
    return {claimId,state,...claim.manualUrgency};
  }))).filter(Boolean);
  const slotClaims=Object.fromEntries(['full','urgent'].map(role=>
    [role,existing.filter(item=>item.slot===latestSlot&&item.role===role).length]));
  const stopped=await access(join(folder,day+'-auto-stop.json')).then(()=>true,error=>{
    if (error.code==='ENOENT') return false;
    throw error;
  });
  const state=budgetTier(usage,now,context);
  const operator=await getOperatorCommand(folder,now);
  return {mode:'budget',day,...state,...(stopped?{tier:'observe',reason:'이 거래일 Claude 자동 실행이 중지됐습니다.'}:{}),
    ...(operator.mode==='observe-only'?{tier:'observe',reason:operator.reason}:
      operator.mode==='urgent-only'&&!stopped&&['normal','reduced'].includes(state.tier)?{tier:'urgent',reason:operator.reason}:{}),
    fableStage:stopped||operator.mode==='observe-only'?{allowed:false,state:'blocked-by-global-guard'}:state.fableStage,
    operator:publicCommand(operator),stopped,automaticCompletionMarker:await readKrxAutomaticCompletionMarker(folder,now),claims,automaticClaims:automaticCounts(existing),automaticDayCaps,manualUrgentReservations,slot:latestSlot,slotClaims,slotCaps:krxSlotCaps,reservedBps,protectedUrgentBps,usageAt:usage?.checkedAt??null};
}

export async function matchesInstalledHoldings(folder,packet) {
  const source=packet.portfolioBaseline?.source;
  let current;
  try {current=await read(join(folder,'positions.json'));}
  catch (error) {if (error.code==='ENOENT') return source==='paper'; throw error;}
  if (source!=='configured'||!validKrxPositions(current)) return false;
  const held=Object.keys(current).filter(symbol=>current[symbol]>0);
  const expected=packet.portfolioBaseline?.symbols;
  return Array.isArray(expected)&&held.length===expected.length&&held.every(s=>expected.includes(s))&&
    packet.draft.rows.every(row=>row.currentBps===(Object.hasOwn(current,row.symbol)?current[row.symbol]:0));
}

const activeAuto=dayDir=>join(dayDir,'.automatic-follow-through');
// Snapshot only. The day marker is neither a heartbeat nor proof of dispatch/termination.
// Never inspect its contents, enumerate receipts, or clear an uncertain reservation here.
export async function readKrxAutomaticCompletionMarker(folder,now=new Date()) {
  try {
    const dayDir=join(folder,seoulDay(now)),claims=join(dayDir,'claims');
    for(const path of [folder,dayDir,claims,activeAuto(claims)]) {
      if(!(await lstat(path)).isDirectory())return 'unreadable';
    }
    return 'completion-unverified';
  }catch(error){return error.code==='ENOENT'?'absent':'unreadable';}
}
const unverifiedAutomaticReason='같은 거래일의 예약 자동 검토가 실행 중인지 종료됐는지 확인할 수 없어 추가 모델 호출을 보류합니다.';
function trackedAutomatic(folder,claim) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(claim.executionDay) || !Number.isSafeInteger(claim.slot) ||
      !inSlot(claim.executionRecord??'',claim.slot) || !/^\d+-\d+\.json$/.test(claim.executionRecord)) {
    throw Error('자동 검토 예약 형식 오류');
  }
  const dir=join(folder,claim.executionDay,'claims');
  return {dir,record:join(dir,claim.executionRecord)};
}
function ownsAutomatic(record,claim) {
  return record.automatic===true&&record.slot===claim.slot&&record.role===claim.role&&
    record.packetHash===claim.packetHash&&record.claimedAt===claim.claimedAt&&record.reserveBps===claim.reserveBps;
}

export async function recheckKrxAutomaticReservation(folder,claim,clock) {
  const {dir,record}=trackedAutomatic(folder,claim);
  const names=await records(dir);
  if (!names.includes(claim.executionRecord) || !ownsAutomatic(await read(record),claim)) {
    return empty('자동 검토 예약을 다시 확인하지 못했습니다.');
  }
  const prior=await Promise.all(names.filter(name=>name!==claim.executionRecord).map(name=>read(join(dir,name))));
  if(automaticCounts(prior)[claim.role]>=automaticDayCaps[claim.role])return empty(autoDayCapReason(claim.role));

  // The tracked claim already reserves this call. Exclude only its own record when checking the
  // live usage meter, so it cannot require a meter reading after an invocation that never began.
  const context=await readBudgetContext(folder,claim.executionDay,prior);
  const now=clock();
  if (seoulDay(now)!==claim.executionDay || slotFor(now.toISOString())!==claim.slot) {
    return empty('현재 슬롯이 바뀌어 새 한국장 점검이 필요합니다.');
  }
  const state=budgetTier(context.usage,now,context);
  if (state.tier==='observe'||(claim.role==='full'&&!['normal','reduced'].includes(state.tier))) {
    return empty(state.reason);
  }
  const later=claim.role==='full'?claim.futureCompactBps+context.protectedUrgentBps:0;
  if (claim.reserveBps+later>state.roomBps) {
    return empty('최신 사용률에서 뒤 구간 또는 긴급 예산이 부족해 모델을 부르지 않습니다.');
  }
  // A higher meter baseline needs a fresh durable reservation rather than leaving an outdated
  // protected-used total for later claims when the rounded weekly meter does not move again.
  if (state.usedBps>claim.usedBps) {
    return empty('인증 중 기록된 사용량이 증가했습니다. 최신 사용률로 검토권을 다시 확인하세요.');
  }
  return null;
}

export async function finishKrxAutomaticReservation(folder,claim,{invoked}) {
  const {dir,record}=trackedAutomatic(folder,claim);
  // A missing or mismatched receipt is not proof that this process owns the active lock.
  if (!ownsAutomatic(await read(record),claim)) throw Error('자동 검토 예약을 확인할 수 없습니다.');
  try {
    // Only reclaim a proven pre-invocation cancellation. Keep a failed or uncertain paid call
    // counted, along with its signal keys, even when a usable model response was never returned.
    if (!invoked) await rm(record);
  } finally {
    await rm(activeAuto(dir),{recursive:true,force:true});
  }
}

export async function claimKrxBudget(folder,raw,role,now=new Date(),{automatic=false,trackExecution=false,requireFable=false}={}) {
  const packet=JSON.parse(raw), stamp=packet.draft?.checkedAt, age=now-Date.parse(stamp);
  if (packet.draft?.market!=='KRX' || packet.reviewPolicy!==krxReviewPolicy || packet.budgetPolicy!==krxBudgetId
      || !(age>=0 && age<krxBarMs) || dateFor(stamp)!==seoulDay(now) || slotFor(stamp)!==slotFor(now.toISOString())) throw Error('현재 슬롯에서 새 한국장 점검을 먼저 실행하세요.');
  if (!['full','urgent'].includes(role)) return empty('절약 모드에서는 부가 전략·심리 호출을 실행하지 않습니다.');
  const day=seoulDay(now);
  const slot=slotFor(stamp);
  const dayDir=join(folder,day,'claims');
  await mkdir(dayDir,{recursive:true,mode:0o700});
  const release=await acquireKrxClaimLock(dayDir);
  if(!release)return empty('다른 검토권을 기록 중입니다.');
  try {
    const inFlight=await access(activeAuto(dayDir)).then(()=>true,error=>{
      if(error.code==='ENOENT') return false;
      throw error;
    });
    if(inFlight) return empty(unverifiedAutomaticReason);
    const files=await records(dayDir);
    const existing=await Promise.all(files.map(file=>read(join(dayDir,file))));
    const slotClaims=existing.filter((item,index)=>item.slot===slot||inSlot(files[index],slot));
    if (slotClaims.filter(claim=>claim.role===role).length>=krxSlotCaps[role]) return empty('이 경로의 30분 검토권 상한에 도달했습니다.');
    if (automatic && slotClaims.some(claim=>claim.automatic)) return empty('이 슬롯의 예약 자동 검토는 이미 실행했습니다.');
    if(automatic&&automaticCounts(existing)[role]>=automaticDayCaps[role])return empty(autoDayCapReason(role));

    const operator=await getOperatorCommand(folder,now);
    if(!commandAllows(operator,role)) return empty(operator.reason);
    const context=await readBudgetContext(folder,day,existing);
    // Expired unstarted urgent claims stop blocking the signal, not the usage/quota accounting.
    const liveSlot=slotClaims.filter(item=>holdsUrgentSignal(item,now));
    const excludedSymbols=new Set(liveSlot.flatMap(claim=>Array.isArray(claim.symbols)?claim.symbols:[]));
    if (role==='urgent') {
      const daySignals=new Set(existing.filter(item=>item.role==='urgent'&&consumesUrgentSignal(item)).flatMap(item=>selectedSignals(item.signalKeys,item.symbols??[])));
      const slotSignals=new Set(exclusionKeys(liveSlot.filter(item=>item.role==='urgent').flatMap(
        item=>selectedSignals(item.signalKeys,item.symbols??[])),true));
      for (const row of packet.draft.rows) {
        if (selectedSignals(packet.eventKeys,[row.symbol]).some(key=>daySignals.has(key)||
          exclusionKeys([key],true).some(x=>slotSignals.has(x)))) excludedSymbols.add(row.symbol);
      }
    }
    const plan=budgetPlan(packet,context.usage,now,role,{...context,automatic,excludedSymbols,requireFable});
    if (!plan.symbols.length) return {...empty(plan.reason),
      usedBps:plan.usedBps,roomBps:plan.roomBps,dailyCapBps:plan.dailyCapBps,
      futureCompactBps:plan.futureCompactBps,protectedUrgentBps:plan.protectedUrgentBps};
    if (!await matchesInstalledHoldings(folder,packet)) return empty('점검 이후 보유 목록 또는 비중이 바뀌어 다시 확인해야 합니다.');
    const manualTriage=role==='full'&&!automatic;
    const screening=manualTriage?buildKrxTriageScreen(packet,plan.symbols,context.usage,now):null;
    if(manualTriage&&!screening) return empty('최신 보유 전체·후보 심사 자료가 필요합니다.');
    if(screening?.evidenceReadyDebates===0) {
      // A checked shortlist without independent paper-change proof does not reserve model budget.
      return {...empty('동결한 가격과 해당 종목의 공식 공시가 함께 있는 후보가 없어 일반 변경 검토를 열지 않습니다.'),
        maxDebates:0,evidenceReadyDebates:0};
    }
    const claim={role,automatic,slot,checkedAt:stamp,claimedAt:now.toISOString(),packetHash:digest(raw),symbols:plan.symbols,
      profile:plan.profile,reserveBps:plan.reserveBps,usedBps:plan.usedBps,protectedUsedBps:plan.usedBps+plan.reserveBps,roomBps:plan.roomBps-plan.reserveBps,
      futureCompactBps:plan.futureCompactBps,protectedUrgentBps:plan.protectedUrgentBps,
      signalKeys:role==='urgent'?selectedSignals(packet.eventKeys,plan.symbols):[],
      ...(role==='urgent'&&!automatic?{manualUrgency:{version:1,
        startBy:new Date(Math.min(+now+urgentStartWindowMs,(slot+1)*krxBarMs)).toISOString(),startedAt:null}}:{}),
      maxDebates:screening?.evidenceReadyDebates??0};
    let ordinal=1;
    while(files.includes(slot+'-'+ordinal+'.json')) ordinal++;
    const target=join(dayDir,slot+'-'+ordinal+'.json'), temp=target+'.'+randomUUID()+'.tmp';
    const executionTracked=automatic&&trackExecution;
    if (executionTracked) await mkdir(activeAuto(dayDir));
    let committed=false;
    try {
      await writeFile(temp,JSON.stringify(claim)+'\n',{mode:0o600,flag:'wx'});
      await rename(temp,target);
      committed=true;
    } finally {
      try { await rm(temp,{force:true}); }
      finally {
        if (executionTracked&&!committed) await rm(activeAuto(dayDir),{recursive:true,force:true});
      }
    }
    const {signalKeys,...receipt}=claim;
    if(screening) receipt.screening={...screening,maxDebates:claim.maxDebates};
    return {mode:'claimed',...receipt,claimId:slot+'-'+ordinal,fableStage:plan.fableStage,...(executionTracked?{executionTracked,executionDay:day,executionRecord:slot+'-'+ordinal+'.json'}:{}),
      ...(!automatic&&operator.note?{operatorMemo:operator.note}:{})};
  } finally { release(); }
}

export async function startKrxManualUrgent(folder,raw,claimId,now=new Date()) {
  const packet=JSON.parse(raw), stamp=packet.draft?.checkedAt, slot=slotFor(stamp), day=seoulDay(now);
  if (!/^\d+-\d{1,3}$/.test(claimId??'') || !inSlot(claimId+'.json',slot) || !stamp ||
      dateFor(stamp)!==day || slotFor(now.toISOString())!==slot ||
      packet.draft?.market!=='KRX' || packet.reviewPolicy!==krxReviewPolicy || packet.budgetPolicy!==krxBudgetId) {
    throw Error('현재 슬롯의 긴급 검토권과 원본 점검 파일이 필요합니다.');
  }
  const dir=join(folder,day,'claims'), name=claimId+'.json', file=join(dir,name);
  // Keep start and reservation serialized. This does not resurrect an old claim.
  const exists=await access(dir).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  if(!exists)throw Error('현재 긴급 검토권 상태를 확인할 수 없습니다.');
  const release=await acquireKrxClaimLock(dir);
  if(!release)throw Error('현재 긴급 검토권 상태를 확인할 수 없습니다.');
  try {
    const files=await records(dir);
    if (!files.includes(name)) throw Error('현재 슬롯의 긴급 검토권을 찾을 수 없습니다.');
    const claim=await read(file);
    if (!managedUrgency(claim)||claim.checkedAt!==stamp||claim.packetHash!==digest(raw)||claim.slot!==slot) {
      throw Error('원본 점검에 연결된 수동 긴급 검토권이 필요합니다.');
    }
    if (consumesUrgentSignal(claim)) throw Error('이미 시작한 긴급 검토권은 다시 시작할 수 없습니다.');
    if (!(+now<Date.parse(claim.manualUrgency.startBy))) throw Error('시작 대기 시간이 끝났습니다. 새 검토권을 확보하세요.');
    const active=await access(activeAuto(dir)).then(()=>true,error=>{if(error.code==='ENOENT') return false;throw error;});
    if (active) throw Error(unverifiedAutomaticReason);
    const operator=await getOperatorCommand(folder,now);
    if (!commandAllows(operator,'urgent')) throw Error(operator.reason);
    const eligible=planKrxPortfolio(packet,now).urgent;
    if (!Array.isArray(claim.symbols)||claim.symbols.length!==1||
        !eligible.includes(claim.symbols[0])||!await matchesInstalledHoldings(folder,packet)) {
      throw Error('보유 또는 확인된 최신 긴급 시세가 달라져 검토를 시작할 수 없습니다.');
    }
    const prior=await Promise.all(files.filter(name=>name!==claimId+'.json').map(name=>read(join(dir,name))));
    const context=await readBudgetContext(folder,day,prior);
    const state=budgetTier(context.usage,now,context);
    if (state.tier==='observe'||!Number.isInteger(claim.reserveBps)||state.roomBps<claim.reserveBps) throw Error(state.reason);
    const updated={...claim,manualUrgency:{...claim.manualUrgency,startedAt:now.toISOString()}};
    const temp=file+'.'+randomUUID()+'.tmp';
    try {
      await writeFile(temp,JSON.stringify(updated)+'\n',{mode:0o600,flag:'wx'});
      await rename(temp,file);
    } finally {await rm(temp,{force:true});}
    return {mode:'started',claimId,symbols:claim.symbols,startedAt:updated.manualUrgency.startedAt};
  } finally {release();}
}

export async function checkKrxBudgetClaim(folder,raw,result,now=new Date(result.checkedAt)) {
  const changed=result.rows.filter(row=>Object.hasOwn(row,'targetBps') && row.targetBps!==row.currentBps);
  const debates=result.rows.filter(row=>row.route==='debate');
  const risks=result.rows.filter(row=>row.riskReview!=null);
  const stamp=result.checkedAt;
  const slot=slotFor(stamp),dir=join(folder,dateFor(stamp),'claims');
  const files=(await records(dir)).filter(file=>inSlot(file,slot));
  const matching=await Promise.all(files.map(async file=>({...await read(join(dir,file)),claimId:file.slice(0,-5)})));
  const claims=matching.filter(item=>item.checkedAt===stamp&&item.packetHash===digest(raw));
  if (!claims.length) throw Error('이 점검의 구독 검토권을 먼저 확보하세요.');
  const alternatives=result.rows.filter(row=>Object.hasOwn(row,'auditAlternative'));
  const reviewed=[...changed,...debates,...risks,...alternatives];
  const bound=claims.filter(item=>!item.automatic&&Array.isArray(item.symbols)&&
    (!Object.hasOwn(result,'claimId')||item.claimId===result.claimId)&&reviewed.every(row=>item.symbols.includes(row.symbol)));
  const started=bound.filter(item=>!managedUrgency(item)||consumesUrgentSignal(item));
  if(started.length>1) throw Error('여러 검토권 중 결과에 해당하는 claimId를 명시하세요.');
  const [claim]=started;
  if (!claim&&bound.length) throw Error('수동 긴급 검토권을 먼저 시작해야 판정을 저장할 수 있습니다.');
  if (!claim&&claims.every(item=>item.automatic)) throw Error('자동 분석은 관찰 전용이며 비중 변경이나 배심 기록을 승인하지 않습니다.');
  if (!claim) throw Error('각 결과는 한 검토권에 속해야 하며 지정 종목과 토론 수를 벗어날 수 없습니다.');
  if (!['full','urgent'].includes(claim.role)||!Number.isInteger(claim.maxDebates)||claim.maxDebates<0) throw Error('검토권 경로 형식 오류');
  const packet=JSON.parse(raw),routing=planKrxPortfolio(packet,now);
  if (!routing.sweep.complete || !await matchesInstalledHoldings(folder,packet)) {
    throw Error('전체 보유 목록과 최신 자료를 다시 확인하세요.');
  }
  if (changed.length && routing.sweep.source!=='configured') throw Error('참고 바스켓은 관찰 전용이며 비중을 바꾸지 않습니다.');
  const ordinary=claim.role==='full',allowed=new Set(ordinary?routing.debate:routing.urgent);
  if (changed.length && routing.sweep.allCash && !ordinary) {
    throw Error('현금 100%에서 첫 모의 편입은 일반 수동 검토에서만 승인합니다.');
  }
  if (debates.length>Math.min(krxBudgetCaps.maxDebates,claim.maxDebates) ||
      [...changed,...debates,...risks].some(row=>!claim.symbols.includes(row.symbol) || !allowed.has(row.symbol) ||
        (ordinary?row.route!=='debate':row.route!=='urgent')) ||
      !ordinary && debates.length || ordinary && risks.length) {
    throw Error('구독 검토권에서 정한 종목·경로 또는 토론 수를 벗어났습니다.');
  }
  validateAuditAlternatives(result,packet,claim);
  return {claimId:claim.claimId,packetHash:claim.packetHash,claimedSymbols:claim.symbols};
}
