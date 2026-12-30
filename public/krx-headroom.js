import {cleanIndustryLabel,groupKrxSectors} from './krx-industry.js';

// 화면용 집계다. 비중 변경을 허용하거나 막는 판단은 krx-result.js의 validateKrxAllocation이 맡는다.
// 같은 업종 묶음(groupKrxSectors)과 같은 한도(종목·업종 30%, 현금 20%, 보유 10개)를 써서
// 두 곳의 숫자가 어긋나지 않게 한다.
export const krxCaps=Object.freeze({groupBps:3000,stockBps:3000,cashBps:2000,holdings:10,nearBps:500});

const bpsOk=value=>Number.isInteger(value)&&value>=0&&value<=10000;

function status(bps,cap,known=true) {
  if (!known&&bps>0) return 'unknown';
  if (bps>cap) return 'over';
  if (bps>=cap-krxCaps.nearBps&&bps>0) return 'near';
  return 'ok';
}

export function exposureHeadroom(routing) {
  const rows=Array.isArray(routing)?routing.filter(row=>row&&typeof row==='object'):[];
  if (!rows.length) return null;
  if (rows.some(row=>!bpsOk(row.currentBps)||!bpsOk(row.targetBps??row.currentBps))) return {complete:false};
  const next=row=>row.targetBps??row.currentBps;
  const investedNow=rows.reduce((sum,row)=>sum+row.currentBps,0), investedNext=rows.reduce((sum,row)=>sum+next(row),0);
  if(investedNow>10000||investedNext>10000)return {complete:false,reason:'weight-total'};
  if (!rows.some(row=>row.currentBps>0||next(row)>0)) return null;
  const keys=groupKrxSectors(rows), groups=new Map();
  rows.forEach((row,i)=>{
    const key=keys[i]??'unknown:'+row.symbol, known=!!keys[i];
    if (!groups.has(key)) groups.set(key,{label:known?cleanIndustryLabel(row.sector)||'업종 코드 '+row.sectorCode:'업종 미확인',
      known,currentBps:0,targetBps:0,members:[]});
    const group=groups.get(key);
    if (known&&group.label.startsWith('업종 코드 ')&&cleanIndustryLabel(row.sector)) group.label=cleanIndustryLabel(row.sector);
    group.currentBps+=row.currentBps; group.targetBps+=next(row);
    if (row.currentBps>0||next(row)>0) group.members.push({symbol:row.symbol,name:row.name||'',currentBps:row.currentBps,targetBps:next(row),
      status:status(Math.max(row.currentBps,next(row)),krxCaps.stockBps)});
  });
  const list=[...groups.values()].filter(group=>group.members.length).map(group=>{
    const peak=Math.max(group.currentBps,group.targetBps);
    return {...group,headroomBps:krxCaps.groupBps-peak,status:status(peak,krxCaps.groupBps,group.known)};
  }).sort((a,b)=>Math.max(b.currentBps,b.targetBps)-Math.max(a.currentBps,a.targetBps)||a.label.localeCompare(b.label,'ko'));
  const cash={currentBps:10000-investedNow,targetBps:10000-investedNext};
  const lowCash=Math.min(cash.currentBps,cash.targetBps);
  const held={current:rows.filter(row=>row.currentBps>0).length,target:rows.filter(row=>next(row)>0).length};
  return {
    complete:true,
    changed:rows.some(row=>next(row)!==row.currentBps),
    groups:list,
    cash:{...cash,floorBps:krxCaps.cashBps,status:lowCash<krxCaps.cashBps?'over':lowCash<krxCaps.cashBps+krxCaps.nearBps?'near':'ok'},
    holdings:{...held,limit:krxCaps.holdings,status:Math.max(held.current,held.target)>krxCaps.holdings?'over':
      Math.max(held.current,held.target)===krxCaps.holdings?'near':'ok'},
    tightest:list.find(group=>group.status!=='ok')??null,
  };
}
