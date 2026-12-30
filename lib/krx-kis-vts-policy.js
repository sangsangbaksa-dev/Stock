// Two independent capabilities: reading paper account data and changing paper orders.
// Neither the web app, the model output nor the process environment can grant access.
import {lstatSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {krxSymbol} from '../public/krx-result.js';
import {decodeKrxAutoBytes,krxAutoReceiptLimit,readKrxAutoBytes} from './krx-auto-file.js';
import {isOperatorCommandExpired,parseOperatorCommand} from './krx-operator-command.js';
import {authorization,credentials,kisLoginAvailable,kisStopped,privateDirectory,privateText,readKisInputs} from './krx-kis-preflight.js';
import {parseKisJson,readKisCalendar} from './krx-kis-input.js';
import {verifyKisMaster} from './krx-kis-coverage.js';
import {verifyKisDilution} from './krx-kis-dilution.js';
import {kisPreviewLimits,kisPreviewWindow,planKisPreview,shareTick} from './krx-kis-plan.js';
import {seoulDay} from './krx-universe.js';

const day=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const required=['version','provider','scope','authorizationRef','validFrom','validThrough','symbols','buy','sell','cancel',
  'maxOrderKrw','maxShares','cancelAfterSeconds'];
export class PaperBlock extends Error {}
export function ensure(ok,reason='inputs-changed'){if(!ok)throw new PaperBlock(reason);}
export function blockCode(error){
  if(error instanceof PaperBlock)return error.message;
  if(['ledger-invalid','daily-limit','duplicate','unresolved'].includes(error?.code))return error.code;
  if(['auth','balance','orders','price','session','minute','power','clock','inquire','submit','cancel','config'].includes(error?.stage))
    return 'vts-'+error.stage;
  return 'verification-failed';
}

function readOrderPermission(privateRoot,today){
  let g;
  try{g=parseKisJson(privateText(join(privateDirectory(privateRoot),'orders.json')));}
  catch(e){throw new PaperBlock(e.code==='ENOENT'?'order-grant-missing':'order-grant-invalid');}
  ensure(g&&typeof g==='object'&&required.every(k=>Object.hasOwn(g,k))&&
    Object.keys(g).every(k=>required.includes(k)||k==='cycle'||k==='cancelProbe')&&
    g.version===1&&g.provider==='kis-openapi'&&g.scope==='domestic-vts-orders'&&
    typeof g.authorizationRef==='string'&&g.authorizationRef===g.authorizationRef.trim()&&
    g.authorizationRef.length>=3&&g.authorizationRef.length<=160&&!/[<>\u0000-\u001f\u007f]/.test(g.authorizationRef)&&
    day(g.validFrom)&&day(g.validThrough)&&g.validFrom<=g.validThrough&&
    Array.isArray(g.symbols)&&g.symbols.length>0&&g.symbols.length<=20&&g.symbols.every(krxSymbol)&&
    new Set(g.symbols).size===g.symbols.length&&typeof g.buy==='boolean'&&typeof g.sell==='boolean'&&(g.buy||g.sell)&&
    g.cancel===true&&(!Object.hasOwn(g,'cancelProbe')||g.cancelProbe===true&&g.cycle===true&&g.maxShares===1&&g.maxOrderKrw<=100000)&&(!Object.hasOwn(g,'cycle')||typeof g.cycle==='boolean')&&
    positive(g.maxOrderKrw)&&g.maxOrderKrw<=kisPreviewLimits.maxOrderKrw&&positive(g.maxShares)&&g.maxShares<=kisPreviewLimits.maxShares&&
    Number.isSafeInteger(g.cancelAfterSeconds)&&g.cancelAfterSeconds>=5&&g.cancelAfterSeconds<=120,'order-grant-invalid');
  ensure(g.validFrom<=today&&today<=g.validThrough,'order-grant-expired');
  return g;
}

export async function inspectVtsTrade({folder,privateRoot,decisionName,now=new Date()}){
  const {day,blockers,decision}=await readKisInputs(folder,privateRoot,now,decisionName);
  try{
    const g=readOrderPermission(privateRoot,day);
    if(decision&&(!g.symbols.includes(decision.symbol)||!g[decision.side]))blockers.push('order-not-authorized');
  }catch(e){blockers.push(blockCode(e));}
  try{
    const st=lstatSync(join(privateDirectory(privateRoot),'account.env'));
    if(!st.isFile()||st.nlink!==1||st.size<2||st.size>8192)blockers.push('private-config-invalid');
  }catch{blockers.push('private-config-missing');}
  return {kind:'kis-vts-order-status',day,environment:'paper',state:blockers.length?'blocked':'local-checks-passed',
    blockers,decisionChecked:decisionName!==undefined,credentialRead:false,networkRequests:0,
    submission:false,liveTrading:false,brokerVerified:false};
}

export async function prepareVtsTrade({folder,privateRoot,mode,decisionName,symbol,now}){
  const at=now(),today=seoulDay(at),grant=readOrderPermission(privateRoot,today);
  const recovering=mode==='resume'||mode==='cancel';
  const access=authorization(privateRoot,today);
  ensure(access.grant,access.reason);
  async function local(time,initial){
    if(mode==='run'){
      const data=await readKisInputs(folder,privateRoot,time,decisionName,initial?.archive);
      ensure(data.blockers.length===0,data.blockers[0]);ensure(data.decision,'decision-unverified');
      return data;
    }
    if(recovering)return {};
    ensure(mode==='cycle'&&grant.cycle===true&&grant.buy&&grant.sell,'cycle-not-authorized');
    ensure(!kisStopped(folder),'stop-switch');
    // An explicit drill is never an urgent signal. Honor local observation-only
    // and urgent-only periods even though a cycle has no scanner decision.
    const bytes=await readKrxAutoBytes(join(folder,'operator-command.json'),krxAutoReceiptLimit);
    let operator;
    if(bytes!==undefined){
      const raw=decodeKrxAutoBytes(bytes);
      ensure(typeof raw==='string'&&bytes.length<=8192,'operator-invalid');
      parseKisJson(raw.replace(/^\uFEFF/,''));
      operator=parseOperatorCommand(raw);
      ensure(operator.mode==='normal'||isOperatorCommandExpired(operator,time),'operator-restricted');
    }
    const calendar=await readKisCalendar(folder),outside=kisPreviewWindow(calendar,time);
    ensure(!outside,outside);
    const master=await verifyKisMaster(folder,today,undefined,symbol);
    ensure(!master.reason,master.reason);
    const risk=await verifyKisDilution(folder,today,symbol,time,initial?.archive);
    ensure(!risk.reason,risk.reason);
    return {calendar,operator,masterDigest:master.digest,archive:risk.files};
  }
  const first=await local(at);
  const allowed=code=>grant.symbols.includes(code)&&access.grant.symbols.includes(code);
  const target=mode==='run'?first.decision.symbol:symbol;
  if(!recovering)ensure(allowed(target)&&(!first.decision||grant[first.decision.side]),'order-not-authorized');
  let dir,env;
  try{dir=privateDirectory(privateRoot);env=Object.freeze(credentials(dir));}
  catch{throw new PaperBlock('private-config-invalid');}
  let prior=+at;
  function verify(){
    const time=now();
    ensure(time instanceof Date&&+time>=prior&&seoulDay(time)===today,'clock-invalid');
    prior=+time;
    ensure(isDeepStrictEqual(authorization(privateRoot,today).grant,access.grant)&&
      isDeepStrictEqual(readOrderPermission(privateRoot,today),grant)&&
      privateDirectory(privateRoot)===dir&&isDeepStrictEqual(credentials(dir),env));
    return time;
  }
  async function recheck(){
    const current=await local(verify(),first);
    ensure(isDeepStrictEqual(first,current));
    const time=verify();
    ensure(recovering||!kisStopped(folder),'stop-switch');
    if(first.calendar)ensure(!kisPreviewWindow(first.calendar,time),'outside-window');
    return time;
  }
  return {env,dir,grant,today,target,first,allowed,recheck,verify,stopped:()=>kisStopped(folder)};
}

// Record an attempt before sending OAuth. A crashed process cannot immediately
// spin up another login. No token or app key is persisted by this controller.
export function reserveVtsLogin(dir,time){
  const minute=Math.floor(+time/60000),file=n=>join(dir,'order-auth-'+n+'.once');
  ensure(kisLoginAvailable(dir,time,true),'auth-cooldown');
  try{writeFileSync(file(minute),time.toISOString()+'\n',{flag:'wx',mode:0o600,flush:true});}
  catch(e){throw new PaperBlock(e.code==='EEXIST'?'auth-cooldown':'auth-attempt-unavailable');}
  ensure(kisLoginAvailable(dir,time,true),'auth-cooldown');
}

// cycle is a connectivity drill for an otherwise empty dedicated VTS account.
// One share at the observed KRX price, with a fresh snapshot on both legs.
function cycleIntent(policy,snapshot,side,at,probe){
  const q=snapshot.quote,p=q.lastKrw,o=snapshot.orders,totals=snapshot.totals,buy=side==='buy';
  ensure(snapshot.mode==='paper'&&snapshot.readOnly===true&&q.symbol===policy.target&&q.venue==='KRX'&&
    q.businessDay===policy.today&&q.regularSession&&!q.halted&&!q.riskFlagged&&p>q.lowerKrw&&p<q.upperKrw&&
    q.tickKrw===shareTick(p)&&p%q.tickKrw===0,'market-risk');
  ensure(+at-Date.parse(snapshot.startedAt)<30000&&+at-Date.parse(q.receivedAt)<=15000&&
    +at-Date.parse(q.minuteAt)<120000&&+at-Date.parse(q.bookAt)<120000,'stale-snapshot');
  ensure(p<=Math.floor(kisPreviewLimits.maxDailyKrw/2),'cycle-limit');
  ensure(!o.openCount&&o.totalCount===(probe?2:buy?0:1)&&o.symbolCount===o.totalCount,'unexpected-orders');
  if(buy){
    ensure(!snapshot.holdings.length,'cycle-account-not-empty');
    const cash=Math.min(totals.depositKrw,totals.nextDayDepositKrw,totals.settlementDepositKrw,snapshot.buyingPower.cashKrw);
    ensure(snapshot.buyingPower.shares>=1&&cash>=p+Math.ceil(p/100)&&p*10<=totals.accountValuationKrw,'insufficient-cash');
  }else{
    const [h]=snapshot.holdings;
    ensure(snapshot.holdings.length===1&&h.symbol===policy.target&&h.shares===1&&h.sellableShares===1&&
      h.closingRefKrw===p,'cycle-position-mismatch');
  }
  if(probe){
    // Keep the cancellation test away from the current price. It can still fill.
    ensure(policy.grant.cancelProbe===true&&buy&&q.lowerKrw>0&&q.lowerKrw*10<=p*9&&
      q.lowerKrw%shareTick(q.lowerKrw)===0,'unsafe-probe-price');
    return {symbol:q.symbol,checkedAt:snapshot.queriedAt,side,shares:1,limitKrw:q.lowerKrw,cancelProbe:true};
  }
  return {symbol:q.symbol,checkedAt:snapshot.queriedAt,side,shares:1,limitKrw:p};
}

export function orderIntent(policy,snapshot,side,at,probe=false){
  const {decision,calendar}=policy.first;
  let intent;
  if(decision){
    const view=planKisPreview({decision,snapshot,source:'vts-readonly',calendar,now:at,stopped:policy.stopped()});
    ensure(view.state==='preview',view.reason);
    intent=view.intent;
  }else intent=cycleIntent(policy,snapshot,side,at,probe);
  const {grant}=policy;
  ensure(intent.symbol===policy.target&&intent.side===side&&grant[side]&&policy.allowed(intent.symbol),'order-not-authorized');
  ensure(intent.shares<=grant.maxShares&&intent.shares*intent.limitKrw<=grant.maxOrderKrw,'order-limit');
  return Object.freeze({...intent,initialShares:snapshot.holdings.find(h=>h.symbol===intent.symbol)?.shares??0});
}
