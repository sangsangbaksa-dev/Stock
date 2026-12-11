import {eventLabels,officeRole,statusLabels} from './office-state.js';

const stages=Object.freeze([
  ['watch','관찰팀',['session','scheduled-normal','scheduled-urgent']],
  ['research','리서치팀',['krx-review-coordinator','debate-triage','krx-midterm-analyst']],
  ['debate','일반 토론팀',['krx-debate-pro','krx-debate-con']],
  ['risk','위험 검토팀',['evidence-juror','risk-juror','countercase-juror','krx-urgent-risk']],
  ['portfolio','모의 판단·복기·보고',['final-judge','closing-reporter']],
  ['research','선택 페이블 연구',['krx-scenario-analyst','krx-news-analyst','krx-outcome-analyst','krx-strategy-analyst']],
]);
const stageOf=new Map(stages.flatMap(([key,,roles])=>roles.map(role=>[role,key])));
const statusFor=agent=>!agent?.at?'미관측':agent.error?'오류 신호':(statusLabels[agent.status]??'미관측');
const kst=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'});

export function filterOfficeTerminalSignals(signals,{role='',kind=''}={}){
  const matches=signals.filter(e=>(!kind||e.kind===kind)&&
    (!role||e.role===role||(e.kind==='handoff'&&e.target===role)));
  return {total:matches.length,rows:matches.slice(-12).reverse()};
}

export function buildOfficeTerminal(state={}) {
  const agents=new Map((state.agents??[]).map(a=>[a.role,a]));
  const groups=stages.map(([key,label,roles])=>({key,label,rows:roles.map(role=>({
    role,label:officeRole.get(role).label,status:statusFor(agents.get(role)),
    code:!agents.get(role)?.at?'none':agents.get(role).error?'error':agents.get(role).status,
  })),events:[]}));
  const byStage=new Map(groups.map(g=>[g.key,g]));
  let count=0,watchCount=0,first=null,last=null;
  const recent=[];
  for(const e of state.events??[]){
    const group=byStage.get(stageOf.get(e.role));
    if(!group||!Object.hasOwn(eventLabels,e.kind)||!Number.isFinite(Date.parse(e.at)))continue;
    group.events.push(e);recent.push(e);count++;
    if(e.kind==='work')watchCount++;
    if(first===null||e.at<first)first=e.at;
    if(last===null||e.at>=last)last=e.at;
  }
  const observed=groups.reduce((sum,g)=>sum+g.rows.filter(r=>r.code!=='none').length,0);
  return {groups,signals:recent,recent:recent.slice(-12).reverse(),count,watchCount,observed,first,last};
}

// Signals are repainted as new evidence arrives. Keep keyboard focus on the
// same event, not its old row number (which now belongs to a newer signal).
export function officeSignalFocus(host,fallback){
  const keys=new WeakMap(),current=new Map();
  function target(source){
    if(host.closest('[hidden]'))return null;
    if(source?.isConnected&&host.contains(source))return source;
    // Ambiguous duplicates or an expired row: return to the local filter.
    return current.get(keys.get(source))??fallback;
  }
  return {
    target,
    register(button,key){keys.set(button,key);current.set(key,current.has(key)?null:button);},
    beforeReplace(){
      const source=host.ownerDocument.activeElement;current.clear();
      return keys.has(source)?()=>target(source)?.focus({preventScroll:true}):()=>{};
    },
  };
}

export function mountOfficeTerminal(host,{onSelect,onOffice,onEvent}={}){
  const doc=host.ownerDocument;
  const el=(tag,cls,value)=>{
    const x=doc.createElement(tag);
    if(cls)x.className=cls;
    if(value!==undefined)x.textContent=value;
    return x;
  };
  const panel=(key,title)=>{
    const section=el('section','office-terminal-panel office-terminal-'+key);
    const head=el('h2','',title);
    head.id='office-terminal-'+key+'-title';section.setAttribute('aria-labelledby',head.id);
    section.append(head);host.append(section);return section;
  };
  const table=(parent,names)=>{
    const grid=el('table'),thead=el('thead'),tr=el('tr'),tbody=el('tbody');
    for(const name of names){const th=el('th','',name);th.scope='col';tr.append(th);}
    thead.append(tr);grid.append(thead,tbody);parent.append(grid);return tbody;
  };
  const progress=panel('progress','진행표 / Progress'), signals=panel('signals','메시지와 신호 / Messages');
  const filters=el('div','office-terminal-filters'),result=el('p','office-terminal-result');
  function filterSelect(name,entries){
    const label=el('label','',name),select=el('select');
    for(const [value,labelText] of entries){
      const option=el('option','',labelText);option.value=value;select.append(option);
    }
    label.append(select);filters.append(label);return select;
  }
  const filterRole=filterSelect('신호 역할',[['','전체 역할'],...[...officeRole].map(([key,info])=>[key,info.label])]);
  const filterKind=filterSelect('신호 종류',[['','전체 종류'],...Object.entries(eventLabels)]);
  signals.append(filters,result);
  const roles=table(progress,['팀','에이전트','상태']),events=table(signals,['시각','종류','역할']);
  const rowFocus=officeSignalFocus(events,filterRole);
  const report=panel('report','현재 리포트 / Current Report');
  const options=el('div','office-terminal-stages');
  options.setAttribute('role','group');options.setAttribute('aria-label','리포트 단계');
  const content=el('div','office-terminal-content');
  const description=el('p','office-terminal-note','역할·시각·신호로 만든 요약입니다. Claude 답변, 도구 입력·출력, 체결은 표시하지 않습니다.');
  report.append(options,description,content);
  const footer=el('footer','office-terminal-footer');host.append(footer);
  const button=(title,fn)=>{
    const b=el('button','',title);b.type='button';b.addEventListener('click',fn);return b;
  };
  const reset=button('최근 신호 따라가기',()=>{chosenStage=null;paintReport();});
  reset.setAttribute('aria-pressed','true');options.append(reset);
  const stageButtons=new Map(stages.map(([key,label])=>{
    const b=button(label,()=>{chosenStage=key;paintReport();});options.append(b);return [key,b];
  }));
  const stats=el('p'), tag=el('span','office-terminal-tag');footer.append(stats,tag);
  const roleRows=new Map();
  for(const [,name,entries] of stages){
    entries.forEach((role,i)=>{
      const tr=el('tr'),nameCell=el('td','office-terminal-team',i===0?name:'');
      const roleCell=el('td'),b=button(officeRole.get(role).label,()=>onSelect?.(role)),mark=el('span');
      const status=el('td');roleCell.append(b);status.append(mark);
      b.title='역할 선택 및 리포트 보기';b.setAttribute('aria-pressed','false');
      nameCell.dataset.team=name;tr.append(nameCell,roleCell,status);roles.append(tr);roleRows.set(role,{b,mark});
    });
  }
  const title=el('h3'), summary=el('p'), trail=el('ul'), officeLink=button('3D 좌석에서 보기',()=>{
    if(selected&&officeRole.has(selected))onOffice?.(selected);
  });
  content.append(title,summary,trail,officeLink);
  let lastView=buildOfficeTerminal(),chosenStage=null,selected='',lastEventKey='',reportKey='',primedSource;
  function paintReport(){
    const stage=chosenStage??stageOf.get(lastView.recent[0]?.role);
    for(const [key,b] of stageButtons)b.setAttribute('aria-pressed',String(key===chosenStage));
    reset.setAttribute('aria-pressed',String(chosenStage===null));
    const g=lastView.groups.find(x=>x.key===stage);
    const key=JSON.stringify([stage,selected,g?.events]);
    if(reportKey===key)return;
    reportKey=key;
    title.textContent=g?.label??'분석 신호 대기';
    summary.textContent=g?.events.length?
      '받은 신호 '+g.events.length+'건 · 마지막 '+kst.format(new Date(g.events.at(-1).at))+' (한국시간)':
      '이 단계에 관측된 신호가 없습니다. 신호 없음은 종료나 성공을 뜻하지 않습니다.';
    trail.replaceChildren();
    for(const e of (g?.events??[]).slice(-5).reverse()){
      const name=officeRole.get(e.role).label;
      const target=officeRole.get(e.target)?.label;
      trail.append(el('li','',kst.format(new Date(e.at))+' · '+eventLabels[e.kind]+' · '+name+(target?' → '+target:'')));
    }
    officeLink.hidden=!g?.rows.some(r=>r.role===selected);
  }
  function paintSignals(){
    const role=filterRole.value,kind=filterKind.value,{rows,total}=filterOfficeTerminalSignals(lastView.signals,{role,kind});
    const key=JSON.stringify([role,kind,rows]);
    const count=total>rows.length?'일치 '+total+'건 중 최근 '+rows.length+'건':'일치 '+total+'건';
    if(result.textContent!==count)result.textContent=count;
    if(key===lastEventKey)return;
    lastEventKey=key;
    const restore=rowFocus.beforeReplace();events.replaceChildren();
    if(!rows.length){
      const empty=el('td','office-terminal-empty',role||kind?'선택한 조건의 신호가 없습니다.':'아직 받은 신호가 없습니다.');empty.colSpan=3;
      const line=el('tr');line.append(empty);events.append(line);
    }
    for(const e of rows){
      const tr=el('tr'),at=el('time','',kst.format(new Date(e.at))),timeCell=el('td'),who=el('td');
      at.dateTime=e.at;timeCell.append(at);
      const label=officeRole.get(e.role).label+(officeRole.has(e.target)?' → '+officeRole.get(e.target).label:'');
      const link=button(label,()=>onEvent?.(e,()=>rowFocus.target(link)));
      rowFocus.register(link,JSON.stringify(e));link.title='이 신호 시점 재생';
      who.append(link);tr.append(timeCell,el('td','',eventLabels[e.kind]),who);events.append(tr);
    }
    restore();
  }
  filterRole.addEventListener('change',paintSignals);
  filterKind.addEventListener('change',paintSignals);
  return {
    focusRole(role){if(stageOf.has(role)){chosenStage=stageOf.get(role);paintReport();}},
    update(state,role,source,context){
      if(primedSource!==context){chosenStage=null;primedSource=context;}
      lastView=buildOfficeTerminal(state);selected=role;
      for(const group of lastView.groups)for(const a of group.rows){
        const {b,mark}=roleRows.get(a.role);
        b.setAttribute('aria-pressed',String(a.role===role));
        mark.dataset.state=a.code;if(mark.textContent!==a.status)mark.textContent=a.status;
      }
      paintSignals();
      const x=lastView, duration=Math.round((Date.parse(x.last)-Date.parse(x.first))/1000);
      const text='관측 역할 '+x.observed+'/'+roleRows.size+' · 신호 '+x.count+' · 작업 신호 '+x.watchCount+(x.first?' · 관측 범위 '+duration+'초':'');
      if(stats.textContent!==text)stats.textContent=text;
      if(tag.textContent!==source)tag.textContent=source;
      paintReport();
    },
  };
}
