// Market data only. The account number, holdings and order endpoints are never used.
import {withCachedMarketData} from '../desk-app/lib/kis.js';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {readFile,writeFile,rename,lstat} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {fetchUniverse,seoulDay} from '../lib/krx-universe.js';
import {verifyKisDilution} from '../lib/krx-kis-dilution.js';
import {readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
import {getOperatorCommand} from '../lib/krx-operator-command.js';
import {advance,emptyBook,summary,targets} from '../lib/stock-paper.js';
import {review} from '../lib/stock-astra-review.js';
import {newSimulation,simulate} from '../lib/stock-astra-paper.js';
import {makeReview} from '../lib/astra-review-card.js';
import {grokReport} from '../lib/stock-desk-export.js';
import {parseKisJson} from '../lib/krx-kis-input.js';

const root=join(homedir(),'.market-desk-private'),dir=join(root,'paper-sync'),folder=resolve('.market-desk/kr');
const astraCheck=process.argv[2]==='--check-astra';
const state=join(dir,'book.json'),now=new Date(),day=seoulDay(now),probe=astraCheck||process.argv[2]==='--check';
const astraState=join(dir,'astra-simulation.json'),limitsFile=join(root,'stock-risk-plan.json');
const compact=d=>d.replaceAll('-','');
const routes={'inquire-price':'FHKST01010100','inquire-daily-itemchartprice':'FHKST03010100','inquire-time-itemchartprice':'FHKST03010200'};
let stage='input';
function check(ok){if(!ok)throw Error();}
async function save(file,data){
  const tmp=join(dir,randomUUID()+'.tmp');
  await writeFile(tmp,JSON.stringify(data),{flag:'wx',mode:0o600,flush:true});
  await rename(tmp,file);
}
async function allowed(){
  try{await lstat(join(folder,'KIS.STOP'));return false;}catch(e){if(e.code!=='ENOENT')return false;}
  const calendar=await readKrxOperatingCalendar(folder);
  return calendar[day]!==null&&(await getOperatorCommand(folder,new Date())).mode==='normal';
}
export async function market(pause=450){
  const file=join(root,'kis-vts','account.env'),st=await lstat(file);
  check(st.isFile()&&st.nlink===1&&st.size<8192);
  const input=await readFile(file,'utf8');
  check(createHash('sha256').update(input).digest('hex')===(await readFile(join(root,'readonly.binding'),'utf8')).trim());
  const appkey=input.match(/^KIS_APP_KEY=(\S+)$/m)?.[1],appsecret=input.match(/^KIS_APP_SECRET=(\S+)$/m)?.[1];
  check(appkey&&appsecret);
  const base='https://openapi.koreainvestment.com:9443',headers={'content-type':'application/json'};
  const options={redirect:'error',credentials:'omit',cache:'no-store'};
  stage='auth';
  return withCachedMarketData({file:join(root,'desk-app','token.json'),appKey:appkey,appSecret:appsecret},
    (token,until)=>async(route,code,params={})=>{
    check(Object.hasOwn(routes,route)&&/^[0-9A-Z]{6}$/.test(code));
    stage=route;await wait(pause);check(Date.now()<until);
    const url=new URL('/uapi/domestic-stock/v1/quotations/'+route,base);
    url.search=new URLSearchParams({FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:code,...params});
    const res=await fetch(url,{...options,method:'GET',signal:AbortSignal.timeout(12000),
      headers:{...headers,appkey,appsecret,authorization:'Bearer '+token,tr_id:routes[route],custtype:'P'}});
    const body=await res.json();
    check(res.ok&&body.rt_cd==='0'&&res.headers.get('tr_id')===routes[route]);
    return body;
  });
}
async function run(){
  check(process.argv.length===3&&(probe||process.argv[2]==='--tick'));
  const start=Date.parse(day+'T09:42:00+09:00'),slot=Math.floor((+now-start)/1800000);
  if(!probe){
    if(day<'2026-12-28'||[0,6].includes(new Date(day).getUTCDay())||slot<0||slot>11||+now-start-slot*1800000>=600000||!await allowed())return;
  }
  let book;
  try{book=JSON.parse(await readFile(state,'utf8'));}
  catch(e){if(e.code!=='ENOENT')throw e;book=emptyBook();}
  if(!probe){
    stage='duplicate';
    await writeFile(join(dir,day+'-'+slot+'.once'),now.toISOString(),{flag:'wx',mode:0o600});
  }
  stage='master';
  const {dates,listings}=await fetchUniverse();
  if(!probe)check(Object.values(dates).every(d=>d===day));
  const list=listings.filter(r=>r.market!=='KONEX'&&r.group==='ST'&&r.entryBlock===null&&r.marketCapEok>0)
    .sort((a,b)=>b.marketCapEok-a.marketCapEok).slice(0,12);
  check(list.length===12);
  let astra,plan,rawPlan;
  if(!probe)try{
    rawPlan=await readFile(limitsFile,'utf8');
    plan=parseKisJson(rawPlan);
    try{astra=parseKisJson(await readFile(astraState,'utf8'));}
    catch(e){if(e.code!=='ENOENT')throw e;astra=newSimulation(plan);}
    check(astra.simulation===true&&Object.keys(astra.units).length<=10);
  }catch{astra=null;}
  const get=await market(),quotes={};
  for(const symbol of new Set([...list.map(r=>r.symbol),...Object.keys(book.units),...Object.keys(astra?.units??{})])){
    const row=listings.find(r=>r.symbol===symbol);
    check(row&&row.entryBlock===null);
    const p=(await get('inquire-price',symbol)).output;
    const price=Number(p.stck_prpr);
    check(p.stck_shrn_iscd===symbol&&Number.isSafeInteger(price)&&price>0);
    if(!probe){
      const hms=new Date(Date.now()+32400000).toISOString().slice(11,16).replace(':','')+'00';
      const minute=(await get('inquire-time-itemchartprice',symbol,{FID_INPUT_HOUR_1:hms,FID_PW_DATA_INCU_YN:'N',FID_ETC_CLS_CODE:''})).output2[0];
      const t=minute.stck_cntg_hour;
      const age=Date.now()-Date.parse(day+'T'+t.slice(0,2)+':'+t.slice(2,4)+':00+09:00');
      check(minute.stck_bsop_date===compact(day)&&age>=0&&age<120000&&p.temp_stop_yn==='N'&&p.vi_cls_code==='N');
    }
    const daily=await get('inquire-daily-itemchartprice',symbol,{FID_INPUT_DATE_1:compact(seoulDay(new Date(+now-80*86400000))),
      FID_INPUT_DATE_2:compact(day),FID_PERIOD_DIV_CODE:'D',FID_ORG_ADJ_PRC:'0'});
    const bars=daily.output2.filter(x=>/^\d{8}$/.test(x.stck_bsop_date)&&x.stck_bsop_date<compact(day))
      .map(x=>({date:x.stck_bsop_date,c:Number(x.stck_clpr),v:Number(x.acml_vol)})).sort((a,b)=>a.date.localeCompare(b.date)).slice(-20);
    check(bars.length===20&&bars.every(x=>x.c>0&&x.v>0));
    quotes[symbol]={price,sector:p.bstp_kor_isnm?.trim(),bars,name:row.name};
  }
  const at=new Date().toISOString();
  if(probe){
    check(Object.values(quotes).every(q=>q.sector));
    if(astraCheck){
      stage='astra-check';
      // Connectivity only. No real positions, persistence or closed-session signals.
      const candidates=Object.fromEntries(list.map(row=>[row.symbol,800]));
      const signal=await review(quotes,candidates,{});
      console.log(JSON.stringify({model:signal.model,via:signal.via,validated:Object.keys(signal.decisions).length,
        probe:true,updated:false,brokerOrders:0}));
    }
    console.log('KIS read-only: 12 prices and histories verified');
    return;
  }
  stage='basket';
  const weights=targets(list,quotes,dates,at);
  for(const symbol of Object.keys(weights)){
    const risk=await verifyKisDilution(folder,day,symbol,new Date());
    if(risk.reason){
      check(!book.units[symbol]&&!astra?.units[symbol]);
      delete weights[symbol];
    }
  }
  check(Date.now()-now<90000&&await allowed());
  const updated=advance(book,weights,quotes,at),result=summary(updated,quotes);
  await save(state,updated);
  await save(join(dir,'summary.json'),result);
  // Keep the public benchmark independent. Only derived anonymous features enter
  // the local Codex review. The separate simulation never reaches a trading API.
  try{
    check(astra&&await allowed());
    const signal=await review(quotes,weights,astra.units);
    check(Date.now()-now<110000&&await allowed()&&rawPlan===await readFile(limitsFile,'utf8'));
    const next=simulate(astra,plan,quotes,weights,signal,at);
    await save(astraState,next);
    const view=makeReview(next,quotes);
    await save(join(dir,'astra-view.json'),view);
    await save(join(dir,'astra-status.json'),{at,state:'simulated',model:signal.model,submission:false});
    try{
      const eligible=Object.fromEntries(view.rows.map(({symbol})=>{
        const row=listings.find(r=>r.symbol===symbol);
        check(row.entryBlock===null&&row.group==='ST'&&['KOSPI','KOSDAQ'].includes(row.market));
        return [symbol,{market:row.market,sector:quotes[symbol].sector}];
      }));
      await save(join(dir,'desk-candidates.json'),{view,eligible});
    }catch{console.error('desk: no eligible snapshot');}
    try{
      const desktop=join(homedir(),'Desktop'),tmp=join(desktop,randomUUID()+'.tmp');
      await writeFile(tmp,grokReport(view),{flag:'wx',mode:0o600});
      await rename(tmp,join(desktop,'Stock Grok.html'));
    }
    catch{console.error('desk: report unavailable');}
  }catch{
    await save(join(dir,'astra-status.json'),{at,state:'blocked',submission:false});
  }
  console.log('paper-only: snapshot ready');
}
if(process.argv[1]?.endsWith('stock-paper.mjs'))run().catch(()=>{console.error('paper-only: blocked at '+stage);process.exitCode=2;});
