import {open,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {auditKrxPaperInputs} from '../lib/krx-paper-input-audit.js';

const dayMs=86400000,kib=1024;
const argument='사용법: node scripts/krx-paper-input-audit.mjs <계획.json> (형식 출력: --example-plan)';
const localDay=n=>new Date(n).toISOString().slice(0,10);
function example(){
  // Illustrative weekdays ONLY. Not a source of exchange trading dates.
  const calendar={},rosterByDay={},firstDay='2024-12-02';
  for(let d=Date.parse('2024-10-28T00:00:00Z');d<=Date.parse('2024-12-06T00:00:00Z');d+=dayMs){
    const key=localDay(d),weekend=[0,6].includes(new Date(d).getUTCDay());
    calendar[key]=weekend?null:{open:'09:00',close:'15:30'};
    if(key>=firstDay&&!weekend)rosterByDay[key]=['999999'];
  }
  return {version:1,source:'synthetic',calendar,firstDay,rosterByDay};
}
let used=0;
async function readBounded(path,limit){
  const info=await lstat(path);
  if(!info.isFile()||info.size<2||info.size>limit||used+info.size>64*1024*kib)
    throw Error('파일 형식 또는 입력 용량을 확인하세요.');
  const h=await open(path,'r');
  try{
    const s=await h.stat();
    if(!s.isFile()||s.ino!==info.ino||s.dev!==info.dev||s.size!==info.size)throw Error('파일이 변경됐습니다.');
    used+=s.size;
    const bytes=Buffer.alloc(s.size+1);let n=0;
    while(n<bytes.length){
      const {bytesRead}=await h.read(bytes,n,bytes.length-n,null);if(!bytesRead)break;n+=bytesRead;
    }
    if(n!==s.size)throw Error('파일 크기가 달라졌습니다.');
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,n)));}
    catch{throw Error('원본 UTF-8 JSON을 읽을 수 없습니다.');}
  }finally{await h.close();}
}

try{
  const [path,...rest]=process.argv.slice(2);
  if(!path||rest.length)throw Error(argument);
  if(path==='--example-plan')console.log(JSON.stringify(example(),null,2));
  else{
    const root=join(resolve(process.env.MARKET_DESK_DIR||'.market-desk'),'kr'),plan=await readBounded(path,64*kib);
    if(!plan||plan.version!==1||Object.keys(plan).some(k=>!['version','source','calendar','firstDay','rosterByDay','rosterBySlot'].includes(k)))
      throw Error('계획 파일 v1 형식을 확인하세요.');
    const now=new Date(),packets=[],disclosureSnapshots=[],archiveErrors=[];
    const report=()=>auditKrxPaperInputs({...plan,packets,disclosureSnapshots},{now});
    const expected=report();
    for(const {day,slots} of expected.sessions){
      for(const {slotAt} of slots){
        const name=slotAt.slice(11,16).replace(':','')+'Z.json',slot=Date.parse(slotAt);
        if(slot>+now)continue;
        try{
          const p=await readBounded(join(root,day,name),2*1024*kib),checked=Date.parse(p?.draft?.checkedAt);
          // Archive name and record must name the identical half-hour, not just an in-range day.
          if(!(slot<=checked&&checked<slot+30*60000))throw Error('다른 회차');
          packets.push(p);
        }catch(e){if(e.code!=='ENOENT')archiveErrors.push({kind:'packet',slotAt});}
      }
    }
    for(let t=Date.parse(plan.firstDay+'T00:00:00Z')-6*dayMs;t<=Date.parse(expected.lastDay+'T00:00:00Z');t+=dayMs){
      const day=localDay(t);
      try{
        const snapshot=await readBounded(join(root,'disclosures',day+'.json'),2*1024*kib);
        if(snapshot?.day!==day||snapshot?.source!=='OpenDART'||!Array.isArray(snapshot.currentMaterial)||snapshot.currentMaterial.length>5000)
          throw Error('다른 공시 캡처');
        disclosureSnapshots.push(snapshot);
      }catch(e){if(e.code!=='ENOENT')archiveErrors.push({kind:'disclosure',day});}
    }
    const out=report();
    // Errors are explicit; keep the computed underlying coverage for diagnostics.
    const state=archiveErrors.length?'unreadable-archive':out.status;
    console.log(JSON.stringify({...out,archiveState:state,archiveErrors},null,2));
    if(state!=='inputs-covered'&&state!=='cash-no-symbols')process.exitCode=2;
  }
}catch(e){console.error(e.code?'로컬 원본 파일을 읽지 못했습니다.':e.message);process.exitCode=1;}
