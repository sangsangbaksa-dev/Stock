// Explicit local VTS read only. No order transport, scheduling or strategy execution.
import {closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync,writeFileSync} from 'node:fs';
import {isAbsolute,join,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {krxSymbol} from '../public/krx-result.js';
import {verifyKisMaster} from './krx-kis-coverage.js';
import {loadKisDecision} from './krx-kis-decision.js';
import {verifyKisDilution} from './krx-kis-dilution.js';
import {parseKisJson,readKisCalendar,readKisSourcePermission} from './krx-kis-input.js';
import {kisPreviewWindow,planKisPreview} from './krx-kis-plan.js';
import {inquireKisVtsSnapshot} from './krx-kis-vts.js';
import {seoulDay} from './krx-universe.js';

const grantKeys=['version','provider','scope','authorizationRef','validFrom','validThrough','symbols','orders','externalModel'];
const credentialKeys=['KIS_MODE','KIS_ACCOUNT_PRODUCT','KIS_ACCOUNT_NO','KIS_APP_KEY','KIS_APP_SECRET'];
const allowedReads=new Map([
  ['trading/inquire-balance','VTTC8434R'],['trading/inquire-daily-ccld','VTTC0081R'],
  ['quotations/inquire-price','FHKST01010100'],['quotations/inquire-asking-price-exp-ccn','FHKST01010200'],
  ['quotations/inquire-time-itemchartprice','FHKST03010200'],['trading/inquire-psbl-order','VTTC8908R']
].map(([path,tr])=>['/uapi/domestic-stock/v1/'+path,tr]));
const project=fileURLToPath(new URL('../',import.meta.url));
const dayString=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&
  new Date(s).toISOString().slice(0,10)===s;
const privateMode=st=>process.platform==='win32'||(Number(st.mode)&0o077)===0;
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&
  keys.every(k=>Object.hasOwn(obj,k));
const inside=(base,file)=>{
  const rel=relative(base,file);
  return !isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep);
};
function check(ok){if(!ok)throw Error('local-check');}

function privateDirectory(privateRoot){
  const dir=join(privateRoot,'kis-vts');
  for(const path of [privateRoot,dir]){
    const st=lstatSync(path);
    check(st.isDirectory()&&privateMode(st));
  }
  check(!inside(realpathSync(project),realpathSync(dir)));
  return dir;
}

// Recheck the open file and pathname. Neither a link nor a replacement may supply secrets.
function privateText(file){
  const stat=()=>lstatSync(file,{bigint:true}),first=stat();
  const same=s=>s.isFile()&&s.nlink===1n&&privateMode(s)&&first.ino===s.ino&&first.dev===s.dev&&
    first.mtimeNs===s.mtimeNs&&first.ctimeNs===s.ctimeNs&&first.size===s.size;
  check(same(first)&&first.size>=2n&&first.size<=8192n);
  const fd=openSync(file,'r');
  try{
    check(same(fstatSync(fd,{bigint:true})));
    const bytes=Buffer.alloc(Number(first.size)+1);
    let n=0;
    while(n<bytes.length){
      const read=readSync(fd,bytes,n,bytes.length-n,null);
      if(!read)break;
      n+=read;
    }
    check(n===bytes.length-1&&same(fstatSync(fd,{bigint:true}))&&same(stat()));
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,n));
  }finally{closeSync(fd);}
}

function authorization(privateRoot,day){
  try{
    const dir=privateDirectory(privateRoot);
    const grant=parseKisJson(privateText(join(dir,'authorization.json')));
    check(exact(grant,grantKeys)&&grant.version===1&&grant.provider==='kis-openapi'&&
      grant.scope==='domestic-vts-readonly-preview'&&grant.orders===false&&grant.externalModel===false&&
      typeof grant.authorizationRef==='string'&&grant.authorizationRef.trim()===grant.authorizationRef&&
      grant.authorizationRef.length>=3&&grant.authorizationRef.length<=160&&!/[<>\u0000-\u001f\u007f]/.test(grant.authorizationRef)&&
      dayString(grant.validFrom)&&dayString(grant.validThrough)&&grant.validFrom<=grant.validThrough&&
      Array.isArray(grant.symbols)&&grant.symbols.length>0&&grant.symbols.length<=20&&
      grant.symbols.every(krxSymbol)&&new Set(grant.symbols).size===grant.symbols.length);
    if(day<grant.validFrom||day>grant.validThrough)return {reason:'grant-outside-period'};
    return {grant};
  }catch(error){return {reason:error.code==='ENOENT'?'grant-missing':'grant-invalid'};}
}

function credentials(dir){
  const env=Object.create(null);
  const raw=privateText(join(dir,'account.env'));
  const binding=join(dir,'..','readonly.binding');
  if(presentOrUnreadable(binding)&&privateText(binding).trim()===createHash('sha256').update(raw).digest('hex'))
    throw Error('real-readonly-credential');
  for(const line of raw.split(/\r?\n/)){
    if(!line)continue;
    const pair=/^([A-Z_]+)=([\x21-\x7e]{1,511})$/.exec(line);
    check(pair&&credentialKeys.includes(pair[1])&&!Object.hasOwn(env,pair[1])&&!/["'<>]/.test(pair[2]));
    env[pair[1]]=pair[2];
  }
  check(exact(env,credentialKeys)&&env.KIS_MODE==='paper'&&env.KIS_ACCOUNT_PRODUCT==='01'&&/^\d{8}$/.test(env.KIS_ACCOUNT_NO));
  return env;
}

function presentOrUnreadable(file){
  try{lstatSync(file);return true;}
  catch(error){return error.code!=='ENOENT';}
}
const stopped=folder=>presentOrUnreadable(join(folder,'KIS.STOP'));
const attempt=(dir,day)=>join(dir,'read-'+day+'.once');

// Two private commands share one VTS app. Each checks the other command's
// reservations both before and after its own exclusive marker is created.
export function kisLoginAvailable(dir,time,forOrders=false){
  const minute=Math.floor(+time/60000),order=n=>join(dir,'order-auth-'+n+'.once');
  const paths=[order(minute-1),forOrders?attempt(dir,seoulDay(time)):order(minute)];
  return paths.every(file=>{
    try{
      const text=privateText(file).trim(),stamp=Date.parse(text);
      return Number.isFinite(stamp)&&new Date(stamp).toISOString()===text&&+time-stamp>=60000;
    }catch(e){return e.code==='ENOENT';}
  });
}

async function inputs(folder,privateRoot,now,decisionName,initialArchive){
  const day=seoulDay(now),blockers=[];
  const {reason,grant}=authorization(privateRoot,day);
  if(reason)blockers.push(reason);
  if(stopped(folder))blockers.push('stop-switch');
  let calendar,decision;
  try{
    calendar=await readKisCalendar(folder);
    const outside=kisPreviewWindow(calendar,now);
    if(outside)blockers.push(outside);
  }catch{blockers.push('calendar-invalid');}
  if(decisionName!==undefined){
    try{
      decision=await loadKisDecision(folder,decisionName,now);
      if(decision.synthetic)blockers.push('synthetic-decision');
      if(!['KOSPI','KOSDAQ'].includes(decision.listingMarket))blockers.push('unsupported-market');
      if(grant&&!grant.symbols.includes(decision.symbol))blockers.push('symbol-unapproved');
    }catch{blockers.push('decision-unverified');}
  }
  let sourcePermission;
  if(decision&&!decision.synthetic){
    try{sourcePermission=await readKisSourcePermission(folder,now);}
    catch{blockers.push('source-permission-unconfirmed');}
  }
  const master=decision?.synthetic?{}:await verifyKisMaster(folder,day,decision);
  if(master.reason)blockers.push(master.reason);
  const archive=decision?.side==='buy'&&!decision.synthetic?
    await verifyKisDilution(folder,day,decision.symbol,now,initialArchive):{};
  if(archive.reason)blockers.push(archive.reason);
  return {day,blockers,calendar,grant,sourcePermission,decision,masterDigest:master.digest,archive:archive.files};
}

// Shared local checks only. The separate VTS execution CLI has its own order
// permission and uses the same validated decision and immutable inputs.
export {privateDirectory,privateText,credentials,authorization,inputs as readKisInputs,stopped as kisStopped};

// Reading setup is never a request to inspect a credential, authenticate or trade.
export async function inspectKisSetup({folder,privateRoot,now=new Date(),decisionName}){
  const {day,blockers,grant}=await inputs(folder,privateRoot,now,decisionName);
  if(grant&&presentOrUnreadable(attempt(join(privateRoot,'kis-vts'),day)))blockers.push('read-limit');
  return {version:1,kind:'kis-local-check',asOf:now.toISOString(),day,
    state:blockers.length?'blocked':'local-checks-passed',blockers,decisionChecked:decisionName!==undefined,
    credentialRead:false,networkRequests:0,submission:false,liveTrading:false,providerPermission:'not-verified'};
}

// Both this explicit flag and the CLI's dedicated transport are required. The demo
// never calls this function. Return fixed reason codes only, including on I/O errors.
export async function runKisVtsPreflight({folder,privateRoot,decisionName,readVts=false,fetcher,now=()=>new Date(),pause}={}){
  let networkRequests=0,reason='local-check-failed';
  const result=data=>({version:1,kind:'kis-vts-preview',source:'vts-readonly',...data,
    networkRequests,submission:false,liveTrading:false,lossHistoryChecked:false});
  const block=why=>result({state:'blocked',reason:why});
  if(readVts!==true||typeof fetcher!=='function'||!decisionName)return block('explicit-vts-read-required');
  try{
    const initial=now(),first=await inputs(folder,privateRoot,initial,decisionName);
    if(first.blockers.length)return block(first.blockers[0]);
    const {decision,calendar,grant}=first;
    reason='private-config-invalid';
    const dir=privateDirectory(privateRoot),marker=attempt(dir,first.day);
    if(presentOrUnreadable(marker))return block('read-limit');
    if(!kisLoginAvailable(dir,initial))return block('auth-cooldown');
    const env=credentials(dir);
    let previous=+initial,attemptStamp;
    function verifyTime(){
      const at=now();
      check(at instanceof Date&&+at>=previous&&at-initial<30_000&&+at<Date.parse(decision.expiresAt)&&
        !kisPreviewWindow(calendar,at)&&!stopped(folder)&&isDeepStrictEqual(authorization(privateRoot,seoulDay(at)).grant,grant)&&
        isDeepStrictEqual(credentials(dir),env));
      if(attemptStamp!==undefined)check(privateText(marker)===attemptStamp);
      previous=+at;
      return at;
    }
    async function recheck(){
      const current=await inputs(folder,privateRoot,verifyTime(),decisionName,first.archive);
      check(isDeepStrictEqual(first,current));
      return verifyTime();
    }
    let transportBlocked=false;
    async function guardedFetch(url,options){
      try{
        reason='inputs-changed';
        const auth=networkRequests===0;
        check(url.origin==='https://openapivts.koreainvestment.com:29443'&&!url.username&&!url.password&&!url.hash&&
          options.redirect==='error'&&options.credentials==='omit'&&options.cache==='no-store'&&
          (auth?options.method==='POST'&&url.pathname==='/oauth2/tokenP'&&!url.search:
            options.method==='GET'&&options.body===undefined&&allowedReads.has(url.pathname)&&
            allowedReads.get(url.pathname)===options.headers.tr_id));
        const at=await recheck();
        if(auth){
          // One OAuth attempt per local KST day, including timeouts and crashes.
          attemptStamp=at.toISOString()+'\n';
          try{writeFileSync(marker,attemptStamp,{flag:'wx',mode:0o600,flush:true});}
          catch(error){reason=error.code==='EEXIST'?'read-limit':'attempt-unavailable';throw error;}
          reason='auth-cooldown';
          check(kisLoginAvailable(dir,at));
          reason='inputs-changed';
          verifyTime();
        }
      }catch{transportBlocked=true;throw Error('blocked');}
      networkRequests++;
      return fetcher(url,options);
    }
    let snapshot;
    try{
      snapshot=await inquireKisVtsSnapshot(env,{symbol:decision.symbol},{now,pause,fetcher:guardedFetch});
    }catch(error){
      if(transportBlocked)return block(reason);
      const stages=['config','auth','balance','orders','price','session','minute','power','clock'];
      return block(stages.includes(error?.stage)?'vts-'+error.stage:'vts-unverified');
    }
    reason='inputs-changed';
    const at=await recheck();
    return result(planKisPreview({decision,snapshot,calendar,source:'vts-readonly',now:at,stopped:stopped(folder)}));
  }catch{return block(reason);}
}
