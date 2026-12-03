import {link,mkdir,readFile,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

export async function recordDecision(folder,result,now=new Date()) {
  await mkdir(folder,{recursive:true,mode:0o700});
  const file=join(folder,new Date(result.checkedAt).toISOString().replaceAll(':','-')+'.json');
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
  const first=quotes.find(q=>q.localDate===sessions[0]),last=quotes.find(q=>q.localDate===sessions[n-1]);
  if (![first?.openPrice,last?.closePrice,first?.accumulatedTradingVolume,last?.accumulatedTradingVolume].every(x=>Number.isFinite(x)&&x>0)) return {state:'missing'};
  const delta=row.targetBps-row.currentBps;
  const netBps=Math.sign(delta)*(last.closePrice/first.openPrice-1)*10000-row.tradeCase.roundTripCostBps;
  return {state:'scored',entry:sessions[0],exit:sessions[n-1],netBps,portfolioBps:netBps*Math.abs(delta)/10000};
}
