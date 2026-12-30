// Deterministic stress screens, not forecasts or model/trade routes.
import {groupKrxSectors,cleanIndustryLabel} from '../public/krx-industry.js';
const basis=10000;
const tick=value=>typeof value==='string'&&/^[0-9A-Z]{6}$/.test(value)&&/\d/.test(value);
const bps=value=>Number.isSafeInteger(value)&&value>=0&&value<=basis;
const pct=value=>Number((value/100).toFixed(4));

export function downsideScenarios(rows,{capitalKrw=null,singleDropBps=2000,sectorDropBps=1500}={}) {
  if(!Array.isArray(rows)||!rows.length||!bps(singleDropBps)||!bps(sectorDropBps)) return null;
  const bySymbol=new Set();
  if(rows.some(row=>{
    if(!tick(row?.symbol)||bySymbol.has(row.symbol)||!bps(row.currentBps))return true;
    bySymbol.add(row.symbol);
    return false;
  })||rows.reduce((sum,row)=>sum+row.currentBps,0)>basis)return null;
  const holdings=rows.filter(row=>row.currentBps>0);
  const capital=Number.isSafeInteger(capitalKrw)&&capitalKrw>0&&capitalKrw<=1e12?capitalKrw:null;
  const loss=(weightBps,dropBps)=>{
    const exact=weightBps*dropBps/(basis*basis);
    return {weightPct:pct(weightBps),shockPct:pct(dropBps),portfolioLossPct:Number((exact*100).toFixed(4)),
      lossKrw:capital===null?null:Math.round(capital*exact)};
  };
  const sectors=new Map(),unidentified=[];
  const keys=groupKrxSectors(rows);
  rows.forEach((row,i)=>{
    if(row.currentBps===0)return;
    const key=keys[i];
    if(!key){unidentified.push(row.symbol);return;}
    const label=cleanIndustryLabel(row.sector);
    const sector=sectors.get(key)||{labels:new Set(),weightBps:0,key};
    if(label)sector.labels.add(label);
    sector.weightBps+=row.currentBps;
    sectors.set(key,sector);
  });
  return {capitalKrw:capital,unidentified,scenarioOnly:true,
    single:holdings.map(row=>({symbol:row.symbol,...loss(row.currentBps,singleDropBps)}))
      .sort((a,b)=>b.portfolioLossPct-a.portfolioLossPct||a.symbol.localeCompare(b.symbol,'en')),
    sectors:[...sectors.values()].map(item=>({sector:[...item.labels].sort((a,b)=>a.length-b.length||a.localeCompare(b,'ko')||a.localeCompare(b,'en'))[0]??item.key.replace(/^code:/,'업종 코드 '),...loss(item.weightBps,sectorDropBps)}))
      .sort((a,b)=>b.portfolioLossPct-a.portfolioLossPct||a.sector.localeCompare(b.sector,'ko'))};
}
