import {officeDeviceOrigin,officeDeviceRevision,officeDeviceRoles,officeDeviceSettings} from './office-device-schema.js';
import {krxReviewRoles} from './krx-review-roles.js';

const path='/api/office-device-settings';
const koStamp=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function mountOfficeDevicePanel(host,win=host.ownerDocument.defaultView){
  if(win.location.origin!==officeDeviceOrigin)return ()=>{};
  const d=host.ownerDocument;
  const make=(tag,cls,text)=>{const node=d.createElement(tag);if(cls)node.className=cls;if(text)node.textContent=text;return node;};
  const button=(cls,text)=>{const b=make('button',cls,text);b.type='button';return b;};
  const panel=make('section','cw-device'),head=make('div','cw-device-head'),title=make('h2',null,'기기 간 관제 설정');
  const status=make('p','cw-device-status');status.setAttribute('role','status');
  panel.id='office-device-settings';
  panel.setAttribute('aria-label','기기 간 관제 설정');
  const shortcut=make('a',null,'기기 설정');shortcut.href='#office-device-settings';
  d.querySelector('.cw-nav nav')?.append(shortcut);
  head.append(title,status);
  const controls=make('div','cw-device-controls'),field=make('label','cw-device-field','처음 강조할 역할');
  const select=make('select');select.id='cw-device-role';
  for(const key of ['auto',...officeDeviceRoles]){
    const option=make('option',null,key==='auto'?'자동 선택':krxReviewRoles[key].label);option.value=key;select.append(option);
  }
  field.append(select);
  const toggle=make('label','cw-device-toggle'),motion=make('input');motion.id='cw-device-motion';motion.type='checkbox';
  toggle.append(motion,make('span',null,'구체 회전 허용'));
  const actions=make('div','cw-device-actions');
  const save=button('cw-device-primary','모든 기기에 저장'),refresh=button('cw-device-secondary','저장본 다시 불러오기');
  const login=make('a','cw-device-login','Waldo 패스키 로그인');login.href='/?view=account';login.hidden=true;
  actions.append(save,refresh,login);
  const note=make('p','cw-device-note','강조 역할과 회전만 공유합니다. Claude 작업·명령·주문은 바뀌지 않습니다.');
  controls.append(field,toggle,actions);panel.append(head,controls,note);host.after(panel);
  let base=null,busy=false,dirty=false,conflict=false,disposed=false,loaded=false,timer=0;
  const msg=(text,state)=>{if(status.textContent!==text)status.textContent=text;status.dataset.state=state;};
  const fieldValues=()=>({role:select.value,motion:motion.checked?'system':'off'});
  function paint(){
    select.disabled=motion.disabled=!base||busy;
    save.disabled=!base||busy||!dirty||conflict;
    refresh.disabled=busy;
  }
  function use(value){
    const settings=officeDeviceSettings(value?.settings);
    if(!settings||!officeDeviceRevision(value.revision)||!(value.updatedAt===null||typeof value.updatedAt==='string'&&Number.isFinite(Date.parse(value.updatedAt))))throw Error('shape');
    const changed=!base||base.revision!==value.revision;
    base={...value,settings};select.value=settings.role;motion.checked=settings.motion==='system';
    dirty=conflict=false;login.hidden=true;
    if(changed)win.dispatchEvent(new win.CustomEvent('market-desk-office-device',{detail:settings}));
    msg(value.updatedAt?'저장본 · '+koStamp.format(new Date(value.updatedAt))+' KST':'기본값 · 아직 저장하지 않음','connected');
  }
  async function request(body){
    const r=await win.fetch(path,{method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',redirect:'error',
      signal:AbortSignal.timeout(7000),...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    if(r.status===401){
      login.hidden=false;base=null;msg('동기화하려면 Waldo 패스키 로그인','pending');return null;
    }
    if(r.status===409){conflict=true;msg('다른 기기의 저장본이 바뀌었어요. 다시 불러온 뒤 저장하세요.','error');return null;}
    if(!r.ok)throw Error('unavailable');
    return r.json();
  }
  async function run(action){
    if(busy||disposed)return;
    busy=true;if(action!=='poll')paint();
    if(action!=='poll')msg(action==='save'?'저장 중':'저장본 확인 중','pending');
    try{
      const next=await request(action==='save'?{revision:base.revision,settings:fieldValues()}:null);
      if(disposed)return;
      if(next&&(action!=='poll'||!dirty)){use(next);if(action==='save')msg('모든 기기에 저장했어요.','saved');}
      loaded=true;
    }catch{if(!disposed)msg('동기화에 연결하지 못했어요. 다시 불러오기를 눌러 주세요.','error');}
    finally{busy=false;if(!disposed)paint();}
  }
  const edit=()=>{
    const settings=fieldValues();dirty=settings.role!==base?.settings.role||settings.motion!==base?.settings.motion;
    if(!conflict)msg(dirty?'저장하지 않은 변경':'저장본과 같아요.','pending');
    paint();
  };
  select.addEventListener('change',edit);motion.addEventListener('change',edit);
  save.addEventListener('click',()=>{if(base&&dirty&&!conflict)void run('save');});
  refresh.addEventListener('click',()=>{if(!dirty||conflict||win.confirm('저장하지 않은 변경을 버리고 저장본을 불러올까요?'))void run('read');});
  timer=win.setInterval(()=>{
    if(loaded&&base&&!dirty&&!conflict&&d.visibilityState!=='hidden'&&!controls.contains(d.activeElement))void run('poll');
  },25000);
  paint();void run('read');
  return ()=>{disposed=true;win.clearInterval(timer);shortcut.remove();panel.remove();};
}
const host=globalThis.document?.getElementById('office-command-wall');
if(host)mountOfficeDevicePanel(host);
