// Local, read-only. Never publish the generated account snapshot with the website.
import {createHash,randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {readFile,writeFile,rename,lstat} from 'node:fs/promises';
import {kisBalanceConfig,inquireKisBalance} from '../lib/krx-broker.js';
import {seoulDay} from '../lib/krx-universe.js';

const root=join(homedir(),'.market-desk-private'),dir=join(root,'kis-vts');
async function readPrivate(path){
  const info=await lstat(path);
  if(!info.isFile()||info.nlink!==1||info.size>8192)throw Error();
  return readFile(path,'utf8');
}
async function run(){
  const [flag,...rest]=process.argv.slice(2);
  if(rest.length||!['--read-only','--monday'].includes(flag))throw Error();
  if(flag==='--monday'){
    const ms=Date.now()-Date.parse('2026-12-28T09:10:00+09:00');
    if(ms<0||ms>=375*60000)throw Error();
  }
  for(const folder of [root,dir])if(!(await lstat(folder)).isDirectory())throw Error();
  const raw=await readPrivate(join(dir,'account.env'));
  // Only the previously verified real credential file can use this route.
  if(createHash('sha256').update(raw).digest('hex')!==(await readPrivate(join(root,'readonly.binding'))).trim())throw Error();
  const env=Object.fromEntries(raw.trim().split(/\r?\n/).map(line=>{
    const i=line.indexOf('=');
    return [line.slice(0,i),line.slice(i+1)];
  }));
  const config=kisBalanceConfig({...env,KIS_MODE:'real'},{allowReal:true});
  let authorized=false;
  const account=await inquireKisBalance(config,{fetcher:async(url,opts)=>{
    if(url.origin!=='https://openapi.koreainvestment.com:9443'||opts.redirect!=='error'||url.username||url.password)throw Error();
    if(!authorized){
      if(url.pathname!=='/oauth2/tokenP'||url.search||opts.method!=='POST')throw Error();
      authorized=true;
    }else if(url.pathname!=='/uapi/domestic-stock/v1/trading/inquire-balance'||opts.method!=='GET'||
      opts.headers.tr_id!=='TTTC8434R'||url.searchParams.get('CANO')!==config.account)throw Error();
    return fetch(url,opts);
  }});
  const names=new Map();
  try{
    const master=JSON.parse(await readFile('.market-desk/kr/universe.json','utf8'));
    for(const row of master.listings)names.set(row.symbol,row.name);
  }catch{}
  const holdings=account.holdings.map(({symbol,shares,closingRefKrw})=>{
    if(closingRefKrw<=0)throw Error();
    return {symbol,name:names.get(symbol)||symbol,shares,price:closingRefKrw};
  });
  const snapshot={kind:'stock-kis-readonly-v1',asOf:account.queriedAt,holdings};
  const tmp=join(root,randomUUID()+'.tmp');
  await writeFile(tmp,JSON.stringify(snapshot),{mode:0o600,flag:'wx',flush:true});
  await rename(tmp,join(root,'holdings.json'));
  console.log(JSON.stringify({day:seoulDay(new Date()),balanceVerified:true,snapshotSaved:true,orders:0}));
}
run().catch(()=>{console.error('잔고 갱신 보류. 조회 전용 연결과 파일을 확인하세요.');process.exitCode=2;});
