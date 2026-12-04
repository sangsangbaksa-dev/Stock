import {createHash,randomUUID} from 'node:crypto';
import {access,mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {getOperatorCommand,commandAllows,publicCommand} from './krx-operator-command.js';
import {seoulDay} from './krx-universe.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {budgetPlan,budgetTier,dailyUsage,krxBudgetCaps,krxBudgetId} from '../public/krx-budget.js';
import {planKrxPortfolio} from '../public/krx-sweep.js';

const digest=raw=>createHash('sha256').update(raw).digest('hex');
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const slotFor=stamp=>Math.floor(Date.parse(stamp)/krxBarMs);
const dateFor=stamp=>seoulDay(new Date(stamp));
const empty=reason=>({mode:'observe',reason,symbols:[]});
const records=async folder=>(await readdir(folder).catch(error=>{
  if (error.code==='ENOENT') return [];
  throw error;
})).filter(file=>/^\d+\.json$/.test(file));

// Observation alone or a denied claim must never consume an urgent event.
function selectedSignals(keys,symbols) {
  const allowed=new Set(symbols);
  return [...new Set((Array.isArray(keys)?keys:[]).filter(key=>
    typeof key==='string' && key.length<=1024 && allowed.has(key.slice(0,6)) &&
    /^.{6}:(?:price|headline|article):.+/.test(key)))].slice(0,200);
}
export async function claimedKrxSignals(folder,day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('거래일 형식 오류');
  const path=join(folder,day,'claims');
  const claims=await Promise.all((await records(path)).map(file=>read(join(path,file))));
  return new Set(claims.filter(c=>c.role==='urgent').flatMap(c=>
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
  const existing=await Promise.all((await records(dir)).map(file=>read(join(dir,file))));
  const context=await readBudgetContext(folder,day,existing);
  const {usage,claims,reservedBps,protectedUrgentBps}=context;
  const stopped=await access(join(folder,day+'-auto-stop.json')).then(()=>true,error=>{
    if (error.code==='ENOENT') return false;
    throw error;
  });
  const state=budgetTier(usage,now,context);
  const operator=await getOperatorCommand(folder,now);
  return {mode:'budget',day,...state,...(stopped?{tier:'observe',reason:'이 거래일 Claude 자동 실행이 중지됐습니다.'}:{}),
    ...(operator.mode==='observe-only'?{tier:'observe',reason:operator.reason}:
      operator.mode==='urgent-only'&&!stopped&&['normal','reduced'].includes(state.tier)?{tier:'urgent',reason:operator.reason}:{}),
    operator:publicCommand(operator),stopped,claims,reservedBps,protectedUrgentBps,usageAt:usage?.checkedAt??null};
}

export async function matchesInstalledHoldings(folder,packet) {
  const current=await read(join(folder,'positions.json')).catch(error=>{
    if (error.code==='ENOENT') return null;
    throw error;
  });
  const source=packet.portfolioBaseline?.source;
  if (current===null) return source==='paper';
  if (typeof current!=='object'||Array.isArray(current)||
      Object.values(current).some(bps=>!Number.isInteger(bps)||bps<0||bps>10000)) return false;
  const held=Object.keys(current).filter(symbol=>current[symbol]>0);
  const expected=packet.portfolioBaseline?.symbols;
  if (source==='paper') return !held.length;
  return source==='configured'&&Array.isArray(expected)&&held.length===expected.length&&held.every(s=>expected.includes(s))&&
    packet.draft.rows.every(row=>row.currentBps===(current[row.symbol]??0));
}

export async function claimKrxBudget(folder,raw,role,now=new Date(),{automatic=false}={}) {
  const packet=JSON.parse(raw), stamp=packet.draft?.checkedAt, age=now-Date.parse(stamp);
  if (packet.draft?.market!=='KRX' || packet.reviewPolicy!==krxReviewPolicy || packet.budgetPolicy!==krxBudgetId
      || !(age>=0 && age<krxBarMs) || dateFor(stamp)!==seoulDay(now) || slotFor(stamp)!==slotFor(now.toISOString())) throw Error('현재 슬롯에서 새 한국장 점검을 먼저 실행하세요.');
  if (!['full','urgent'].includes(role)) return empty('절약 모드에서는 부가 전략·심리 호출을 실행하지 않습니다.');
  const day=seoulDay(now);
  const slot=slotFor(stamp);
  const dayDir=join(folder,day,'claims');
  await mkdir(dayDir,{recursive:true,mode:0o700});
  const lock=join(dayDir,'.claiming');
  try { await mkdir(lock); }
  catch (error) { if (error.code==='EEXIST') return empty('다른 검토권을 기록 중입니다.'); throw error; }
  try {
    const files=await records(dayDir);
    if (files.includes(slot+'.json')) return empty('이 슬롯은 이미 검토권을 썼습니다.');
    const existing=await Promise.all(files.map(file=>read(join(dayDir,file))));
    if (existing.filter(claim=>claim.role===role).length>=krxBudgetCaps[role]) return empty('이 역할의 오늘 검토권을 모두 썼습니다.');
    const operator=await getOperatorCommand(folder,now);
    if(!commandAllows(operator,role)) return empty(operator.reason);
    const context=await readBudgetContext(folder,day,existing);
    const plan=budgetPlan(packet,context.usage,now,role,{...context,automatic});
    if (!plan.symbols.length) return {...empty(plan.reason),
      usedBps:plan.usedBps,roomBps:plan.roomBps,dailyCapBps:plan.dailyCapBps,
      futureCompactBps:plan.futureCompactBps,protectedUrgentBps:plan.protectedUrgentBps};
    if (!await matchesInstalledHoldings(folder,packet)) return empty('점검 이후 보유 목록 또는 비중이 바뀌어 다시 확인해야 합니다.');
    const claim={role,automatic,slot,checkedAt:stamp,claimedAt:now.toISOString(),packetHash:digest(raw),symbols:plan.symbols,
      profile:plan.profile,reserveBps:plan.reserveBps,usedBps:plan.usedBps,protectedUsedBps:plan.usedBps+plan.reserveBps,roomBps:plan.roomBps-plan.reserveBps,
      futureCompactBps:plan.futureCompactBps,protectedUrgentBps:plan.protectedUrgentBps,
      signalKeys:role==='urgent'?selectedSignals(packet.eventKeys,plan.symbols):[],
      maxDebates:role==='full'&&!automatic?Math.min(krxBudgetCaps.maxDebates,plan.symbols.length):0};
    const target=join(dayDir,slot+'.json'), temp=target+'.'+randomUUID()+'.tmp';
    try {
      await writeFile(temp,JSON.stringify(claim)+'\n',{mode:0o600,flag:'wx'});
      await rename(temp,target);
    } finally {await rm(temp,{force:true});}
    const {signalKeys,...receipt}=claim;
    return {mode:'claimed',...receipt,...(!automatic&&operator.note?{operatorMemo:operator.note}:{})};
  } finally { await rm(lock,{recursive:true,force:true}); }
}

export async function checkKrxBudgetClaim(folder,raw,result,now=new Date(result.checkedAt)) {
  const changed=result.rows.filter(row=>Object.hasOwn(row,'targetBps') && row.targetBps!==row.currentBps);
  const debates=result.rows.filter(row=>row.route==='debate');
  const risks=result.rows.filter(row=>row.riskReview!=null);
  if (!changed.length && !debates.length && !risks.length) return;
  const stamp=result.checkedAt;
  const claim=await read(join(folder,dateFor(stamp),'claims',slotFor(stamp)+'.json')).catch(error=>{
    if (error.code==='ENOENT') return null;
    throw error;
  });
  if (!claim || claim.checkedAt!==stamp || claim.packetHash!==digest(raw)) throw Error('이 점검의 구독 검토권을 먼저 확보하세요.');
  if (!['full','urgent'].includes(claim.role)||!Array.isArray(claim.symbols)||
      !Number.isInteger(claim.maxDebates)||claim.maxDebates<0) throw Error('검토권 경로 형식 오류');
  if (claim.automatic) throw Error('자동 분석은 관찰 전용이며 비중 변경이나 배심 기록을 승인하지 않습니다.');
  const packet=JSON.parse(raw),routing=planKrxPortfolio(packet,now);
  if (!routing.sweep.complete || !await matchesInstalledHoldings(folder,packet)) {
    throw Error('전체 보유 목록과 최신 자료를 다시 확인하세요.');
  }
  if (changed.length && routing.sweep.source!=='configured') throw Error('참고 바스켓은 관찰 전용이며 비중을 바꾸지 않습니다.');
  const ordinary=claim.role==='full',allowed=new Set(ordinary?routing.debate:routing.urgent);
  if (debates.length>Math.min(krxBudgetCaps.maxDebates,claim.maxDebates) ||
      [...changed,...debates,...risks].some(row=>!claim.symbols.includes(row.symbol) || !allowed.has(row.symbol) ||
        (ordinary?row.route!=='debate':row.route!=='urgent')) ||
      !ordinary && debates.length || ordinary && risks.length) {
    throw Error('구독 검토권에서 정한 종목·경로 또는 토론 수를 벗어났습니다.');
  }
}
