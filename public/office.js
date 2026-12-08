import {mountOfficeTerminal,officeSignalFocus} from './office-terminal.js';
import {mountOfficeChat} from './office-chat.js';
import {mountOfficeScene} from './office-scene.js';
import {officeRoles,officeRole,eventLabels,statusLabels,readOfficeSnapshot,officeRuns,reduceOffice,officeAllRuns,pinOfficeReplay,
  officeDemoEvents,officeDemoSeconds,officeIsLoopback,officeReplayByteLimit,makeOfficeReplay,readOfficeReplay} from './office-state.js';

export function startOffice(doc,win,{fetcher=win.fetch.bind(win),makeScene=mountOfficeScene,makeArrival=null}={}){
  const el=id=>doc.getElementById('office-'+id);
  const kst=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const time=x=>kst.format(new Date(x));
  const loopback=officeIsLoopback(win.location), btn=new Map();
  let mode=loopback?'live':'waiting',selected='session',current=null,received=0,runOverride='',replay=null,disposed=false;
  let imported=null,fileRequest=0,demoOrigin=null;
  let demoEpoch=0,demoMillis=0,clockAnchor=0,demoPaused=false,requesting=false,healthy=false,controller;
  let lastRenderedLog=null,lastRunList=null;
  const stateText=(node,msg)=>{if(node.textContent!==msg)node.textContent=msg;};
  const views=['scene','plan','terminal','stack'];
  let plan=null,planLoading=false,scene=null,stack=null,stackLoading=false,orbit=null;
  const orbitPreferences={speed:'fast',paused:false};
  const orbitRoles=visible=>visible?.agents.filter(a=>a.at).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).map(a=>({id:a.role,label:officeRole.get(a.role)?.label??a.role,
    status:a.error?'blocked':a.status==='working'?'active':a.status==='talking'?'review':a.status==='stopped'?'complete':'idle'}))??[];
  let facility=null;
  let view='scene',replaySource=null,rendered={visible:null,run:null},arrival=null;
  const setView=(next,{save=false,focus=false,showOrbit=false}={})=>{
    view=next;
    const breadcrumb=el('facility-return'),facilityLabel=el('facility-room');
    if(breadcrumb)breadcrumb.hidden=next==='scene';
    if(facilityLabel){
      const rooms={plan:'1F / 로비 안내',stack:'2F / 리서치 관제',terminal:'3F / 분석 터미널'};
      facilityLabel.textContent=rooms[next]??'';
    }
    el('scene-view').hidden=next!=='scene';el('terminal').hidden=next!=='terminal';
    el('plan').hidden=next!=='plan';el('stack').hidden=next!=='stack';
    el('view-scene').setAttribute('aria-pressed',String(next==='scene'));
    if(save){
      const url=new URL(win.location.href);
      if(next!=='scene')url.searchParams.set('view',next);
      else if(views.slice(1).includes(url.searchParams.get('view')))url.searchParams.delete('view');
      if(next==='stack'&&showOrbit)url.searchParams.set('visual','3d');
      else if(next!=='stack'&&url.searchParams.get('visual')==='3d')url.searchParams.delete('visual');
      win.history.replaceState(null,'',url);
    }
    if(focus&&next==='scene')el('view-'+next).focus();
    if(focus&&next!=='scene')el('facility-close')?.focus();
    if(next==='plan'&&!plan&&!planLoading){
      planLoading=true;
      void import('./office-plan.js').then(({mountOfficePlan})=>{
        if(disposed)return;
        el('plan').replaceChildren();
        plan=mountOfficePlan(el('plan'),{onSelect:select,onOffice(role){
          setView('scene',{save:true,focus:true});select(role);scene?.focusRole?.(role);
        }});render();
      }).catch(()=>{planLoading=false;el('plan').textContent='배치도를 불러오지 못했습니다. 다른 보기에서 돌아와 다시 시도하세요.';});
    }
    if(next==='stack'&&showOrbit&&stack)void stack.setMode('3d');
    if(next==='stack'&&!stack&&!stackLoading){
      stackLoading=true;
      void import('./office-research-stack.js').then(({mountOfficeResearchStack})=>{
        if(disposed)return;
        el('stack').replaceChildren();
        stack=mountOfficeResearchStack(el('stack'),{initialView:new URL(win.location.href).searchParams.get('visual'),async mount3D(host){
          const {mountOfficeOrbit}=await import('./office-orbit.js');
          if(disposed||!host.isConnected)return;
          const instance=mountOfficeOrbit(host,{win,preferences:orbitPreferences});
          orbit=instance;instance.update({roles:orbitRoles(rendered.visible)});
          return ()=>{if(orbit===instance)orbit=null;instance.dispose();};
        }});render();
      }).catch(()=>{stackLoading=false;el('stack').textContent='리서치 관제 화면을 불러오지 못했습니다.';});
    }
    if(next==='scene'&&!scene)scene=makeScene(el('scene'),{onSelect:select,onInspect:role=>chat?.openDM(role),
      onFacility(room){facility=room;setView(room.view,{save:true,focus:true,showOrbit:room.view==='stack'});}
    });
    if(rendered.visible)render();
    arrival?.sync();
  };
  const logFocus=officeSignalFocus(el('events'),el('filter'));
  const terminal=mountOfficeTerminal(el('terminal'),{
    onSelect(role){select(role);terminal.focusRole(role);},
    onOffice(role){setView('scene',{save:true,focus:true});select(role);scene.focusRole?.(role);},
    onEvent(event,source){inspectEvent(event,source);},
  });
  function returnToBuilding(){
    const restore=facility;facility=null;setView('scene',{save:true,focus:true});
    if(restore)scene?.returnToBuilding?.();
  }
  el('facility-close')?.addEventListener('click',returnToBuilding);
  for(const key of views)el('view-'+key).addEventListener('click',()=>{
    if(key==='scene'&&view!=='scene')returnToBuilding();
    else if(key!==view){facility=null;setView(key,{save:true,focus:true,showOrbit:key==='stack'});}
  });
  const chat=el('chat')?mountOfficeChat(el('chat')):null;
  const initial=new URL(win.location.href).searchParams.get('view');
  setView(views.includes(initial)?initial:'scene');
  arrival=makeArrival?.(el('scene'),{win,fetcher,ready:()=>!disposed&&mode==='live'&&!replay&&view==='scene'});
  const localLink=el('local-link');
  if(loopback){
    localLink.hidden=true;el('live').hidden=false;
    const production='https://stock-market-desk-phi.vercel.app';
    for(const link of doc.querySelectorAll('[data-office-public]'))link.href=production+link.getAttribute('href');
  }
  el('copy-address').addEventListener('click',async()=>{
    try{await win.navigator.clipboard.writeText(el('local-url').textContent);stateText(el('copy-status'),'복사했습니다. 브라우저 주소창에 붙여넣으세요.');}
    catch{stateText(el('copy-status'),'위 주소를 직접 선택해 복사하세요.');}
  });
  for(const role of officeRoles){
    const item=doc.createElement('li'),button=doc.createElement('button'),title=doc.createElement('span'),mark=doc.createElement('small');
    button.type='button';title.textContent=role.label;button.append(title,mark);item.append(button);
    button.addEventListener('click',()=>select(role.name));btn.set(role.name,{button,mark});el('roles').append(item);
  }
  function select(role){
    if(!officeRole.has(role))return;
    selected=role;render();
  }
  function inspectEvent(event,resolveSource){
    const next=pinOfficeReplay(rendered.visible,rendered.run,event);
    if(!next)return;
    replay=next;replaySource=resolveSource;selected=event.role;render();
    el('replay-exit').focus();
  }
  function selectedEvents(){
    if(mode==='demo'){
      if(!demoPaused)demoMillis=Math.min(officeDemoSeconds*1000,demoMillis+Math.max(0,Date.now()-clockAnchor));
      clockAnchor=Date.now();
      return {events:officeDemoEvents(demoEpoch,demoMillis/1000),now:demoEpoch+demoMillis,stale:false};
    }
    if(mode==='file')return {events:imported.events,now:Date.parse(imported.recordedAt),stale:false};
    const elapsed=Math.max(0,Date.now()-received);
    const now=current?.serverAt?Date.parse(current.serverAt)+elapsed:Date.now();
    return {events:current?.events??[],now,
      stale:!healthy||current?.stale===true||elapsed>6500};
  }
  function render(){
    if(disposed)return;
    arrival?.sync();
    const {events,now,stale}=selectedEvents(),runs=officeRuns(events);
    const all=['live','file'].includes(mode)&&runOverride===officeAllRuns&&runs.length>1;
    const run=all?officeAllRuns:runs.some(([id])=>id===runOverride)?runOverride:runs[0]?.[0];
    const [recentRun]=runs;
    const history=mode==='live'&&!all&&run&&run!==recentRun?.[0];
    const state=reduceOffice(events,{mode,run,now,stale:mode==='file'||mode==='live'&&(stale||history)});
    const visible=replay?.visible??state;
    const visibleRun=replay?.run??run;
    rendered={visible,run:visibleRun};
    el('replay').hidden=!replay;
    if(replay)stateText(el('replay-label'),(mode==='demo'?'예시':'기록')+' 고정 재생 · '+time(replay.at)+' (한국시간)');
    const recent=state.events.at(-1);
    const recentScheduled=recent?.role?.startsWith('scheduled-');
    const terminalEvent=recent?.role==='session'||recentScheduled;
    const closed=!all&&terminalEvent&&recent.kind==='end',problem=!all&&terminalEvent&&recent.kind==='error';
    const sessionIdle=recent?.role==='session'&&['start','idle'].includes(recent.kind);
    const active=state.agents.some(a=>['working','walking','talking'].includes(a.status));
    const badge=el('mode');
    const liveBadge=mode==='live'?(history?'이전 세션 기록':!healthy?'연결 대기':!recent?'연결됨 · 이벤트 대기':stale?'갱신 없음 · 이전 기록':closed?'종료 · 기록':problem?'오류 · 기록':all&&!active?'연결됨 · 전체 기록':all?'실시간 · 전체 세션':sessionIdle?'연결됨 · 세션 대기':'실시간 · 로컬 Claude Code'):'공개 화면 · 데모 대기';
    badge.dataset.mode=mode==='file'||mode==='demo'||replay?'demo':mode==='live'&&healthy&&!stale&&!history&&!!recent&&!closed&&!problem&&(all?active:!sessionIdle)?'live':'waiting';
    stateText(badge,replay?(mode==='demo'?'모의 데모 · 시점 보기':'기록 재생 · 실시간 아님'):mode==='file'?'기록 파일 · 실시간 아님':mode==='demo'?'모의 데모 · 실제 데이터 아님':liveBadge);
    stateText(el('source'),replay?'선택한 시점까지 관측된 신호만 표시합니다. 새 신호를 보려면 현재로 돌아가세요.':mode==='demo'?'아래는 예시 회차입니다. 실제 Claude 호출·시세·주문과 무관합니다.':
      mode==='file'?'이 파일은 이 탭에서만 읽습니다. 기록을 받은 시각 '+time(imported.recordedAt)+' (한국시간). 현재 Claude 작업을 보여주는 것이 아닙니다.':
      mode!=='live'?'공개 화면에는 실제 Claude 기록이 없습니다. 데모를 재생하거나 연결한 PC에서 실시간 화면을 여세요.':
      !recent?'아직 확인된 Claude Code 이벤트가 없습니다. 프로젝트 터미널에서 후크를 켰는지 확인하세요.':
      (history?'이전 세션 기록 · ':stale?'새 신호 없음 · ':closed?'종료 · ':problem?'오류 신호 · ':all?'서로 다른 세션의 관측 신호 · ':recentScheduled?'로컬 예약 실행 · ':'Claude Code 후크 · ')+'마지막 관측 '+time(recent.at)+' (한국시간). 신호가 없다고 작업 종료를 뜻하지는 않습니다.');
    const pause=el('pause'),demoEnded=mode==='demo'&&demoMillis>=officeDemoSeconds*1000;
    // Disabling a focused button otherwise sends keyboard navigation to the document.
    if(demoEnded&&doc.activeElement===pause)el('demo').focus({preventScroll:true});
    pause.hidden=mode!=='demo';pause.disabled=demoEnded;
    stateText(el('pause'),demoPaused?'다시 재생':'일시정지');
    stateText(el('demo'),mode==='demo'?'데모 처음부터':'데모 재생');
    const exitDemo=el('demo-exit');
    exitDemo.hidden=mode!=='demo';
    if(demoOrigin)stateText(exitDemo,demoOrigin.mode==='file'?'기록으로 돌아가기':demoOrigin.mode==='live'?'실시간 보기':'데모 종료');
    el('live').hidden=!loopback||mode!=='file';
    el('file-close').hidden=mode!=='file';
    el('file-save').hidden=!loopback||mode!=='live';
    el('file-save').disabled=!!replay||!current?.events.length;
    const role=officeRole.get(selected);
    stateText(el('role-title'),role.label);
    stateText(el('role-model'),[role.model,role.effort?role.effort[0].toUpperCase()+role.effort.slice(1):''].filter(Boolean).join(' · ')+(role.name==='session'?'':' · 구성 기준'));
    stateText(el('role-task'),role.task);
    for(const a of visible.agents){
      const {button,mark}=btn.get(a.role);button.setAttribute('aria-pressed',String(a.role===selected));
      mark.dataset.status=a.status;mark.dataset.error=String(a.error);
      stateText(mark,a.error?'오류':statusLabels[a.status]??'대기');
    }
    if(view==='plan')plan?.update(visible,selected,badge.textContent);
    if(view==='stack'){
      stack?.update?.({modeLabel:badge.textContent,events:visible.events.slice(-8).reverse().map(event=>({
        time:time(event.at),kind:event.kind,label:(officeRole.get(event.role)?.label??event.role)+' · '+eventLabels[event.kind],
      }))});
      orbit?.update({roles:orbitRoles(visible)});
    }
    scene?.update({...visible,selected,paused:mode==='file'||!!replay||(mode==='demo'&&demoPaused)});
    chat?.update({mode:visible.mode,events:visible.events});
    terminal.update(visible,selected,badge.textContent,[mode,visibleRun].join(':'));
    const runList=JSON.stringify([mode,...runs.map(([id])=>id)]);
    // A restored pin needs its original session picker, not the discarded demo picker.
    const updateRunPicker=!replay||lastRunList===null;
    if(updateRunPicker&&lastRunList!==runList){
      lastRunList=runList;
      el('run').replaceChildren();
      const menu=runs.length?runs:[['','']];
      if(['live','file'].includes(mode)&&runs.length>1){const option=doc.createElement('option');option.value=officeAllRuns;option.textContent='전체 세션';el('run').append(option);}
      for(let i=0;i<menu.length;i++){
        const [id,at]=menu[i],o=doc.createElement('option');
        o.value=id;o.textContent=!id?'기록 없음':id==='demo'?'데모 회차':i===0?'최근 · '+time(at):time(at)+' · 세션 '+(i+1);
        el('run').append(o);
      }
    }
    if(updateRunPicker)el('run').value=visibleRun??'';
    el('run').disabled=!!replay||runs.length<2;
    const counts=visible.events.reduce((counts,e)=>{counts[e.kind]=(counts[e.kind]??0)+1;return counts;},{});
    stateText(el('log-summary'),visible.events.length?
      `${visibleRun===officeAllRuns?'전체 세션':'이 회차'}에서 수신한 신호 ${visible.events.length}건 · 작업 ${counts.work??0} · 인계 ${counts.handoff??0} · 오류 ${counts.error??0}`:'');
    const filter=el('filter').value;
    const displayed=visible.events.filter(e=>!filter||e.kind===filter).slice(-60).reverse();
    const logHash=JSON.stringify([mode,visibleRun,filter,replay?.key??'',displayed]);
    if(lastRenderedLog===logHash)return;
    lastRenderedLog=logHash;
    const restore=logFocus.beforeReplace();
    const log=doc.createDocumentFragment();
    if(!displayed.length){const item=doc.createElement('li');item.textContent=filter?'이 조건에 맞는 이벤트가 없습니다.':'표시할 기록이 없습니다.';log.append(item);}
    for(const event of displayed){
      const li=doc.createElement('li'),when=doc.createElement('time'),name=doc.createElement('button'),kind=doc.createElement('small');
      li.dataset.kind=event.kind;when.dateTime=event.at;when.textContent=time(event.at);
      name.textContent=officeRole.get(event.role).label+(event.target?' → '+officeRole.get(event.target).label:'');
      name.type='button';name.className='office-log-show';
      const key=JSON.stringify(event);
      name.setAttribute('aria-pressed',String(replay?.key===key));
      name.setAttribute('aria-label',name.textContent+' '+eventLabels[event.kind]+' '+time(event.at)+' 시점 보기');
      logFocus.register(name,key);
      name.addEventListener('click',()=>inspectEvent(event,()=>logFocus.target(name)));
      kind.textContent=eventLabels[event.kind];li.append(when,name,kind);log.append(li);
    }
    el('events').replaceChildren(log);restore();
  }
  async function refresh(){
    if(disposed||!loopback||mode!=='live'||requesting||doc.hidden)return;
    requesting=true;controller=new AbortController();
    const timeout=win.setTimeout(()=>controller.abort(),4000);
    try{
      const r=await fetcher('/office-state',{cache:'no-store',credentials:'omit',signal:controller.signal});
      if(!r.ok)throw Error('stream unavailable');
      const snapshot=readOfficeSnapshot(await r.json());
      if(!snapshot)throw Error('stream format');
      if(mode==='live'&&!disposed){current=snapshot;received=Date.now();healthy=true;}
    }catch{healthy=false;}
    finally{win.clearTimeout(timeout);requesting=false;render();}
  }
  const openMsg=msg=>stateText(el('file-status'),msg);
  el('file-open').addEventListener('click',()=>el('file').click());
  el('file').addEventListener('change',async()=>{
    const file=el('file').files?.[0],turn=++fileRequest;
    el('file').value='';
    if(!file)return;
    if(file.size>officeReplayByteLimit){openMsg('64KB 이하의 사무실 기록 JSON만 열 수 있습니다.');return;}
    try{
      const parsed=readOfficeReplay(JSON.parse(await file.text()));
      if(disposed||turn!==fileRequest)return;
      if(!parsed){openMsg('사무실 기록 형식을 확인하세요.');return;}
      demoOrigin=null;imported=parsed;replaySource=null;replay=null;runOverride='';mode='file';render();openMsg('기록을 이 탭에서 열었습니다. 서버에는 보내지 않습니다.');
    }catch{if(turn===fileRequest&&!disposed)openMsg('파일을 읽지 못했습니다.');}
  });
  el('file-close').addEventListener('click',()=>{
    if(mode!=='file')return;
    // Rendering removes the focused close control from the tab order. Keep the
    // keyboard at its visible counterpart without moving unrelated focus.
    const restore=doc.activeElement===el('file-close');
    ++fileRequest;imported=null;replay=null;runOverride='';mode=loopback?'live':'waiting';render();
    if(restore)el('file-open').focus({preventScroll:true});
    openMsg('임시 기록을 닫았습니다.');void refresh();
  });
  el('file-save').addEventListener('click',()=>{
    if(!loopback||mode!=='live'||replay)return;
    const file=makeOfficeReplay(current);
    if(!file){openMsg('저장할 관측 기록이 없습니다.');return;}
    let link,url;
    try{
      url=win.URL.createObjectURL(new win.Blob([JSON.stringify(file,null,2)+'\n'],{type:'application/json'}));
      link=doc.createElement('a');link.href=url;link.download='market-desk-office-replay.json';doc.body.append(link);link.click();
      openMsg('역할·시각·신호만 담은 파일을 저장했습니다.');
    }catch{openMsg('기록을 저장할 수 없습니다.');}
    finally{link?.remove();if(url)win.setTimeout(()=>win.URL.revokeObjectURL(url),1500);}
  });
  el('demo').addEventListener('click',()=>{
    // A demo is temporary: restart its clock, not the original observation context.
    if(mode!=='demo')demoOrigin={mode,imported,runOverride,selected,replay,replaySource};
    if(view==='scene')scene?.revealDemo?.();
    ++fileRequest;imported=null;openMsg('');mode='demo';runOverride='';replay=null;replaySource=null;demoEpoch=Date.now();clockAnchor=demoEpoch;demoMillis=0;demoPaused=false;render();
  });
  el('demo-exit').addEventListener('click',()=>{
    if(mode!=='demo'||!demoOrigin)return;
    const restoreFocus=doc.activeElement===el('demo-exit');
    ++fileRequest;({mode,imported,runOverride,selected,replay,replaySource}=demoOrigin);
    demoOrigin=null;lastRunList=null;openMsg('');render();
    if(restoreFocus)el('demo').focus({preventScroll:true});
    if(mode==='live')void refresh();
  });
  el('pause').addEventListener('click',()=>{render();demoPaused=!demoPaused;render();});
  el('live').addEventListener('click',()=>{if(!loopback||mode!=='file')return;++fileRequest;imported=null;replaySource=null;openMsg('');mode='live';runOverride='';replay=null;render();void refresh();});
  el('run').addEventListener('change',()=>{runOverride=el('run').value;replay=null;render();});
  el('replay-exit').addEventListener('click',()=>{replay=null;render();const origin=replaySource?.();(origin?.getClientRects().length?origin:el(view==='scene'?'filter':'facility-close')).focus();replaySource=null;});
  el('filter').addEventListener('change',render);
  doc.addEventListener('visibilitychange',refresh);
  const ticker=win.setInterval(()=>{if(!doc.hidden)render();},400);
  const polling=loopback?win.setInterval(refresh,2000):null;
  render();void refresh();
  // Preserve functionality when returning to a previously opened page.
  win.addEventListener('pagehide',event=>{
    if(event.persisted)return;
    disposed=true;controller?.abort();win.clearInterval(ticker);
    if(polling)win.clearInterval(polling);doc.removeEventListener('visibilitychange',refresh);arrival?.dispose();scene?.dispose();if(typeof stack==='function')stack();else stack?.dispose?.();orbit?.dispose();chat?.destroy();
  });
  return {select};
}
if(typeof document!=='undefined'&&typeof window!=='undefined'){
  if(officeIsLoopback(window.location)){
    // The local entry point is optional; Pages and Vercel do not import it.
    // Start the scene after it resolves so the first real entry cannot race it.
    void import('./office-arrival.js').then(
      ({mountOfficeArrival})=>startOffice(document,window,{makeArrival:mountOfficeArrival}),
      ()=>startOffice(document,window));
  }else startOffice(document,window);
}
