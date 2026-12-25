// 판단 기억과 연속 손실 안전 모드.
// kr:audit의 rounds만 읽는다. 채점(scored)된 판단만 세고, 대기·미채점은 성적에 넣지 않는다.
// 안전 모드는 표시와 권고다. 원장이나 검토권, kr:validate 판정을 바꾸지 않는다.

import {krxPaperTime,krxPaperDay} from './krx-paper-execution.js';
import {krxSymbol} from './krx-result.js';

export const STRIKE_LIMIT=3;
const finite=Number.isFinite;
const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const round1=value=>Math.round(value*10)/10;

// One imported audit sample is one checked instant plus one KRX symbol.
// Deduplicate equal records and quarantine conflicting evidence, rather than
// choosing whichever copy happens to arrive last.
export function normaliseAuditDecisions(rounds,{basis='nextSessionOpen',evidenceAsOf=null,now=Date.now()}={}) {
  if(!Array.isArray(rounds)) throw Error('kr:audit 결과의 rounds 배열이 필요합니다.');
  const asOf=evidenceAsOf==null?null:krxPaperTime(evidenceAsOf);
  const nowMs=Number(now);
  let invalid=!finite(nowMs)||asOf!==null&&(!finite(asOf)||asOf>nowMs)?1:0,duplicates=0;
  const selected=new Map(),conflicts=new Set();
  for(const round of rounds){
    if(!Array.isArray(round?.rows)){invalid++;continue;}
    const at=krxPaperTime(round.checkedAt),hasRecorded=Object.hasOwn(round,'recordedAt');
    const recordedAt=hasRecorded?krxPaperTime(round.recordedAt):null;
    for(const row of round.rows){
      const s=row?.[basis];
      if(!s)continue; // old exports may not contain this evaluation basis
      if(!finite(nowMs)||!finite(at)||at>nowMs||!krxSymbol(row.symbol)||!['change','hold','skip'].includes(row.decision)||
        !['scored','pending','unscored'].includes(s.state)||s.code==='conflicting-decision-records'||s.reason==='conflicting-decision-records'){invalid++;continue;}
      const checkedAt=new Date(at).toISOString(),key=checkedAt+':'+row.symbol;
      let record=null,timing=null;
      if(s.state==='scored'){
        // The initial scanner time is not the final archived decision time.
        // Canonical evidence must price strictly after the decision was recorded.
        if(hasRecorded&&(!finite(recordedAt)||recordedAt<at||recordedAt-at>=30*60*1000||recordedAt>nowMs||
          (asOf!==null&&(!finite(asOf)||recordedAt>asOf)))){invalid++;continue;}
        const decisionAt=hasRecorded?recordedAt:at,decisionDay=krxPaperDay(decisionAt);
        const timestamps=hasRecorded||s.entryAt!=null||s.exitAt!=null;
        const entryAt=timestamps?krxPaperTime(s.entryAt):null,exitAt=timestamps?krxPaperTime(s.exitAt):null;
        if(!finite(s.netBps)||!day(s.entryDay)||!day(s.exitDay)||s.exitDay<s.entryDay||s.entryDay<decisionDay||s.exitDay>krxPaperDay(nowMs)||
          (basis==='nextSessionOpen'&&s.entryDay<=decisionDay)||(basis==='afterDecision'&&s.entryDay!==decisionDay)||
          (asOf!==null&&(!finite(asOf)||s.exitDay>krxPaperDay(asOf)))||
          (timestamps&&(!finite(entryAt)||!finite(exitAt)||entryAt<=decisionAt||exitAt<entryAt||exitAt>nowMs||
            (asOf!==null&&exitAt>asOf)||krxPaperDay(entryAt)!==s.entryDay||krxPaperDay(exitAt)!==s.exitDay))){invalid++;continue;}
        record={symbol:row.symbol,decision:row.decision,checkedAt,entryDay:s.entryDay,exitDay:s.exitDay,netBps:s.netBps};
        timing=[hasRecorded?recordedAt:null,entryAt,exitAt];
      }
      const signature=JSON.stringify([row.decision,s.state,record,timing]);
      const prior=selected.get(key);
      if(prior){
        if(prior.signature!==signature){conflicts.add(key);}
        else duplicates++;
      } else selected.set(key,{signature,record});
    }
  }
  const list=[...selected.entries()].filter(([key,v])=>!conflicts.has(key)&&v.record).map(([,v])=>v.record);
  list.sort((a,b)=>a.exitDay.localeCompare(b.exitDay)||a.entryDay.localeCompare(b.entryDay)||a.symbol.localeCompare(b.symbol)||a.checkedAt.localeCompare(b.checkedAt));
  return {list,invalid,conflicts:conflicts.size,duplicates};
}
export function scoredDecisions(rounds,options){return normaliseAuditDecisions(rounds,options).list;}

// 마지막 채점들이 비용 차감 후 연달아 음수인 개수. 0bp는 손실로 세지 않지만 연속을 끊는다.
function trailingLosses(list) {
  let n=0;
  for(let i=list.length-1;i>=0&&list[i].netBps<0;i--) n++;
  return n;
}

export function threeStrike(rounds,{basis='nextSessionOpen',limit=STRIKE_LIMIT,...options}={}) {
  const {list,invalid,conflicts}=normaliseAuditDecisions(rounds,{basis,...options});
  const streak=invalid||conflicts?null:trailingLosses(list);
  const state=invalid||conflicts?'unreadable':!list.length?'no-data':streak>=limit?'safety':streak===limit-1?'watch':'normal';
  const advice={
    unreadable:'중복 판단의 결과가 충돌하거나 검증할 수 없는 감사 기록이 있습니다. 기록을 다시 확인하기 전 확대 검토를 보류합니다.',
    'no-data':'채점이 끝난 판단이 아직 없습니다. 평가 기간이 지나고 kr:audit에 시세 근거를 넣으면 계산됩니다.',
    safety:`비용 차감 후 ${streak}건 연속 손실입니다. 다음 변경안은 유지를 먼저 검토하고, 새 근거가 없으면 바꾸지 않습니다. 다음 채점 결과가 0bp 이상이면 풀립니다.`,
    watch:`비용 차감 후 ${streak}건 연속 손실입니다. 한 건 더 손실이면 안전 모드로 들어갑니다.`,
    normal:'연속 손실이 기준 아래입니다.',
  }[state];
  return {basis,limit,state,streak,scored:list.length,
    recent:list.slice(-limit-2).reverse(),advice,
    note:'NOFX 글의 "연속 3번 틀리면 안전 모드"를 비용 차감 후 판단 성적에 옮긴 권고입니다. 원장·검토권·kr:validate는 바꾸지 않습니다.'};
}

// 종목별로 지난 판단을 줄여 둔 기억. 손익 합이 나쁜 종목부터.
export function decisionMemory(rounds,{basis='nextSessionOpen',limit=STRIKE_LIMIT,...options}={}) {
  const bySymbol=new Map();
  for(const d of scoredDecisions(rounds,{basis,...options})) {
    if(!bySymbol.has(d.symbol)) bySymbol.set(d.symbol,[]);
    bySymbol.get(d.symbol).push(d);
  }
  const rows=[...bySymbol].map(([symbol,list])=>{
    const sum=list.reduce((a,d)=>a+d.netBps,0),changes=list.filter(d=>d.decision==='change');
    const losingChanges=changes.filter(d=>d.netBps<0).length,last=list.at(-1);
    const streak=trailingLosses(list);
    const lesson=streak>=limit?'이 종목에서만 연속 손실 '+streak+'건. 새 근거 없이는 유지.':
      losingChanges>=2&&losingChanges*2>changes.length?'변경이 손실로 끝난 적이 더 많음. 예상 이점 근거를 더 엄격히.':
      changes.length&&changes.every(d=>d.netBps>0)?'변경이 모두 비용을 넘음. 표본이 적으면 우연일 수 있음.':
      !changes.length&&sum<0?'유지가 대안보다 나빴음. 유지 이유도 다시 확인.':'';
    return {symbol,n:list.length,changes:changes.length,wins:list.filter(d=>d.netBps>0).length,
      losses:list.filter(d=>d.netBps<0).length,sumBps:round1(sum),meanBps:round1(sum/list.length),
      streak,last:{decision:last.decision,exitDay:last.exitDay,netBps:last.netBps},lesson};
  });
  return rows.sort((a,b)=>a.sumBps-b.sumBps||a.symbol.localeCompare(b.symbol));
}
