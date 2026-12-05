// Separate local quote-only store. Never write to the scanner inbox, investment
// ledger, dashboard or a credentials environment. An existing capture is immutable.
import {randomUUID} from 'node:crypto';
import {lstatSync,openSync,fstatSync,readSync,closeSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {mkdir,lstat,open,link,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {inspectKisMinuteCapture} from './krx-kis-capture.js';
import {canCaptureKisQuote,fetchKisQuoteCapture,planKisQuoteCapture,sameKisQuoteGrant} from './krx-kis-readonly-capture.js';

const privateMode=info=>process.platform==='win32'||(info.mode&0o077)===0;
async function privateDir(dir,{create=false}={}){
  if(create){try{await mkdir(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}}
  const st=await lstat(dir);
  if(!st.isDirectory()||!privateMode(st))throw Error('시세 전용 비공개 로컬 폴더 및 접근 권한을 확인하세요.');
}
async function privateJson(path,limit){
  const s=await lstat(path);
  if(!s.isFile()||s.size<2||s.size>limit||!privateMode(s))throw Error('제한된 일반 파일·크기·개인 접근 권한을 확인하세요.');
  const h=await open(path,'r');
  try{
    const st=await h.stat();
    if(!st.isFile()||st.dev!==s.dev||st.ino!==s.ino||st.size!==s.size)throw Error('개인 파일이 변경됐습니다.');
    const bytes=Buffer.alloc(s.size+1);let used=0;
    while(used<bytes.length){
      const {bytesRead}=await h.read(bytes,used,bytes.length-used,null);
      if(!bytesRead)break;
      used+=bytesRead;
    }
    if(used!==s.size)throw Error('개인 파일이 변경됐습니다.');
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,used)));}
    catch{throw Error('로컬 JSON 형식을 확인하세요.');}
  }finally{await h.close();}
}
// Kept synchronous so a formerly valid grant cannot be revived by a pending
// filesystem turn between the last disk check/rate reservation and transport.
function readDispatchGrant(path){
  const limit=8192,info=lstatSync(path);
  if(!info.isFile()||!privateMode(info)||info.size<2||info.size>limit)throw Error('invalid-local-grant');
  const fd=openSync(path,'r');
  try{
    const clean=s=>s.isFile()&&privateMode(s)&&s.size===info.size&&s.dev===info.dev&&s.ino===info.ino&&
      s.mtimeMs===info.mtimeMs&&s.ctimeMs===info.ctimeMs;
    if(!clean(fstatSync(fd)))throw Error('invalid-local-grant');
    const bytes=Buffer.alloc(info.size+1);let read=0;
    while(read<bytes.length){const n=readSync(fd,bytes,read,bytes.length-read,null);if(!n)break;read+=n;}
    if(read!==info.size||!clean(fstatSync(fd))||!clean(lstatSync(path)))throw Error('invalid-local-grant');
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,read)));
  }finally{closeSync(fd);}
}
function reserve(dir,plan,now){
  const path=join(dir,'capture-attempts.sqlite');
  try{const s=lstatSync(path);if(!s.isFile())throw Error('조회 시도 기록 형식을 확인하세요.');}
  catch(e){if(e.code!=='ENOENT')throw e;}
  let db;
  try{
    db=new DatabaseSync(path,{timeout:0});
    db.exec('CREATE TABLE IF NOT EXISTS quote_attempts(stamp INTEGER NOT NULL, symbol TEXT NOT NULL, day TEXT NOT NULL, label TEXT NOT NULL)');
    db.exec('BEGIN IMMEDIATE');
    const t=+now,m=60000,d=86400000,mid=Math.floor((t+9*3600000)/d)*d-9*3600000;
    const last=db.prepare('SELECT MAX(stamp) AS t FROM quote_attempts').get().t;
    const daily=db.prepare('SELECT COUNT(*) AS n FROM quote_attempts WHERE stamp>=?').get(mid).n;
    const prior=db.prepare('SELECT COUNT(*) AS n, MAX(stamp) AS last FROM quote_attempts WHERE symbol=? AND day=? AND label=?').get(plan.symbol,plan.day,plan.fromLabel);
    if((last!=null&&t-last<2000)||daily>=260||prior.n>=2||(prior.n&&t-prior.last<5*m))
      throw Error('rate');
    // Reserve before transfer. A crashed process or unknown network outcome counts as an attempt.
    db.prepare('INSERT INTO quote_attempts(stamp,symbol,day,label) VALUES(?,?,?,?)').run(t,plan.symbol,plan.day,plan.fromLabel);
    db.exec('COMMIT');
  }catch{throw Error('조회 시도 제한·동시 작업·기록 상태를 확인하세요. 공급자에 요청하지 않았습니다.');}
  finally{db?.close();}
}

export async function collectLocalKisCapture(privateRoot,spec,{now=()=>new Date(),fetcher=globalThis.fetch}={}){
  const stamp=now(),plan=planKisQuoteCapture(spec,{now:stamp});
  await privateDir(privateRoot);
  const scope=join(privateRoot,'kis-quotes');await privateDir(scope);
  // Fail before reading a credential when the declared grant cannot cover the desired operation.
  const grantPath=join(scope,'authorization.json'),grant=await privateJson(grantPath,8192);
  const changed=()=>Error('로컬 시세 허가가 바뀌었거나 만료됐습니다. 시세 확인을 중단합니다.');
  const checkCurrent=(recentGrant,at,requested=plan)=>{
    if(!canCaptureKisQuote(recentGrant,requested,at)||!sameKisQuoteGrant(grant,recentGrant))throw changed();
  };
  const dispatchGrant=(at,requested)=>{
    let current;
    try{current=readDispatchGrant(grantPath);}catch{throw changed();}
    checkCurrent(current,at,requested);
  };
  if(!canCaptureKisQuote(grant,plan,stamp))throw Error('이 종목·기간·로컬 용도의 시세 허가가 확인되지 않았습니다.');
  const store=join(scope,'captures');await privateDir(store,{create:true});
  const dir=join(store,plan.day);await privateDir(dir,{create:true});
  const basename=plan.symbol+'-'+plan.fromLabel.replace(':','')+'.json',file=join(dir,basename);
  let capture;
  try{capture=await privateJson(file,512*1024);}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const summary=(mode,report)=>({mode,day:plan.day,symbol:plan.symbol,fromLabel:plan.fromLabel,
    file:'captures/'+plan.day+'/'+basename,status:report.status,receivedLabels:report.receivedLabels,observationOnly:true});
  if(capture!==undefined){
    const inspectedAt=now();
    dispatchGrant(inspectedAt,plan);
    const r=inspectKisMinuteCapture(capture,{now:inspectedAt});
    if(r.source!=='operator-export'||r.symbol!==plan.symbol||r.day!==plan.day||r.fromLabel!==plan.fromLabel)
      throw Error('기존 기록의 날짜·종목·구간이 다릅니다. 덮어쓰지 않습니다.');
    dispatchGrant(now(),plan);
    return summary('existing-local-capture',r);
  }
  const credentials=await privateJson(join(scope,'credential.json'),8192);
  const result=await fetchKisQuoteCapture(spec,{grant,credentials,now,fetcher,beforeDispatch:(request,at)=>{
    dispatchGrant(at,request);
    reserve(scope,request,at);
    // Proc or operator changes made during the transaction block the transport,
    // but the conservative attempt reservation is not removed.
    dispatchGrant(at,request);
  }});
  // Independent revocation can happen while HTTP is in flight. Never persist
  // on the strength of the old in-memory permission or a different grant.
  const permittedToPublish=()=>{
    const publishAt=now();
    dispatchGrant(publishAt,plan);
    if(+publishAt<Date.parse(result.inspection.lastReceivedAt))throw changed();
  };
  permittedToPublish();
  const tmp=join(dir,'.'+randomUUID()+'.tmp');
  try{
    await writeFile(tmp,JSON.stringify(result.capture)+'\n',{flag:'wx',mode:0o600});
    permittedToPublish();
    await link(tmp,file);
  }finally{await unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
  return summary('saved-local-capture',result.inspection);
}
