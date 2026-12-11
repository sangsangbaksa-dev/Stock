// 연말 배당락 창 모의 계획표: npm run kr:season -- --amount 15000000 [--count 50] [--year 2026]
// 먼저 npm run kr:universe 로 상장주 목록을 받아 두세요. 주문은 내지 않습니다.
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
import {krxSeasonPlan} from '../public/krx-season.js';

const root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
const args=process.argv.slice(2);
const opt=name=>{const i=args.indexOf('--'+name);return i>=0?args[i+1]:undefined;};
const num=v=>v===undefined?undefined:Number(String(v).replaceAll(',',''));
try {
  const universe=JSON.parse(await readFile(join(root,'universe.json'),'utf8'));
  const year=num(opt('year'))??+new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric'}).format(new Date());
  const plan=krxSeasonPlan(universe.listings,{year,closed:await readKrxOperatingCalendar(root),
    amountKrw:num(opt('amount')),count:num(opt('count'))??undefined});
  console.log(JSON.stringify({...plan,universeDates:universe.dates},null,2));
  if (!plan.ok) process.exitCode=1;
} catch (error) {
  console.log(JSON.stringify({ok:false,reason:error.code==='ENOENT'?'상장주 목록이 없습니다. npm run kr:universe 를 먼저 실행하세요.':String(error.message)}));
  process.exitCode=1;
}
