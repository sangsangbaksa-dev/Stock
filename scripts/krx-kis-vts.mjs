// A standalone local executable. Never load the project's .env or accept a URL,
// credentials, quantity, price, account, raw order ID or live-mode switch here.
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {krxSymbol} from '../public/krx-result.js';

const args=process.argv.slice(2),[mode,arg,flag]=args;
const help='사용법: npm run kr:kis:vts -- demo | status [검토권별-원장.json] | run 검토권별-원장.json --paper-orders | cycle 종목코드 --paper-orders | resume --paper-orders | cancel --paper-orders';
async function main(){
  const local={folder:resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr'),
    privateRoot:join(homedir(),'.market-desk-private')};
  if(mode==='demo'&&args.length===1){
    const {rehearseVtsOrders}=await import('../lib/krx-kis-vts-rehearsal.js');
    return rehearseVtsOrders();
  }
  if((!args.length||mode==='status')&&args.length<=2&&!arg?.startsWith('-')){
    const {inspectVtsTrade}=await import('../lib/krx-kis-vts-policy.js');
    return inspectVtsTrade({...local,decisionName:arg});
  }
  const run=mode==='run'&&args.length===3&&flag==='--paper-orders'&&/^[0-9TZ.:-]+\.claim-\d+-\d+\.json$/.test(arg);
  const cycle=mode==='cycle'&&args.length===3&&flag==='--paper-orders'&&krxSymbol(arg);
  const recover=(mode==='resume'||mode==='cancel')&&args.length===2&&arg==='--paper-orders';
  if(!run&&!cycle&&!recover)return null;
  if(process.env.KIS_MODE!==undefined&&process.env.KIS_MODE!=='paper'){
    return {state:'blocked',reason:'paper-mode-required',liveTrading:false,submission:false,networkRequests:0};
  }
  const {runVtsTrade}=await import('../lib/krx-kis-vts-execution.js');
  return runVtsTrade({...local,mode,decisionName:run?arg:undefined,symbol:cycle?arg:undefined,
    paperOrders:true,fetcher:globalThis.fetch});
}
try{
  const report=await main();
  if(!report){console.error(help);process.exitCode=1;}
  else{
    console.log(JSON.stringify(report,null,2));
    if(!['local-checks-passed','passed','filled','cancelled'].includes(report.state)||
        mode==='cycle'&&(!report.roundTripComplete||report.cancellationVerified===false||report.requiresReconciliation))process.exitCode=2;
  }
}catch{
  console.error('모의투자 상태를 확인할 수 없습니다. 원장 및 증권사 주문 내역 대조 전에는 재전송하지 마세요.');
  process.exitCode=1;
}
