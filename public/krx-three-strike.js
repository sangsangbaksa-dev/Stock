// 판단 기억과 연속 손실 안전 모드.
// kr:audit의 rounds만 읽는다. 채점(scored)된 판단만 세고, 대기·미채점은 성적에 넣지 않는다.
// 안전 모드는 표시와 권고다. 원장이나 검토권, kr:validate 판정을 바꾸지 않는다.

export const STRIKE_LIMIT=3;
const finite=Number.isFinite;
const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value);
const round1=value=>Math.round(value*10)/10;

export function scoredDecisions(rounds,{basis='nextSessionOpen'}={}) {
  if(!Array.isArray(rounds)) throw Error('kr:audit 결과의 rounds 배열이 필요합니다.');
  const out=[];
  for(const round of rounds) for(const row of Array.isArray(round?.rows)?round.rows:[]) {
    const s=row?.[basis];
    if(s?.state!=='scored'||!finite(s.netBps)||!day(s.entryDay)||!day(s.exitDay)||s.exitDay<s.entryDay) continue;
    out.push({symbol:String(row.symbol??''),decision:row.decision==='change'?'change':row.decision==='skip'?'skip':'hold',
      checkedAt:round.checkedAt??null,entryDay:s.entryDay,exitDay:s.exitDay,netBps:s.netBps});
  }
  // 결과가 확정된 순서(평가 종료일)대로 줄 세운다. 같은 날은 진입일, 종목 순.
  return out.sort((a,b)=>a.exitDay<b.exitDay?-1:a.exitDay>b.exitDay?1:a.entryDay<b.entryDay?-1:a.entryDay>b.entryDay?1:a.symbol.localeCompare(b.symbol));
}

// 마지막 채점들이 비용 차감 후 연달아 음수인 개수. 0bp는 손실로 세지 않지만 연속을 끊는다.
function trailingLosses(list) {
  let n=0;
  for(let i=list.length-1;i>=0&&list[i].netBps<0;i--) n++;
  return n;
}

export function threeStrike(rounds,{basis='nextSessionOpen',limit=STRIKE_LIMIT}={}) {
  const list=scoredDecisions(rounds,{basis});
  const streak=trailingLosses(list);
  const state=!list.length?'no-data':streak>=limit?'safety':streak===limit-1?'watch':'normal';
  const advice={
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
export function decisionMemory(rounds,{basis='nextSessionOpen',limit=STRIKE_LIMIT}={}) {
  const bySymbol=new Map();
  for(const d of scoredDecisions(rounds,{basis})) {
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
