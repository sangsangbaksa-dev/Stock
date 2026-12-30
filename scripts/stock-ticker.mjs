import {market} from './stock-paper.mjs';
import {prices} from './stock-quotes.mjs';
import {update} from './stock-viewer.mjs';
import {writeFile,rename,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {seoulDay} from '../lib/krx-universe.js';
import {readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
const file=join(homedir(),'.market-desk-private','desk-quotes.json');
async function run(){
  const day=seoulDay(new Date()),start=Date.parse(day+'T09:00:00+09:00'),end=start+23400000;
  if(day<'2026-12-28'||Date.now()<start||Date.now()>end||[0,6].includes(new Date(start).getUTCDay())||
    (await readKrxOperatingCalendar('.market-desk/kr'))[day]===null)return;
  let get,data;
  while(Date.now()<end){
    try{await lstat('.market-desk/kr/KIS.STOP');return;}catch(e){if(e.code!=='ENOENT')return;}
    try{
      get??=await market(180);
      if(!data){data=await prices(get);await update();await wait(12000);}
      const rows=[];
      for(const r of data.rows){
        if(!/^\d{6}$/.test(r.symbol))throw Error();
        const p=(await get('inquire-price',r.symbol)).output;
        if(p.stck_shrn_iscd!==r.symbol||!(+p.stck_prpr>0)||!Number.isFinite(+p.prdy_ctrt))throw Error();
        const bars=r.bars.slice();
        if(r.day===day.replaceAll('-',''))bars[bars.length-1]=+p.stck_prpr;
        rows.push({...r,bars,price:+p.stck_prpr,rate:+p.prdy_ctrt});
      }
      await writeFile(file+'.tick',JSON.stringify({at:new Date().toISOString(),rows}));
      await rename(file+'.tick',file);
      await update();
      await wait(12000);
    }catch{get=null;await update(true).catch(()=>{});await wait(65000);}
  }
}
run().catch(()=>{process.exitCode=1;});
