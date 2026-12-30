import {market} from './stock-paper.mjs';
import {fetchUniverse,seoulDay} from '../lib/krx-universe.js';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {writeFile,rename} from 'node:fs/promises';
const file=join(homedir(),'.market-desk-private','desk-quotes.json');
export async function prices(get){
  const {listings}=await fetchUniverse();
  const list=listings.filter(r=>r.market!=='KONEX'&&r.group==='ST'&&r.entryBlock===null&&r.marketCapEok>0)
    .sort((a,b)=>b.marketCapEok-a.marketCapEok).slice(0,12);
  if(list.length!==12)throw Error();
  get??=await market(180);
  const rows=[];
  const date=n=>seoulDay(new Date(Date.now()-86400000*n)).replaceAll('-','');
  for(const {symbol,name,market} of list){
    const p=(await get('inquire-price',symbol)).output;
    if(p.stck_shrn_iscd!==symbol||!(+p.stck_prpr>0)||!Number.isFinite(+p.prdy_ctrt))throw Error();
    const h=(await get('inquire-daily-itemchartprice',symbol,{FID_INPUT_DATE_1:date(65),FID_INPUT_DATE_2:date(0),FID_PERIOD_DIV_CODE:'D',FID_ORG_ADJ_PRC:'0'})).output2;
    const bars=h.filter(d=>d.stck_clpr>0).sort((a,b)=>a.stck_bsop_date.localeCompare(b.stck_bsop_date)).slice(-20);
    if(bars.length!==20||!/^\d{8}$/.test(bars.at(-1).stck_bsop_date))throw Error();
    rows.push({symbol,name,market,price:+p.stck_prpr,rate:+p.prdy_ctrt,day:bars.at(-1).stck_bsop_date,bars:bars.map(d=>+d.stck_clpr)});
  }
  const data={at:new Date().toISOString(),rows};
  await writeFile(file+'.tmp',JSON.stringify(data));await rename(file+'.tmp',file);
  return data;
}
if(process.argv[1]?.endsWith('stock-quotes.mjs'))prices().then(d=>console.log('prices',d.rows.length,d.rows[0].day)).catch(()=>{console.error('quote unavailable');process.exitCode=1;});
