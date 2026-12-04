import {link,mkdir,readFile,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {assertApprovedRiskTarget} from '../public/krx-result.js';
import {time} from '../public/comparison.js';
import {krxBarMs} from '../public/trade-case.js';

export function assertFreshDecision(result,now) {
  if (result.observationOnly===true || result.engine==='local-rules' || result.ruleBased===true) {
    throw Error('관찰 전용 결과는 수동 판정 원장에 기록할 수 없습니다.');
  }
  const nowAt=now.getTime(), checked=time(result.checkedAt);
  if (!(nowAt>=checked && nowAt-checked<krxBarMs)) throw Error('지난 회차 또는 미래 점검은 새 판정으로 기록할 수 없습니다.');
  for (const row of result.rows) {
    if (!Object.hasOwn(row,'targetBps') || row.targetBps===row.currentBps) continue;
    if (row.route==='urgent') assertApprovedRiskTarget(row);
    const quote=time(row.quoteAt);
    if (!(nowAt>=quote && nowAt-quote<krxBarMs)) throw Error('기록 시점에 30분 이상 지난 시세는 다시 점검하세요.');
  }
}

export async function recordDecision(folder,result,now=new Date(),{freshOnly=false,beforeRecord}={}) {
  await mkdir(folder,{recursive:true,mode:0o700});
  const file=join(folder,new Date(result.checkedAt).toISOString().replaceAll(':','-')+'.json');
  if (freshOnly) {
    try {
      const prior=JSON.parse(await readFile(file,'utf8'));
      if (JSON.stringify(prior.result)!==JSON.stringify(result)) throw Error('이 회차에는 이미 다른 판정이 기록되어 있습니다.');
      return file;
    } catch (error) { if (error.code!=='ENOENT') throw error; }
    assertFreshDecision(result,now);
    if (beforeRecord) await beforeRecord();
  }
  const temp=file+'.'+randomUUID()+'.tmp';
  const record={recordedAt:now.toISOString(),result};
  try {
    await writeFile(temp,JSON.stringify(record),{mode:0o600});
    try { await link(temp,file); }
    catch(e) {
      if (e.code!=='EEXIST') throw e;
      const prior=JSON.parse(await readFile(file,'utf8'));
      if (JSON.stringify(prior.result)!==JSON.stringify(result)) throw Error('이 회차에는 이미 다른 판정이 기록되어 있습니다.');
    }
  } finally { await unlink(temp).catch(e=>{if(e.code!=='ENOENT') throw e;}); }
  return file;
}

export function scoreDecision(row,sessions,quotes) {
  const n=row.tradeCase.horizonSessions;
  if (sessions.length<n) return {state:'pending'};
  const unique=day=>{
    const rows=quotes.filter(q=>q.localDate===day);
    return rows.length===1?rows[0]:null;
  };
  const first=unique(sessions[0]),last=unique(sessions[n-1]);
  if (![first?.openPrice,last?.closePrice,first?.accumulatedTradingVolume,last?.accumulatedTradingVolume].every(x=>Number.isFinite(x)&&x>0)) return {state:'missing'};
  const delta=row.targetBps-row.currentBps;
  const netBps=Math.sign(delta)*(last.closePrice/first.openPrice-1)*10000-row.tradeCase.roundTripCostBps;
  return {state:'scored',entry:sessions[0],exit:sessions[n-1],netBps,portfolioBps:netBps*Math.abs(delta)/10000};
}
