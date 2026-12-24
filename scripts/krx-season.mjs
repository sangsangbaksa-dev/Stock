// 연말 배당락 창 모의 계획표: npm run kr:season -- --amount 15000000 [--count 50] [--year 2026]
// 먼저 npm run kr:universe 로 상장주 목록을 받아 두세요. 주문은 내지 않습니다.
import {join,resolve} from 'node:path';
import {readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
import {krxCliMessage,readKrxJson} from '../lib/krx-cli-message.js';
import {seoulDay} from '../lib/krx-universe.js';
import {krxSeasonPlan,krxYearEndSeason} from '../public/krx-season.js';

const root=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
const args=process.argv.slice(2);
const opt=name=>{const i=args.indexOf('--'+name);return i>=0?args[i+1]:undefined;};
const num=v=>v===undefined?undefined:Number(String(v).replaceAll(',',''));
try {
  if(args.some((arg,i)=>i%2===0&&!['--amount','--count','--year'].includes(arg))||args.length%2)
    throw Error('사용법: npm run kr:season -- --amount 15000000 [--count 50] [--year 2026]');
  const universe=await readKrxJson(join(root,'universe.json'));
  const closed=await readKrxOperatingCalendar(root);
  // 창은 1월 중순까지 이어진다. 새해가 되어도 창이 끝날 때까지는 같은 계획표를 다시 만든다.
  const today=seoulDay(new Date()),open=krxYearEndSeason(today,{closed});
  const year=num(opt('year'))??+(open.exDate??today).slice(0,4);
  const plan=krxSeasonPlan(universe.listings,{year,closed,
    amountKrw:num(opt('amount')),count:num(opt('count'))??undefined});
  console.log(JSON.stringify({...plan,universeDates:universe.dates},null,2));
  if (!plan.ok) process.exitCode=1;
} catch (error) {
  console.log(JSON.stringify({ok:false,reason:error.code==='ENOENT'?'상장주 목록이 없습니다. npm run kr:universe 를 먼저 실행하세요.':krxCliMessage(error)}));
  process.exitCode=1;
}
