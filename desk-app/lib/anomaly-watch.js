import {diagnose} from './doctor.js';

// false는 정상 확인, null은 재확인 보류다. 관측할 수 없는 상태를 복구로 표시하지 않는다.
export function detectAnomalies(s){
  const open=s.open===true;
  return {
    order_unknown:s.unknownOrder, storage:s.storageError, cash_mismatch:s.inconsistent,
    late_cancel:s.lateCancel, asset_jump:s.assetJump, kis_auth:s.authError,
    account:s.accountError || (open && s.accountAgeMs>180000),
    stream:open?s.streamDown:null, quotes:open?s.stale:null, watcher:s.authorized?s.watcherMissing:null,
    analysis_failed:s.analysisRunning?null:s.analysisFailed,
    analysis_slow:s.analysisRunning && s.analysisAgeMs>=300000,
    sell_gap:s.analysisRunning||s.analysisFailed?null:s.missedHoldings,
  };
}

// 한 사건당 진단은 한 번이다. 유예 시간과 정상 지속 시간을 분리한다.
const grace={stream:30000,quotes:30000,account:15000,watcher:30000};
const iso=n=>new Date(n).toISOString();
export function createAnomalyWatch(doctor=diagnose){
  const cases=new Map();
  let lastResolved=null,checkedAt=null,unavailable=false;
  function inspect(facts,now){
    if(!Number.isSafeInteger(now)||now<0||now>8640000000000000)return [];
    if(checkedAt!==null&&now<checkedAt){
      for(const c of cases.values()){c.since=now;c.clearSince=null;}
    }
    checkedAt=now;
    const changes=[];
    const signals=detectAnomalies(facts);
    for(const [key,bad] of Object.entries(signals)){
      let item=cases.get(key);
      if(bad!==true){
        if(!item)continue;
        if(!item.report){cases.delete(key);continue;}
        if(bad!==false){item.clearSince=null;continue;}
        item.clearSince??=now;
        if(now-item.clearSince<60000)continue;
        cases.delete(key);
        lastResolved={code:key,title:item.report.title,at:iso(now)};
        changes.push({...lastResolved,resolved:true});
        continue;
      }
      if(!item){item={since:now,clearSince:null};cases.set(key,item);}
      item.clearSince=null;
      if(item.report||now-item.since<(grace[key]??0))continue;
      try{
        const result=doctor(key);
        if(!result||result.code!==key||!['warn','urgent'].includes(result.level))throw Error();
        item.report={...result,at:iso(now)};
      }catch{
        item.report={code:key,level:'warn',title:'이상 감지 · 진단 실패',reason:'진단 결과를 받지 못했습니다.',
          advice:'최근 이벤트와 증권사 내역을 확인하세요.',at:iso(now),failed:true};
      }
      changes.push({...item.report,resolved:false});
    }
    unavailable=[...cases.values()].some(c=>c.report?.failed);
    return changes;
  }
  function view(){
    const active=[...cases.values()].filter(c=>c.report).map(c=>({...c.report,confirming:c.clearSince!==null}))
      .sort((a,b)=>Number(b.level==='urgent')-Number(a.level==='urgent'));
    return {checkedAt:checkedAt===null?null:iso(checkedAt),active,unavailable,
      lastResolved:lastResolved&&{...lastResolved}};
  }
  return {inspect,view};
}
