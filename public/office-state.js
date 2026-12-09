import {krxReviewRoles} from './krx-review-roles.js';

export const officeRoles=Object.freeze([
  {name:'session',label:'Claude Code 세션',model:'CLI',effort:null,task:'구독으로 시작한 프로젝트 터미널의 확인된 동작만 표시합니다.'},
  {name:'scheduled-normal',label:'일반 예약 관찰',model:'Sonnet',effort:null,task:'예약 실행에서 실제 일반 관찰 프로세스가 시작·종료한 신호를 표시합니다.'},
  {name:'scheduled-urgent',label:'긴급 예약 관찰',model:'Opus',effort:null,task:'예약 실행에서 실제 긴급 관찰 프로세스가 시작·종료한 신호를 표시합니다.'},
  ...Object.values(krxReviewRoles).filter(r=>r.name!=='kr:validate'),
]);
export const officeRole=new Map(officeRoles.map(r=>[r.name,r]));
export const eventLabels=Object.freeze({start:'시작',work:'작업 신호',idle:'다음 입력 대기',handoff:'인계 신호',end:'종료',error:'오류 신호'});
export const statusLabels=Object.freeze({idle:'대기',working:'작업 신호',walking:'자리로 이동',talking:'인계 신호',stopped:'종료',stale:'갱신 없음'});
const currentId=/^[a-z0-9_-]{1,48}$/i;
const scheduledRole=role=>role==='scheduled-normal'||role==='scheduled-urgent';
const scheduledKinds=new Set(['start','end','error']);
const actorId=/^(?:[a-f0-9]{16}|actor-[1-9][0-9]{0,2})$/;
const iso=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
export const officeStaleMs=90_000;
export const officeAllRuns='*';
export function readOfficeSnapshot(raw,receivedAt=Date.now()) {
  if(raw?.version!==1||raw.mode!=='live'||raw.source!=='claude-code-hooks'||!Array.isArray(raw.events)||raw.events.length>250)return null;
  if(raw.serverAt!==undefined&&!iso(raw.serverAt))return null;
  const captured=raw.serverAt?Date.parse(raw.serverAt):NaN;
  const ceiling=Number.isFinite(captured)?captured:Infinity;
  const events=[];
  for(const row of raw.events){
    if(!row||!officeRole.has(row.role)||typeof row.kind!=='string'||!Object.hasOwn(eventLabels,row.kind)||!iso(row.at)||
      typeof row.run!=='string'||!currentId.test(row.run)||(row.kind!=='handoff'&&row.target!==undefined)||
      Date.parse(row.at)>ceiling||(scheduledRole(row.role)&&!scheduledKinds.has(row.kind))||
      (row.kind==='handoff'&&(!officeRole.has(row.target)||scheduledRole(row.target)||row.role===row.target)))continue;
    if(row.actor!==undefined&&(typeof row.actor!=='string'||!actorId.test(row.actor)||row.role==='session'||row.role.startsWith('scheduled-')))continue;
    events.push({at:row.at,run:row.run,role:row.role,kind:row.kind,...(row.actor===undefined?{}:{actor:row.actor}),
      ...(row.kind==='handoff'?{target:row.target}:{})});
  }
  // The display observes a local collector, not a remote exchange clock. A
  // delayed snapshot can carry stale:false from when it was first captured.
  // Sort the allowlisted copy only; equal timestamps retain collector order.
  events.sort((a,b)=>a.at<b.at?-1:a.at>b.at?1:0);
  const latest=Date.parse(events.at(-1)?.at);
  const stale=raw.stale===true||!Number.isFinite(receivedAt)||!Number.isFinite(captured)||
    !Number.isFinite(latest)||captured>receivedAt+5000||receivedAt-latest>officeStaleMs||
    captured-latest>officeStaleMs;
  return {events,serverAt:raw.serverAt,stale};
}
export function officeRuns(events){
  const unique=new Map();
  // Server delivers oldest first. Equal timestamps use append order.
  for(const e of events)unique.set(e.run,e.at);
  return [...unique].sort((a,b)=>Date.parse(b[1])-Date.parse(a[1]));
}
const observing=status=>['working','walking','talking'].includes(status);
const actorPriority=status=>observing(status)?2:status==='stopped'?0:1;
function displayActor(step,now,stale){
  let status=step.status;
  const age=Math.max(0,now-Date.parse(step.at));
  if(stale&&status!=='stopped'||age>=officeStaleMs&&observing(status))status='stale';
  else if(status==='walking'&&age>=3500)status='working';
  else if(status==='talking'&&age>=9000)status='idle';
  return {...step,status};
}

export function reduceOffice(events,{mode='waiting',run,now=Date.now(),stale=false}={}){
  const timeOrder=(a,b)=>Date.parse(a.at)-Date.parse(b.at);
  if(run===officeAllRuns){
    const timeline=events.filter(e=>Number.isFinite(Date.parse(e.at))&&Date.parse(e.at)<=now).sort(timeOrder);
    const byRun=new Map();
    for(const e of timeline){
      if(!byRun.has(e.run))byRun.set(e.run,[]);
      byRun.get(e.run).push(e);
    }
    const views=[...byRun].map(([id,slice])=>reduceOffice(slice,{mode,run:id,now,stale}));
    const active=a=>Number(observing(a.status));
    const agents=officeRoles.map((r,index)=>{
      const choices=views.map(view=>view.agents[index]).filter(a=>a.at);
      return choices.sort((a,b)=>active(b)-active(a)||Date.parse(b.at)-Date.parse(a.at))[0]??
        {role:r.name,label:r.label,status:'idle',at:null,error:false};
    });
    const lastHandoff=views.flatMap(v=>v.lastHandoff?[v.lastHandoff]:[]).sort(timeOrder).at(-1)??null;
    return {agents,events:timeline,mode,lastHandoff};
  }
  const selected=events.filter(e=>e.run===run&&Number.isFinite(Date.parse(e.at))&&Date.parse(e.at)<=now).sort(timeOrder);
  const activity=new Map();let lastHandoff=null;
  for(const e of selected){
    if(e.role==='session'&&e.kind==='end'){
      for(const actors of activity.values()){
        for(const [actor,step] of actors)actors.set(actor,{...step,status:'stopped',at:e.at});
      }
      lastHandoff=null;
    }
    const actors=activity.get(e.role)??new Map();
    activity.set(e.role,actors);
    const actor=e.actor??''; // Legacy events collapsed this role to one unnamed actor.
    if(e.kind==='handoff'){
      lastHandoff={from:e.role,to:e.target,at:e.at};
      actors.set(actor,{status:'talking',at:e.at});
      continue;
    }
    const status=e.kind==='start'?(e.role==='session'?'idle':'walking'):
      e.kind==='work'?'working':e.kind==='idle'?'idle':'stopped';
    actors.set(actor,{status,at:e.at,error:e.kind==='error'});
  }
  const agents=officeRoles.map(r=>{
    const actors=activity.get(r.name);
    // Ending one actor does not hide another active or unresolved actor in the same role.
    const step=actors&&[...actors.values()].map(a=>displayActor(a,now,stale))
      .sort((a,b)=>actorPriority(b.status)-actorPriority(a.status)||Date.parse(b.at)-Date.parse(a.at)).at(0);
    return {role:r.name,label:r.label,status:step?.status??'idle',at:step?.at??null,error:step?.error??false};
  });
  if(lastHandoff&&(stale||now-Date.parse(lastHandoff.at)>=9000))lastHandoff=null;
  return {agents,events:selected,mode,lastHandoff};
}
const demoPlan=[
  [0,'session','start'],[1,'krx-review-coordinator','start'],[3,'krx-review-coordinator','work'],
  [5,'krx-review-coordinator','handoff','debate-triage'],[6,'debate-triage','start'],[8,'debate-triage','work'],
  [11,'debate-triage','handoff','krx-debate-pro'],[12,'krx-debate-pro','start'],[13,'krx-debate-con','start'],
  [15,'krx-debate-pro','work'],[16,'krx-debate-con','work'],[19,'krx-debate-con','handoff','evidence-juror'],
  [20,'evidence-juror','start'],[21,'risk-juror','start'],[22,'countercase-juror','start'],
  [24,'risk-juror','work'],[26,'evidence-juror','work'],[28,'countercase-juror','handoff','final-judge'],
  [29,'final-judge','start'],[31,'final-judge','work'],[36,'final-judge','end'],[39,'session','end'],
];
export const officeDemoSeconds=39;
export function officeDemoEvents(epoch,elapsedSeconds){
  return demoPlan.filter(([s])=>s<=elapsedSeconds).map(([s,role,kind,target])=>({
    at:new Date(epoch+s*1000).toISOString(),role,kind,run:'demo',...(target?{target}:{}),
  }));
}
export function officeIsLoopback(location){
  return location?.protocol==='http:'&&location.hostname==='127.0.0.1'&&location.port==='4397';
}

export const officeReplayByteLimit=64*1024;
const replayKind='market-desk-office-replay';
/** Export bounded allowlisted event metadata; replace installation run IDs with file-local aliases. */
export function makeOfficeReplay(snapshot){
  if(!snapshot||!iso(snapshot.serverAt)||!Array.isArray(snapshot.events))return null;
  const current=readOfficeSnapshot({version:1,mode:'live',source:'claude-code-hooks',serverAt:snapshot.serverAt,events:snapshot.events});
  if(!current?.events.length)return null;
  const aliases=new Map(),actors=new Map();
  const events=current.events.filter(e=>Date.parse(e.at)<=Date.parse(current.serverAt)).slice(-120).map(e=>{
    if(!aliases.has(e.run))aliases.set(e.run,'run-'+(aliases.size+1));
    const actorKey=e.actor&&[e.run,e.role,e.actor].join(':');
    if(actorKey&&!actors.has(actorKey))actors.set(actorKey,'actor-'+(actors.size+1));
    return {...e,run:aliases.get(e.run),...(actorKey?{actor:actors.get(actorKey)}:{})};
  });
  return events.length?{version:1,kind:replayKind,recordedAt:current.serverAt,events}:null;
}
export function readOfficeReplay(raw){
  if(raw?.version!==1||raw.kind!==replayKind||!iso(raw.recordedAt)||
    !Array.isArray(raw.events)||!raw.events.length||raw.events.length>120)return null;
  const data=makeOfficeReplay({events:raw.events,serverAt:raw.recordedAt});
  return data?.events.length===raw.events.length?data:null;
}

/** Pin what the observer actually saw. Refreshes must not silently move a
 * replay to the present, join a newly arrived event, or switch its session. */
export function pinOfficeReplay(state,run,event) {
  if(typeof run!=='string'||!state?.events?.length||!event||!iso(event.at))return null;
  const key=JSON.stringify(event);
  let index=state.events.indexOf(event);
  if(index<0)index=state.events.findLastIndex(row=>JSON.stringify(row)===key);
  if(index<0)return null;
  const observed=state.events[index];
  const input=state.events.slice(0,index+1);
  return {key,at:observed.at,run,visible:reduceOffice(input,{
    mode:'replay',run,now:Date.parse(observed.at),stale:false,
  })};
}
