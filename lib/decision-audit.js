import {link,mkdir,readFile,readdir,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {assertApprovedRiskTarget,krxSymbol,validateKrxAllocation} from '../public/krx-result.js';
import {time} from '../public/comparison.js';
import {krxBarMs} from '../public/trade-case.js';
import {acquireKrxDecisionRoundLock} from './krx-scan-lock.js';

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

const claimKey=/^\d{1,15}(?:-[1-9]\d{0,2})?$/;
const changed=row=>Object.hasOwn(row,'targetBps')&&row.targetBps!==row.currentBps;
const decisionStamp=result=>new Date(result.checkedAt).toISOString().replaceAll(':','-');
const ledgerConflict=()=>Error('이 회차 검토권에 이미 다른 판정이 기록되어 있습니다.');

function combineRound(results,current) {
  const bySymbol=new Map(current.rows.map(row=>[row.symbol,row]));
  const target=new Map();
  for (const draft of [...results,current]) {
    const unique=new Set();
    for (const row of draft.rows) {
      const reference=bySymbol.get(row.symbol);
      if (unique.has(row.symbol)||!reference||
          ['currentBps','sector','sectorCode','sectorSource'].some(key=>reference[key]!==row[key])) {
        throw Error('같은 회차 검토권 간 기존 보유와 업종이 일치하지 않습니다.');
      }
      unique.add(row.symbol);
      if (changed(row)) {
        if (target.has(row.symbol)) throw Error('같은 종목에 중복된 회차 변경안을 저장할 수 없습니다.');
        target.set(row.symbol,row.targetBps);
      }
    }
    if (unique.size!==bySymbol.size) throw Error('같은 회차의 전체 보유 자료가 필요합니다.');
  }
  const combined=current.rows.map(({targetBps,...row})=>target.has(row.symbol)?{...row,targetBps:target.get(row.symbol)}:row);
  // Test every proposal together and the conservative subset where all increases apply but no cuts do.
  // Removing decreases maximizes holdings, symbol/industry exposure and cash use over all subsets.
  validateKrxAllocation(combined);
  validateKrxAllocation(combined.map(({targetBps,...row})=>targetBps>row.currentBps?{...row,targetBps}:row));
}

async function recordClaimDecision(folder,result,now,beforeRecord) {
  if (typeof beforeRecord!=='function') throw Error('원장 저장 전에 수동 검토권을 확인해야 합니다.');
  const stamp=decisionStamp(result), legacy=join(folder,stamp+'.json'), prefix=stamp+'.claim-';
  let release;
  try {release=await acquireKrxDecisionRoundLock(folder,stamp);}
  catch(error){
    if(error.message==='legacy-decision-round-lock')
      throw Error('이전 방식의 회차 잠금 폴더가 남아 있습니다. 이전 터미널의 종료 여부와 원장 파일을 확인하세요.');
    throw Error('같은 회차의 로컬 원장 잠금을 확인할 수 없습니다.');
  }
  if(!release)throw Error('같은 회차의 판정을 저장 중입니다. 잠시 후 다시 확인하세요.');
  try {
    const frozen=JSON.stringify(result);
    try {
      const prior=JSON.parse(await readFile(legacy,'utf8'));
      if (JSON.stringify(prior.result)!==frozen) throw ledgerConflict();
      return legacy;
    } catch(error) {if (error.code!=='ENOENT') throw error;}
    const entries=[];
    for (const name of (await readdir(folder)).filter(name=>name.startsWith(prefix)&&name.endsWith('.json')).sort()) {
      const file=join(folder,name), entry=JSON.parse(await readFile(file,'utf8'));
      if (!claimKey.test(entry?.claimId??'')||name!==prefix+entry.claimId+'.json'||
          !Array.isArray(entry.claimedSymbols)||!Array.isArray(entry.result?.rows)) throw Error('같은 회차의 기존 원장 형식을 확인하세요.');
      if (JSON.stringify(entry.result)===frozen) return file;
      entries.push(entry);
    }
    assertFreshDecision(result,now);
    const receipt=await beforeRecord();
    if (!claimKey.test(receipt?.claimId??'')||!/^[a-f0-9]{64}$/.test(receipt.packetHash??'')||
        !Array.isArray(receipt.claimedSymbols)||!receipt.claimedSymbols.length||
        !receipt.claimedSymbols.every(krxSymbol)||new Set(receipt.claimedSymbols).size!==receipt.claimedSymbols.length) {
      throw Error('원본 점검에 연결된 수동 검토권이 필요합니다.');
    }
    if (entries.some(entry=>entry.claimId===receipt.claimId)) throw ledgerConflict();
    if (entries.some(entry=>entry.packetHash!==receipt.packetHash||
        entry.claimedSymbols.some(symbol=>receipt.claimedSymbols.includes(symbol)))) {
      throw Error('같은 회차의 원본 점검 또는 검토 종목 범위가 겹치거나 다릅니다.');
    }
    combineRound(entries.map(entry=>entry.result),result);
    const file=join(folder,prefix+receipt.claimId+'.json');
    const temp=file+'.'+randomUUID()+'.tmp';
    try {
      await writeFile(temp,JSON.stringify({version:2,recordedAt:now.toISOString(),...receipt,result}),{mode:0o600,flag:'wx'});
      await link(temp,file);
    } finally {await unlink(temp).catch(error=>{if(error.code!=='ENOENT') throw error;});}
    return file;
  } finally {release();}
}

export async function recordDecision(folder,result,now=new Date(),{freshOnly=false,beforeRecord,claimScoped=false}={}) {
  await mkdir(folder,{recursive:true,mode:0o700});
  if (claimScoped) return recordClaimDecision(folder,result,now,beforeRecord);
  const file=join(folder,decisionStamp(result)+'.json');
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
