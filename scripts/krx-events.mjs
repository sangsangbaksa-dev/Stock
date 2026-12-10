import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {backfillKrxDilutionFilings,pollKrxDisclosures} from '../lib/krx-disclosures.js';

const params=process.argv.slice(2);
if (params.length>1||params.length===1&&!['--watch','--backfill','--help'].includes(params[0])) {
  console.error('사용법: npm run kr:events -- [--watch | --backfill]');
  process.exitCode=1;
} else if(params[0]==='--help'){
  console.log('npm run kr:events : 금융감독원 공식 공시의 새 접수 알림을 로컬에 저장합니다. --watch : 2분 간격으로 반복합니다. '+
    '--backfill : 최근 180일 희석 공시(유상증자·전환사채·신주인수권·교환사채·행사·추가상장)를 한 번에 채웁니다.');
} else if(params[0]==='--backfill'){
  const folder=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr','disclosures');
  try {
    console.log(JSON.stringify(await backfillKrxDilutionFilings(folder,process.env.MARKET_DESK_DART_KEY)));
  } catch(error) {
    const known=['not-configured','invalid','provider-restricted','unavailable'].includes(error.code);
    console.error(JSON.stringify({mode:error.code==='not-configured'?'unconfigured':'error',source:'OpenDART',
      reason:known?error.message:'로컬 공시 파일을 읽거나 저장하지 못했습니다.'}));
    process.exitCode=1;
  }
} else {
  const folder=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr','disclosures');
  const watch=params[0]==='--watch', stop=new AbortController();
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>stop.abort());
  do {
    try {
      console.log(JSON.stringify(await pollKrxDisclosures(folder,process.env.MARKET_DESK_DART_KEY)));
      process.exitCode=0;
    } catch(error) {
      const known=['not-configured','invalid','provider-restricted','unavailable'].includes(error.code);
      console.error(JSON.stringify({mode:error.code==='not-configured'?'unconfigured':'error',source:'OpenDART',
        reason:known?error.message:'로컬 공시 파일을 읽거나 저장하지 못했습니다.'}));
      process.exitCode=1;
      if(['not-configured','provider-restricted'].includes(error.code)) break;
    }
    if(watch&&!stop.signal.aborted) await delay(120000,null,{signal:stop.signal}).catch(()=>{});
  } while(watch&&!stop.signal.aborted);
}
