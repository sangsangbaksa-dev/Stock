// Offline selection from a locally attributed, frozen exchange-calendar dossier.
// Not a market-session receipt or a signature from the exchange.
import {createHash} from 'node:crypto';
import {validateKrxPaperWeekPlan} from './krx-paper-week.js';
const dayMs=86400000,hour=3600000,offset=9*hour;
const sha=b=>createHash('sha256').update(b).digest('hex');
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const date=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&
  new Date(Date.parse(s+'T00:00:00Z')).toISOString().slice(0,10)===s;
const stamp=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&
  new Date(s).toISOString()===s;
const label=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):(?:00|30)$/.test(s);
const name=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,47}$/.test(s);
const dayOf=n=>new Date(n+offset).toISOString().slice(0,10);
const next=s=>new Date(Date.parse(s+'T00:00:00Z')+dayMs).toISOString().slice(0,10);
const fail=s=>{throw Error(s);};
const trustedOrigin=s=>{
  if(typeof s!=='string'||s.length>2048)return false;
  try{
    const u=new URL(s);
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
      (u.hostname==='krx.co.kr'||u.hostname.endsWith('.krx.co.kr'))&&u.pathname!=='/'&&
      ![...u.searchParams.keys()].some(k=>/^(?:key|token|authorization|api_?key|secret)$/i.test(k));
  }catch{return false;}
};
export function parseKrxCalendarDossier(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<2||bytes.byteLength>256*1024)fail('invalid-calendar-dossier');
  let doc;
  try{doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{fail('invalid-calendar-dossier');}
  if(!exact(doc,['version','kind','source','capturedAt','sources','days'])||doc.version!==1||doc.kind!=='krx-local-calendar-dossier'||
      !['synthetic','operator-archive'].includes(doc.source)||!stamp(doc.capturedAt)||
      !Array.isArray(doc.sources)||!doc.sources.length||doc.sources.length>32||!Array.isArray(doc.days)||!doc.days.length||doc.days.length>370)
    fail('invalid-calendar-dossier');
  const sourceIds=new Set();
  for(const s of doc.sources){
    if(!exact(s,['id','publisher','url','sha256','observedAt','coversFrom','coversThrough'])||!name(s.id)||sourceIds.has(s.id)||
        typeof s.sha256!=='string'||!/^[a-f0-9]{64}$/.test(s.sha256)||!stamp(s.observedAt)||s.observedAt>doc.capturedAt||
        !date(s.coversFrom)||!date(s.coversThrough)||s.coversFrom>s.coversThrough||
        (doc.source==='synthetic'?(s.publisher!=='fixture'||s.url!==null):(s.publisher!=='KRX'||!trustedOrigin(s.url))))
      fail('invalid-calendar-source');
    sourceIds.add(s.id);
  }
  const unique=new Set();
  for(const r of doc.days){
    if(!object(r)||!date(r.day)||unique.has(r.day)||!['open','closed','unknown'].includes(r.state))fail('invalid-calendar-date');
    const keys=['day','state','refs',...(r.state==='open'?['open','close']:[])];
    if(!exact(r,keys)||!Array.isArray(r.refs)||r.refs.length>8||new Set(r.refs).size!==r.refs.length||
        !r.refs.every(id=>sourceIds.has(id))||(r.state==='unknown'?r.refs.length!==0:!r.refs.length))fail('invalid-calendar-date');
    if(r.state==='open'&&(!label(r.open)||!label(r.close)||r.open>=r.close||
        [0,6].includes(new Date(r.day+'T12:00:00Z').getUTCDay())))fail('unsupported-calendar-session');
    unique.add(r.day);
  }
  return doc;
}
export const encodeKrxPaperWeekPlan=plan=>Buffer.from(JSON.stringify(plan,null,2)+'\n','utf8');
export function buildKrxPaperWeekFromCalendar({dossierBytes,documentBytesById,weekId,evidenceDirectory,asOf=new Date(),afterCloseHours=24}){
  if(!(asOf instanceof Date)||!Number.isFinite(+asOf)||!Number.isSafeInteger(afterCloseHours)||afterCloseHours<1||afterCloseHours>168||
    !name(weekId)||!name(evidenceDirectory)||!object(documentBytesById))fail('invalid-calendar-plan-options');
  const dossier=parseKrxCalendarDossier(dossierBytes);
  if(Date.parse(dossier.capturedAt)>+asOf)fail('calendar-not-yet-observed');
  const dates=new Map(dossier.days.map(r=>[r.day,r])),sources=new Map(dossier.sources.map(s=>[s.id,s]));
  if(Object.keys(documentBytesById).length!==sources.size||Object.keys(documentBytesById).some(id=>!sources.has(id)))
    fail('calendar-source-digest-mismatch');
  let size=0;
  for(const s of sources.values()){
    const b=documentBytesById[s.id];
    if(!(b instanceof Uint8Array)||b.byteLength<1||b.byteLength>16*1024*1024||(size+=b.byteLength)>32*1024*1024||sha(b)!==s.sha256)
      fail('calendar-source-digest-mismatch');
  }
  const anchor=dayOf(+asOf),calendar={},trace=[];
  // Explicit closed dates (including weekends) are consumed, never guessed.
  for(let day=anchor,i=0;i<35&&Object.keys(calendar).length<5;i++,day=next(day)){
    const row=dates.get(day);
    if(!row||row.state==='unknown')fail('calendar-gap:'+day);
    if(row.refs.some(id=>{const s=sources.get(id);return day<s.coversFrom||day>s.coversThrough;}))fail('calendar-source-date-mismatch:'+day);
    let decision='documented-closed';
    if(row.state==='open'){
      const open=Date.parse(day+'T'+row.open+':00+09:00');
      if(open<=+asOf)decision='already-opened';
      else{calendar[day]={open:row.open,close:row.close};decision='selected';}
    }
    trace.push({day,decision,refs:[...row.refs]});
  }
  const selected=Object.keys(calendar);
  if(selected.length!==5)fail('five-documented-sessions-unavailable');
  const last=selected.at(-1),end=Date.parse(last+'T'+calendar[last].close+':00+09:00');
  const plan={version:1,kind:'krx-paper-week-plan',weekId,evidenceDirectory,calendar,expiresAt:new Date(end+afterCloseHours*hour).toISOString()};
  validateKrxPaperWeekPlan(plan); // Downstream date span, attributes, identifiers and bounded grace must agree.
  return {plan,selection:{version:1,kind:'krx-paper-week-calendar-selection',source:dossier.source,
    asOf:asOf.toISOString(),kstAnchor:anchor,dossierSha256:sha(dossierBytes),planSha256:sha(encodeKrxPaperWeekPlan(plan)),trace,
    sourceDigests:Object.fromEntries(dossier.sources.map(s=>[s.id,s.sha256])),
    semantics:'planned-sessions-not-observed-trading',schedulerActivated:false}};
}
