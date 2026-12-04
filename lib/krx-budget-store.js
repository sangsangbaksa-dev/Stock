import {createHash} from 'node:crypto';
import {mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {seoulDay} from './krx-universe.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {budgetPlan,dailyUsage,krxBudgetCaps,krxBudgetId} from '../public/krx-budget.js';

const digest=raw=>createHash('sha256').update(raw).digest('hex');
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const slotFor=stamp=>Math.floor(Date.parse(stamp)/krxBarMs);
const dateFor=stamp=>seoulDay(new Date(stamp));
const empty=reason=>({mode:'observe',reason,symbols:[]});
const records=async folder=>(await readdir(folder).catch(error=>{
  if (error.code==='ENOENT') return [];
  throw error;
})).filter(file=>/^\d+\.json$/.test(file));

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
    const usage=await read(join(folder,day+'-usage.json')).catch(error=>{
      if (error.code==='ENOENT') return null;
      throw error;
    });
    const totalReservations=existing.reduce((sum,item)=>sum+(Number.isInteger(item.reserveBps)&&item.reserveBps>0
      ?item.reserveBps:item.automatic?(item.role==='urgent'?dailyUsage.urgent:dailyUsage.full)
      :(item.role==='urgent'?dailyUsage.manualUrgent:dailyUsage.manualFull)),0);
    const reservedBps=Math.max(totalReservations,...existing.map(item=>Number.isFinite(item.protectedUsedBps)?item.protectedUsedBps:0));
    const lastClaimAt=existing.map(item=>item.claimedAt).filter(Boolean).sort().at(-1)??null;
    const plan=budgetPlan(packet,usage,now,role,{automatic,reservedBps,lastClaimAt});
    if (!plan.symbols.length) return {...empty(plan.tier==='observe'||plan.tier==='urgent'||plan.tier==='reduced'
      ? plan.reason : '검토 가능 종목이 없거나 긴급 검토를 위한 사용량을 남겨야 합니다.'),
      usedBps:plan.usedBps,roomBps:plan.roomBps,dailyCapBps:plan.dailyCapBps};
    const claim={role,automatic,slot,checkedAt:stamp,claimedAt:now.toISOString(),packetHash:digest(raw),symbols:plan.symbols,
      profile:plan.profile,reserveBps:plan.reserveBps,usedBps:plan.usedBps,protectedUsedBps:plan.usedBps+plan.reserveBps,roomBps:plan.roomBps-plan.reserveBps,
      maxDebates:role==='full'?krxBudgetCaps.maxDebates:0};
    await writeFile(join(dayDir,slot+'.json'),JSON.stringify(claim)+'\n',{mode:0o600,flag:'wx'});
    return {mode:'claimed',...claim};
  } finally { await rm(lock,{recursive:true,force:true}); }
}

export async function checkKrxBudgetClaim(folder,raw,result) {
  const changed=result.rows.filter(row=>Object.hasOwn(row,'targetBps') && row.targetBps!==row.currentBps);
  const debates=result.rows.filter(row=>row.route==='debate');
  if (!changed.length && !debates.length) return;
  const stamp=result.checkedAt;
  const claim=await read(join(folder,dateFor(stamp),'claims',slotFor(stamp)+'.json')).catch(error=>{
    if (error.code==='ENOENT') return null;
    throw error;
  });
  if (!claim || claim.checkedAt!==stamp || claim.packetHash!==digest(raw)) throw Error('이 점검의 구독 검토권을 먼저 확보하세요.');
  if (claim.automatic) throw Error('자동 분석은 관찰 전용이며 비중 변경이나 배심 기록을 승인하지 않습니다.');
  if (debates.length>claim.maxDebates || [...changed,...debates].some(row=>!claim.symbols.includes(row.symbol) ||
    claim.role==='urgent' && row.route!=='urgent')) throw Error('구독 검토권에서 정한 종목 또는 토론 수를 벗어났습니다.');
}
