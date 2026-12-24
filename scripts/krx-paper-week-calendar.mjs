import {lstat,mkdir,open,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {buildKrxPaperWeekFromCalendar,encodeKrxPaperWeekPlan,parseKrxCalendarDossier} from '../lib/krx-paper-week-calendar.js';

const help='사용법: node scripts/krx-paper-week-calendar.mjs <달력.json> <원본문서폴더> <새출력폴더> <week-id> <evidence-dir> [--grace-hours=24] [--fixture-as-of=UTC]';
// 오류 코드는 그대로 두고 무엇을 고칠지 앞에 붙인다.
const hints=[
  [/^calendar-gap:(.+)$/,m=>m[1]+' 자료가 없거나 미확인이에요. 휴장일도 closed로 참조와 함께 적으세요.'],
  [/^calendar-source-date-mismatch:(.+)$/,m=>m[1]+'이 참조한 문서의 기간 밖이에요. coversFrom·coversThrough를 확인하세요.'],
  [/^calendar-source-digest-mismatch$/,()=>'원본 문서와 달력에 적은 SHA-256이 달라요. 문서를 다시 받았다면 해시도 새로 적으세요.'],
  [/^calendar-not-yet-observed$/,()=>'capturedAt이 지금보다 늦어요. PC 시각과 확인 시각을 살펴보세요.'],
  [/^five-documented-sessions-unavailable$/,()=>'앞으로 35일 안에 확인된 거래일 5일이 없어요.'],
  [/^invalid-calendar-/,()=>'달력 파일 형식이 맞지 않아요. docs/krx-paper-week-calendar.md의 예시와 맞춰 보세요.'],
];
const explain=message=>{
  for(const [code,text] of hints){const match=code.exec(message);if(match)return text(match)+' ('+message+')';}
  return message;
};
async function bounded(path,max){
  const s=await lstat(path);
  if(!s.isFile()||!s.size||s.size>max)throw Error('invalid-calendar-file');
  const h=await open(path,'r');
  try{
    const info=await h.stat();if(!info.isFile()||info.dev!==s.dev||info.ino!==s.ino||info.size!==s.size)throw Error('calendar-file-changed');
    const bytes=Buffer.alloc(s.size+1);let n=0;
    while(n<bytes.length){const {bytesRead}=await h.read(bytes,n,bytes.length-n,null);if(!bytesRead)break;n+=bytesRead;}
    if(n!==s.size)throw Error('calendar-file-changed');
    return bytes.subarray(0,n);
  }finally{await h.close();}
}
try{
  const [file,docPath,output,weekId,evidenceDirectory,...flags]=process.argv.slice(2);
  if(!file||!docPath||!output||!weekId||!evidenceDirectory)throw Error(help);
  let afterCloseHours=24,asOf=new Date(),seen=new Set();
  for(const flag of flags){
    const g=/^--grace-hours=(\d{1,3})$/.exec(flag),a=/^--fixture-as-of=(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)$/.exec(flag);
    const key=g?'grace':a?'asOf':null;
    if(!key||seen.has(key))throw Error(help);seen.add(key);
    if(g)afterCloseHours=Number(g[1]);
    if(a){asOf=new Date(a[1]);if(!Number.isFinite(+asOf)||asOf.toISOString()!==a[1])throw Error(help);}
  }
  const dossierBytes=await bounded(resolve(file),256*1024),doc=parseKrxCalendarDossier(dossierBytes),documentBytesById=Object.create(null);
  if(doc.source!=='synthetic'&&seen.has('asOf'))throw Error('fixture-time-is-synthetic-only');
  const documents=resolve(docPath);
  if(!(await lstat(documents)).isDirectory())throw Error('invalid-calendar-reference-directory');
  let available=32*1024*1024;
  for(const s of doc.sources){
    const bytes=await bounded(join(documents,s.id+'.bin'),Math.min(16*1024*1024,available));available-=bytes.byteLength;
    documentBytesById[s.id]=bytes;
  }
  const {plan,selection}=buildKrxPaperWeekFromCalendar({dossierBytes,documentBytesById,weekId,evidenceDirectory,asOf,afterCloseHours});
  const dir=resolve(output);
  // Refuse to replace files. Publish the selection receipt before the runnable plan;
  // no CLI invocation ever installs a task or runs a replay.
  await mkdir(dir,{mode:0o700});
  await writeFile(join(dir,'selection.json'),JSON.stringify(selection,null,2)+'\n',{mode:0o600,flag:'wx'});
  await writeFile(join(dir,'plan.json'),encodeKrxPaperWeekPlan(plan),{mode:0o600,flag:'wx'});
  console.log(JSON.stringify({mode:'offline-plan-created',source:selection.source,selectedDays:Object.keys(plan.calendar),
    expiresAt:plan.expiresAt,manifestSha256:selection.planSha256,schedulerActivated:false}));
}catch(e){console.error(e.code==='EEXIST'?'출력 폴더가 이미 있습니다. 새 폴더 이름을 지정하세요.':e.code?'로컬 달력 원본 파일을 확인하세요.':explain(e.message));process.exitCode=1;}
