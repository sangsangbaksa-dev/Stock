// Codex 전용. 한국 시간 22:36 한 회차. 늦은 실행, 누락, 응답 유실 모두 재시도 금지.
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash, randomUUID} from 'node:crypto';
import {lstat, readFile, writeFile, rename} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {privateConfig} from './server.mjs';
import {withCachedMarketData} from './lib/kis.js';

const day=86400000;
export function slot(now,previous){
  const start=Math.floor(now/day)*day+((13*60+36)*60000);
  if(!Number.isSafeInteger(previous)||previous<=0||now<start||now>=start+60000)return null;
  const at=Math.max(start+30000,previous+day);
  return at<start+60000?{at,end:start+60000,date:new Date(start).toISOString().slice(0,10)}:null;
}

export async function rotate({dir,config,now=Date.now,wait=pause,send=fetch}){
  const file=join(dir,'token.json');
  const info=await lstat(file);
  if(!info.isFile()||info.nlink!==1||info.size>8192)throw Error();
  const raw=await readFile(file,'utf8'), old=JSON.parse(raw);
  const {appKey,appSecret}=config;
  const id=createHash('sha256').update(appKey+'\n'+appSecret).digest('hex').slice(0,24);
  if(old.v!==1||old.id!==id||!Number.isFinite(old.until))throw Error();
  const previousDate=new Date(now()-day).toISOString().slice(0,10);
  const previousMarker=join(dir,'codex-'+previousDate+'.once');
  const prior=await readFile(previousMarker,'utf8').catch(error=>{
    if(error.code!=='ENOENT')throw error;
    return '0';
  });
  if(!Number.isSafeInteger(old.attemptAt)||!/^\d+$/.test(prior))throw Error();
  const window=slot(now(),Math.max(old.attemptAt,Number(prior)));
  if(!window||old.until>window.at)return 'skipped';
  if(now()<window.at)await wait(window.at-now());
  if(now()<window.at||now()>=window.end)return 'skipped';
  const marker=join(dir,'codex-'+window.date+'.once');
  await writeFile(marker,String(now()),{flag:'wx',mode:0o600,flush:true});
  if(await readFile(file,'utf8')!==raw)throw Error();
  const attemptAt=now();
  if(attemptAt<window.at||attemptAt>=window.end)throw Error();
  const response=await send('https://openapi.koreainvestment.com:9443/oauth2/tokenP',{
    method:'POST',redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000),
    headers:{'content-type':'application/json; charset=utf-8'},
    body:JSON.stringify({grant_type:'client_credentials',appkey:appKey,appsecret:appSecret})
  });
  if(response.status!==200)throw Error();
  const data=await response.json(), token=data.access_token;
  const expires=Number(data.expires_in);
  if(data.error||data.error_code||typeof token!=='string'||!/^[\x21-\x7e]{1,4096}$/.test(token)||
    String(data.token_type).toLowerCase()!=='bearer'||!(expires>600&&expires<=86400))throw Error();
  const stamp=Date.parse(String(data.access_token_token_expired).replace(' ','T')+'+09:00');
  const until=Math.min(stamp,attemptAt+expires*1000)-600000;
  if(!(until>now())||await readFile(file,'utf8')!==raw)throw Error();
  const tmp=file+'.'+randomUUID()+'.tmp';
  await writeFile(tmp,JSON.stringify({v:1,id,token,until,attemptAt}),{flag:'wx',mode:0o600,flush:true});
  await rename(tmp,file);
  await withCachedMarketData({file,appKey,appSecret,now:now()},value=>{if(value!==token)throw Error();});
  return {attemptAt:new Date(attemptAt),until:new Date(until)};
}
async function run(){
  if(process.argv.length!==3||process.argv[2]!=='--codex-daily'||!slot(Date.now(),1))return 'skipped';
  const root=join(homedir(),'.market-desk-private'),dir=join(root,'desk-app');
  for(const path of [root,dir,join(root,'kis-vts')])if(!(await lstat(path)).isDirectory())throw Error();
  return rotate({dir,config:await privateConfig(root)});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  run().then(result=>console.log(JSON.stringify(result))).catch(()=>{console.error('KIS_RENEWAL_BLOCKED_OR_FAILED');process.exitCode=1;});
