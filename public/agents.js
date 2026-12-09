// Agent observatory controller: one playhead drives the 3D orbit, the 2D map,
// the swimlane timeline and the feed. No network except the loopback stream.
import {STATIONS,stationById,TEAMS,STATUS_TEXT,DEMO_SECONDS,demoEvents,agentLiveFrame,liveStationStatus,stateAt,formatClock} from './agents-state.js';
import {createAgentScene} from './agents-scene.js';
import {createAgentMap,createTimeline,renderFeed} from './agents-map.js';
import {officeIsLoopback,readOfficeReplay,officeStaleMs} from './office-state.js';

const $=id=>document.getElementById(id);
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const loopback=officeIsLoopback(location);

let mode='demo',events=demoEvents(),duration=DEMO_SECONDS,t=0,playing=!reduced,speed=1,selected=null,liveStart=0,timer=0;

const scene=createAgentScene($('ag-canvas'),{labels:$('ag-labels'),onSelect:id=>select(id,'3d'),reducedMotion:reduced});
if(!scene){$('ag-canvas').hidden=true;$('ag-labels').hidden=true;$('ag-nogl').hidden=false;}
const map=createAgentMap($('ag-map'),{onSelect:id=>select(id,'2d')});
const timeline=createTimeline($('ag-timeline'),{onSeek:v=>{t=v;if(mode==='live')mode='live';draw(true);}});
timeline.setEvents(events,duration);

function status(text,error=false){$('ag-status').textContent=text;$('ag-status').toggleAttribute('data-error',error);}

function select(id,from){
  selected=id&&stationById.has(id)?id:null;
  if(from!=='3d')scene?.select(selected);
  map.select(selected);
  renderDetail();
}
function renderDetail(){
  const box=$('ag-detail');
  if(!selected){return;}
  const s=stationById.get(selected),info=current?.status.get(selected);
  box.replaceChildren();
  const eyebrow=document.createElement('p');eyebrow.className='ag-eyebrow';eyebrow.textContent=TEAMS[s.team].label+' · '+s.model;
  const h=document.createElement('h3');h.textContent=s.label;h.dataset.team=s.team;
  const st=document.createElement('p');st.className='ag-detail-status';st.dataset.status=info?.status??'idle';
  st.textContent=(STATUS_TEXT[info?.status??'idle'])+(info?.work?` · 작업 신호 ${info.work}`:'')+(info?.handoffs?` · 인계 ${info.handoffs}`:'');
  const task=document.createElement('p');task.className='ag-muted';task.textContent=s.task;
  box.append(eyebrow,h,st,task);
  if(info?.note){const n=document.createElement('blockquote');n.textContent=info.note;box.append(n);}
}

let liveStations=null,current=null,lastKey='';
function draw(force=false){
  current=stateAt(events,t,mode==='live'?liveStations:null);
  const key=current.count+':'+current.flights.map(f=>f.progress.toFixed(2)).join(',');
  scene?.setState(current);
  if(force||key!==lastKey){
    lastKey=key;
    map.update(current);
    renderFeed($('ag-feed'),events,t);
    let work=0,handoffs=0;for(const v of current.status.values()){work+=v.work;handoffs+=v.handoffs;}
    $('kpi-active').textContent=current.active;$('kpi-handoffs').textContent=handoffs;$('kpi-work').textContent=work;
    if(selected)renderDetail();
  }
  $('kpi-clock').textContent=formatClock(t);
  $('ag-time').textContent=formatClock(t)+' / '+formatClock(duration);
  $('ag-scrub').value=String(Math.round(t/duration*1000));
  timeline.setTime(t);
}

let lastFrame=0;
function tick(now){
  requestAnimationFrame(tick);
  const dt=lastFrame?Math.min(0.1,(now-lastFrame)/1000):0;lastFrame=now;
  if(mode==='live'){const now=Date.now();expireLive(now);t=Math.max(0,(now-liveStart)/1000);duration=Math.max(duration,t);draw();return;}
  if(playing){
    t+=dt*speed;
    if(t>duration+2){t=0;lastKey='';}
    draw();
  }
}
requestAnimationFrame(tick);

function setPlaying(on){
  playing=on;$('ag-play').textContent=on?'❚❚':'▶';$('ag-play').setAttribute('aria-label',on?'일시정지':'재생');
}
$('ag-play').addEventListener('click',()=>setPlaying(!playing));
$('ag-restart').addEventListener('click',()=>{t=0;lastKey='';setPlaying(true);draw(true);});
$('ag-scrub').addEventListener('input',e=>{t=+e.target.value/1000*duration;draw(true);});
$('ag-speed').addEventListener('change',e=>{speed=+e.target.value;});
$('ag-rotate').addEventListener('click',e=>{const on=e.currentTarget.getAttribute('aria-pressed')!=='true';e.currentTarget.setAttribute('aria-pressed',String(on));scene?.setAutoRotate(on);});
$('ag-reset').addEventListener('click',()=>{scene?.reset();select(null);$('ag-rotate').setAttribute('aria-pressed',String(!reduced));});
document.addEventListener('keydown',e=>{
  if(e.target.closest('input,select,textarea'))return;
  if(e.key===' '&&e.target===document.body){e.preventDefault();setPlaying(!playing);}
  if(e.key==='Escape')select(null);
});

function setMode(next){
  mode=next;clearTimeout(timer);pollEpoch++;
  for(const b of document.querySelectorAll('.ag-mode'))b.setAttribute('aria-pressed',String(b.dataset.mode===next));
  $('ag-mode-text').textContent=next==='demo'?'DEMO':next==='live'?'LIVE':'REPLAY';
  document.body.dataset.mode=next;
}
function load(nextEvents,total,message){
  events=nextEvents;duration=Math.max(1,total);t=0;lastKey='';
  timeline.setEvents(events,duration);status(message);draw(true);
}
let pollEpoch=0;
function clearLive(message,error=false){
  liveStart=Date.now();liveStations=null;
  load([],1,message);if(error)status(message,true);
}
function expireLive(now){
  const latest=events.at(-1);
  if(latest&&now-Date.parse(latest.at)>=officeStaleMs){
    clearLive('오래된 관측 기록 '+events.length+'건 · 현재 활동은 확인할 수 없습니다.');
    return true;
  }
  return false;
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden||mode!=='live'||!events.length)return;
  const now=Date.now();
  if(!expireLive(now)){
    liveStations=liveStationStatus(events,now);
    t=Math.max(0,(now-liveStart)/1000);duration=Math.max(duration,t);
    draw(true);
  }
});
async function poll(epoch){
  if(mode!=='live'||epoch!==pollEpoch)return;
  try{
    const r=await fetch('/office-state',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(4000)});
    if(!r.ok)throw Error();
    const frame=agentLiveFrame(await r.json());
    if(mode!=='live'||epoch!==pollEpoch)return;
    if(!frame)throw Error();
    const next=frame.events;
    if(next.length&&frame.stale){
      clearLive('오래된 관측 기록 '+next.length+'건 · 현재 활동은 확인할 수 없습니다.');
      return;
    }
    if(next.length){
      const first=Date.parse(next[0].at);liveStart=first;
      liveStations=frame.stations;lastKey='';events=next;duration=Math.max(30,(Date.now()-first)/1000);timeline.setEvents(events,duration);
      status(`실시간 · 최근 30분 신호 ${next.length}건. 대화 내용은 받지 않습니다.`);
    }else clearLive('실시간 연결됨 · 아직 받은 신호가 없습니다. 두 번째 터미널에서 claude --agent krx-review-coordinator를 실행하세요.');
  }catch{
    if(mode==='live'&&epoch===pollEpoch)clearLive('로컬 수집기에 연결하지 못했습니다. npm run kr:office가 실행 중인지 확인하세요.',true);
  }finally{
    if(mode==='live'&&epoch===pollEpoch)timer=setTimeout(()=>poll(epoch),2000);
  }
}
for(const b of document.querySelectorAll('.ag-mode')){
  b.addEventListener('click',()=>{
    const m=b.dataset.mode;
    if(m==='demo'){setMode('demo');load(demoEvents(),DEMO_SECONDS,'가상 회차를 재생합니다. 실제 시세·주문·모델 응답이 아닙니다.');setPlaying(!reduced);}
    else if(m==='live'){
      if(!loopback){status('실시간은 kr:office를 켠 PC에서 http://127.0.0.1:4397/agents.html로 열 때만 됩니다. 공개 사이트는 PC 기록을 읽지 않습니다.',true);return;}
      setMode('live');clearLive('로컬 수집기의 첫 신호를 기다립니다.');poll(pollEpoch);
    }else $('ag-file').click();
  });
}
$('ag-file').addEventListener('change',async e=>{
  const file=e.target.files?.[0];e.target.value='';
  if(!file)return;
  if(file.size>64*1024){status('64 KB 이하 관측 기록 JSON만 열 수 있습니다.',true);return;}
  try{
    const data=readOfficeReplay(JSON.parse(await file.text()));
    if(!data)throw Error();
    const first=Date.parse(data.events[0].at);
    const rows=data.events.map(ev=>({...ev,t:(Date.parse(ev.at)-first)/1000,note:''}));
    setMode('file');load(rows,rows.at(-1).t+3,`기록 파일 · 신호 ${rows.length}건을 이 탭에서만 재생합니다.`);setPlaying(true);
  }catch{status('이전에 내보낸 관측 기록 JSON인지 확인하세요.',true);}
});

setMode('demo');setPlaying(!reduced);draw(true);
if(reduced){t=26;draw(true);status('동작 줄이기 설정에 맞춰 정지 화면으로 보여 줍니다. 재생 버튼으로 시작할 수 있습니다.');}
// Pre-select the hub so the side card isn't empty on first paint.
select('krx-review-coordinator');
export {STATIONS};
