// Operator-installed, time-bounded VTS rehearsal. No retry or scheduling here.
import {spawnSync} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeFileSync} from 'node:fs';
import {credentials,privateDirectory,privateText,kisStopped} from '../lib/krx-kis-preflight.js';
import {parseKisJson,readKisCalendar} from '../lib/krx-kis-input.js';
import {seoulDay} from '../lib/krx-universe.js';

const project=fileURLToPath(new URL('../',import.meta.url)),folder=join(project,'.market-desk','kr');
const target='2026-12-28',symbol='003490',start=Date.parse(target+'T10:10:00+09:00');
const inWindow=()=>Date.now()>=start&&Date.now()<start+20*60_000;
const args=process.argv.slice(2),scheduled=args.length===2&&args[0]==='--once'&&args[1]===target;
let dir,stage='invalid-arguments',claimed=false;
function requireCheck(ok,reason){if(!ok){stage=reason;throw Error();}}
function child(file,args,timeout){
  const env={...process.env,MARKET_DESK_DIR:join(project,'.market-desk'),KIS_MODE:'paper'};
  delete env.NODE_OPTIONS;
  delete env.MARKET_DESK_KOTC_CATALOG_JSON;
  const run=spawnSync(process.execPath,[join(project,'scripts',file),...args],
    {cwd:project,env,windowsHide:true,encoding:'utf8',timeout,maxBuffer:65536});
  requireCheck(!run.error&&run.status!==null,stage);
  return run;
}
async function validate(){
  requireCheck(!process.env.KIS_MODE||process.env.KIS_MODE==='paper','paper-only');
  requireCheck(!kisStopped(folder),'stop-switch');
  stage='calendar-invalid';
  const calendar=await readKisCalendar(folder);
  requireCheck(calendar[target]?.open==='09:00'&&calendar[target]?.close==='15:30',stage);
  stage='permission-invalid';
  for(const name of ['authorization.json','orders.json']){
    const g=parseKisJson(privateText(join(dir,name)));
    requireCheck(g.validFrom===target&&g.validThrough===target&&g.symbols?.length===1&&g.symbols[0]===symbol&&
      g.version===1&&g.provider==='kis-openapi'&&(name==='orders.json'?
      g.scope==='domestic-vts-orders'&&g.cycle===true&&g.cancelProbe===true&&g.buy===true&&g.sell===true&&
      g.cancel===true&&g.maxShares===1&&g.maxOrderKrw===60000&&g.cancelAfterSeconds===30:
      g.scope==='domestic-vts-readonly-preview'&&g.orders===false&&g.externalModel===false),stage);
  }
  stage='paper-credentials-missing-or-invalid';
  const env=credentials(dir);
  requireCheck(env.KIS_ACCOUNT_NO!=='00000000'&&env.KIS_APP_KEY.length>=10&&env.KIS_APP_SECRET.length>=10,stage);
}
async function main(){
  requireCheck(scheduled||args.length===1&&args[0]==='--check',stage);
  if(scheduled)requireCheck(inWindow(),'outside-once-window');
  stage='private-directory-invalid';
  dir=privateDirectory(join(homedir(),'.market-desk-private'));
  if(!scheduled){
    await validate();
    return {state:'configured-locally',brokerVerified:false};
  }
  stage='already-claimed-or-unwritable';
  writeFileSync(join(dir,target+'.started'),new Date().toISOString(),{flag:'wx',mode:0o600,flush:true});
  claimed=true;
  await validate();
  stage='master-refresh-failed';
  const refresh=child('krx-check.mjs',['universe'],60000);
  requireCheck(refresh.status===0&&JSON.parse(refresh.stdout).mode==='universe',stage);
  await validate();
  requireCheck(inWindow()&&seoulDay(new Date())===target,'outside-once-window');
  stage='unknown-check-broker-before-retry';
  const run=child('krx-kis-vts.mjs',['cycle',symbol,'--paper-orders'],480000);
  const report=JSON.parse(run.stdout);
  requireCheck(report.environment==='paper'&&report.liveTrading===false&&report.mode==='cycle',stage);
  const complete=run.status===0&&report.roundTripComplete===true&&report.cancellationVerified===true&&
    report.retainedShares===0&&report.orderPosts===3&&report.cancelPosts===1&&report.legs?.length===3&&
    report.legs.every((leg,i)=>leg.balanceMatched&&leg.side===(i===1?'sell':'buy')&&
      (i===2?leg.cancelledShares===1:leg.filledShares===1));
  return {state:complete?'passed':'incomplete',report};
}
let outcome;
try{outcome=await main();}catch{outcome={state:'blocked',reason:stage};}
const summary=JSON.stringify({target,symbol,at:new Date().toISOString(),...outcome},null,2);
if(claimed){
  try{writeFileSync(join(dir,target+'-result.json'),summary+'\n',{flag:'wx',mode:0o600,flush:true});}
  catch{process.exitCode=3;}
}
console.log(summary);
if(!['configured-locally','passed'].includes(outcome.state))process.exitCode=2;
