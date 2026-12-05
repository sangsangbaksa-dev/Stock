import {eventLabels,officeRole,officeRoles} from './office-state.js';

const maxRooms=12, maxMembers=officeRoles.length,maxMessage=500,maxName=36,maxDisplay=80,maxOwn=60;
const team='team', dmPrefix='dm:', roomPrefix='room:';
const modes=new Set(['waiting','demo','live','file','replay']);
const timeLabel=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
const roleName=value=>typeof value==='string'&&officeRole.has(value)?value:null;
const roleLabel=value=>officeRole.get(value)?.label??'';
const takeLast=(list,n)=>list.length>n?list.slice(-n):list;
// Bots never read messages composed here. They are notes in the browser tab, not model instructions.
function clean(value,limit,{multiline=false}={}){
  if(typeof value!=='string'||value.length>limit*4)return null;
  if(multiline)value=value.replace(/\r\n?/g,'\n');
  const controls=multiline?/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\p{Cf}]/u:/[\p{Cc}\p{Cf}]/u;
  if(controls.test(value))return null;
  const plain=value.trim().normalize('NFC');
  return plain&&Array.from(plain).length<=limit?plain:null;
}
function stamp(at){
  if(typeof at==='string'&&at.length>32)return null;
  if(!['string','number'].includes(typeof at))return null;
  const ms=typeof at==='number'?at:Date.parse(at);
  if(!Number.isFinite(ms)||Math.abs(ms)>8.64e15)return null;
  return new Date(ms).toISOString();
}
const handoffLines=new Map([
  ['krx-review-coordinator>debate-triage',['검토 순서를 정리했어요. 토론 필요 여부를 확인해 주세요.','확인했어요. 근거가 엇갈리는 안건부터 살펴볼게요.']],
  ['debate-triage>krx-debate-pro',['토론에 올릴 안건을 넘깁니다. 찬성 근거를 적어 주세요.','반대쪽이 검증할 수 있게 근거와 가정을 따로 표시할게요.']],
  ['krx-debate-con>evidence-juror',['반대 근거를 정리했어요. 출처가 서로 독립적인지 확인해 주세요.','확인할게요. 같은 원자료를 인용한 항목은 중복으로 세지 않겠습니다.']],
  ['countercase-juror>final-judge',['판단을 바꿀 만한 조건을 넘깁니다. 누락된 근거도 함께 표시했어요.','확인했어요. 검토 결과는 모의 판단으로만 남길게요.']],
]);
function officeMessages(events,mode){
  if(!Array.isArray(events)||mode==='waiting')return [];
  const out=[],seen=new Set();
  for(const row of takeLast(events,250)){
    const from=roleName(row?.role),at=stamp(row?.at),kind=row?.kind;
    if(!from||!at||typeof kind!=='string'||!Object.hasOwn(eventLabels,kind))continue;
    const to=kind==='handoff'?roleName(row.target):null;
    if(kind==='handoff'&&(!to||from===to))continue;
    // The only synthetic text comes from this module, never event payloads or uploads.
    const demo=(mode==='demo'||mode==='replay')&&row.run==='demo';
    const key=[at,from,to??'',kind,demo?'demo':'fact'].join('|');
    if(seen.has(key))continue;
    seen.add(key);
    const push=(id,sender,target,text,type)=>out.push({key:id,at,sender,target,text,type});
    if(demo&&kind==='handoff'){
      const [line,reply]=handoffLines.get(from+'>'+to)??['검토 항목을 넘깁니다. 이어서 확인해 주세요.','받았어요. 검토 단계를 이어가겠습니다.'];
      push(key+'|a',from,to,line,'demo');
      push(key+'|b',to,from,reply,'demo');
      continue;
    }
    const text=kind==='handoff'?'역할 사이에 검토 인계 신호가 기록되었습니다.':({
      start:'역할 시작 신호가 기록되었습니다.',
      work:'작업 신호가 기록되었습니다. 화면 내용은 수집하지 않습니다.',
      idle:'입력 대기 신호가 기록되었습니다.',
      end:'역할 종료 신호가 기록되었습니다.',
      error:'오류 신호가 기록되었습니다. 원문은 수집하지 않습니다.',
    })[kind];
    if(text)push(key,from,to,text,demo?'demo-signal':'fact');
  }
  return takeLast(out,maxDisplay).sort((a,b)=>a.at.localeCompare(b.at));
}

export function createOfficeChat({roles=officeRoles,now=Date.now}={}){
  const allowed=new Set();
  for(const entry of Array.isArray(roles)?roles:officeRoles){
    const name=roleName(typeof entry==='string'?entry:entry?.name);
    if(name)allowed.add(name);
  }
  const rooms=new Map(),notes=new Map();
  let selected=team,source='waiting',messages=[],nextRoom=1,nextMsg=1;
  function getChannel(id){
    if(typeof id!=='string')return null;
    if(id===team)return {id,label:'전체 봇',type:'team'};
    const role=id.startsWith(dmPrefix)?id.slice(dmPrefix.length):null;
    if(role&&allowed.has(role))return {id,label:roleLabel(role),type:'dm',role};
    const room=rooms.get(id);
    return room?{id,label:room.label,type:'room',members:[...room.members]}:null;
  }
  function select(id){
    if(!getChannel(id))return false;
    selected=id;return true;
  }
  function createRoom(value){
    const label=clean(value,maxName);
    if(!label||rooms.size>=maxRooms)return null;
    if([...rooms.values()].some(room=>room.label.toLowerCase()===label.toLowerCase()))return null;
    const id=roomPrefix+nextRoom++;rooms.set(id,{label,members:new Set()});selected=id;return id;
  }
  function setMember(id,role,present){
    const room=rooms.get(id);
    if(!room||!allowed.has(role)||room.members.has(role)===!!present)return false;
    if(!present)return room.members.delete(role);
    if(room.members.size>=maxMembers)return false;
    room.members.add(role);
    return true;
  }
  function removeRoom(id){
    if(!rooms.delete(id))return false;
    notes.delete(id);
    if(selected===id)selected=team;
    return true;
  }
  function post(text){
    const value=clean(text,maxMessage,{multiline:true}),at=stamp(now());
    if(!value||!at)return false;
    notes.set(selected,takeLast([...(notes.get(selected)??[]),{key:'note:'+nextMsg++,at,type:'note',sender:null,target:null,text:value}],maxOwn));
    return true;
  }
  function update({mode='waiting',events=[]}={}){
    source=modes.has(mode)?mode:'waiting';
    messages=officeMessages(events,source);
  }
  function read(){
    const channel=getChannel(selected);
    const filtered=messages.filter(item=>channel.type==='team'||
      (channel.type==='dm'&&(item.sender===channel.role||item.target===channel.role))||
      (channel.type==='room'&&channel.members.includes(item.sender)&&(!item.target||channel.members.includes(item.target))));
    return {
      source,channel,
      dm:[...allowed].map(role=>getChannel(dmPrefix+role)),
      rooms:[...rooms.keys()].map(getChannel),
      items:takeLast([...filtered,...(notes.get(selected)??[])].sort((a,b)=>a.at.localeCompare(b.at)),maxDisplay).map(x=>({...x})),
    };
  }
  return {select,openDM:role=>roleName(role)!==null&&select(dmPrefix+role),createRoom,removeRoom,setMember,post,update,read};
}

export function mountOfficeChat(host,options={}){
  if(!host?.ownerDocument)return {update(){},openDM(){return false;},destroy(){}};
  const model=createOfficeChat(options),doc=host.ownerDocument;
  const el=(tag,{className='',text=''}={})=>{
    const node=doc.createElement(tag);
    if(className)node.className=className;
    if(text)node.textContent=text;
    return node;
  };
  const button=(label,primary=false)=>{const node=el('button',{className:primary?'office-chat-primary':'',text:label});node.type='button';return node;};
  let disposed=false,oldChannel,lastRows,lastMenu,lastMembers,lastSource;
  const head=el('header',{className:'office-chat-head'});
  const eyebrow=el('p',{className:'office-chat-kicker',text:'COMMUNICATIONS'});
  const title=el('h2',{text:'사무실 채팅'});
  const sub=el('p',{className:'office-chat-policy',text:'데모 대화는 연출입니다. 실제 Claude에서는 활동 신호만 표시하고, 내가 쓴 내용은 이 탭에만 남습니다.'});
  head.append(eyebrow,title,sub);
  const body=el('div',{className:'office-chat-layout'});
  const nav=el('div',{className:'office-chat-navigation'});
  nav.setAttribute('aria-label','채팅 채널');
  const all=button('전체 봇');
  all.addEventListener('click',()=>choose(team));
  const dmLabel=el('label',{className:'office-chat-picker',text:'봇 DM'});
  const dmMenu=el('select');
  dmLabel.append(dmMenu);
  dmMenu.addEventListener('change',()=>{if(dmMenu.value)choose(dmMenu.value);});
  const roomLabel=el('label',{className:'office-chat-picker',text:'채팅방'});
  const roomMenu=el('select');
  roomLabel.append(roomMenu);
  roomMenu.addEventListener('change',()=>{if(roomMenu.value)choose(roomMenu.value);});
  const roomForm=el('form',{className:'office-chat-room-form'});
  const roomName=el('input');roomName.type='text';roomName.maxLength=maxName*2;roomName.placeholder='새 채팅방 이름';roomName.autocomplete='off';
  roomName.setAttribute('aria-label','새 채팅방 이름');
  const newRoom=button('방 만들기');newRoom.type='submit';
  roomForm.append(roomName,newRoom);
  roomForm.addEventListener('submit',e=>{
    e.preventDefault();if(disposed)return;
    if(!model.createRoom(roomName.value))return notice('새 이름을 입력하세요. 채팅방은 최대 12개입니다.');
    roomName.value='';render();notice('이 탭에 채팅방을 만들었어요. 필요한 봇을 추가할 수 있어요.');roomMenu.focus();
  });
  nav.append(all,dmLabel,roomLabel,roomForm);
  const detail=el('div',{className:'office-chat-channel'});
  const bar=el('div',{className:'office-chat-channel-head'});
  const name=el('h3');const modeBadge=el('span',{className:'office-chat-mode'});bar.append(name,modeBadge);
  const members=el('div',{className:'office-chat-members'});
  const memberLabel=el('label',{className:'office-chat-picker',text:'방에 봇 추가'});
  const memberMenu=el('select');memberLabel.append(memberMenu);
  const add=button('추가'),remove=button('방 삭제');
  const chips=el('div',{className:'office-chat-member-chips'});
  members.append(memberLabel,add,remove,chips);
  memberMenu.addEventListener('change',()=>{add.disabled=!memberMenu.value;});
  add.addEventListener('click',()=>{
    if(disposed)return;
    if(model.setMember(model.read().channel.id,memberMenu.value,true)){render();memberMenu.focus();notice('이 방에 봇을 추가했어요.');}
  });
  remove.addEventListener('click',()=>{
    if(disposed)return;
    if(model.removeRoom(model.read().channel.id)){render();all.focus();notice('이 탭에서 채팅방을 지웠어요.');}
  });
  const list=el('ol',{className:'office-chat-history'});
  list.setAttribute('aria-label','채팅 내역');list.tabIndex=0;
  const form=el('form',{className:'office-chat-message-form'});
  const box=el('textarea');box.rows=2;box.maxLength=maxMessage*2;box.placeholder='이 탭에만 남는 메모';
  box.setAttribute('aria-label','이 채널에 로컬 메모 남기기');
  const send=button('메모 남기기',true);send.type='submit';form.append(box,send);
  const status=el('p',{className:'office-chat-notice'});status.setAttribute('role','status');
  form.addEventListener('submit',e=>{
    e.preventDefault();if(disposed)return;
    if(!model.post(box.value))return notice('500자 이내의 메모를 입력하세요.');
    box.value='';render();list.scrollTop=list.scrollHeight;notice('이 탭에만 메모를 남겼어요.');box.focus();
  });
  detail.append(bar,members,list,form,status);
  body.append(nav,detail);
  host.classList.add('office-chat');
  host.replaceChildren(head,body);
  function notice(text){status.textContent=text;}
  function choose(id){
    if(disposed||!model.select(id))return false;
    notice('');render();return true;
  }
  function fillSelect(node,options,placeholder){
    const first=el('option',{text:placeholder});first.value='';
    node.replaceChildren(first);
    for(const {id,label} of options){const opt=el('option',{text:label});opt.value=id;node.append(opt);}
  }
  function render(){
    if(disposed)return;
    const {source,channel,dm,rooms,items}=model.read();
    if(lastSource!==source){
      lastSource=source;
      modeBadge.dataset.source=source;
      modeBadge.textContent=({demo:'모의 대화',live:'활동 신호',file:'과거 기록',replay:'시점 재생',waiting:'대기'})[source];
    }
    const menuKey=JSON.stringify([dm,rooms.map(({id,label})=>[id,label])]);
    if(lastMenu!==menuKey){
      lastMenu=menuKey;
      fillSelect(dmMenu,dm,'봇 선택');dmMenu.disabled=!dm.length;
      fillSelect(roomMenu,rooms,rooms.length?'채팅방 선택':'만든 채팅방 없음');roomMenu.disabled=!rooms.length;
      newRoom.disabled=rooms.length>=maxRooms;
    }
    const changed=oldChannel!==channel.id;
    if(changed){
      oldChannel=channel.id;
      name.textContent=channel.type==='dm'?channel.label+' · DM':channel.label;
      all.setAttribute('aria-pressed',String(channel.type==='team'));
      dmMenu.value=channel.type==='dm'?channel.id:'';
      roomMenu.value=channel.type==='room'?channel.id:'';
      // Prevent accidentally filing a draft in a different channel.
      box.value='';
    }
    const memberKey=JSON.stringify([channel.id,channel.members]);
    if(lastMembers!==memberKey){
      lastMembers=memberKey;members.hidden=channel.type!=='room';
      if(channel.type==='room'){
        const available=dm.filter(d=>!channel.members.includes(d.role)).map(d=>({...d,id:d.role}));
        fillSelect(memberMenu,available,available.length?'봇 선택':'모든 봇이 이 방에 있음');
        memberMenu.disabled=!available.length;add.disabled=true;chips.replaceChildren();
        for(const role of channel.members){
          const chip=button(roleLabel(role)+' ×');chip.setAttribute('aria-label',roleLabel(role)+' 빼기');
          chip.addEventListener('click',()=>{
            if(!disposed&&model.setMember(channel.id,role,false)){render();memberMenu.focus();notice('이 방에서 봇을 뺐어요.');}
          });
          chips.append(chip);
        }
      }
    }
    const rowsKey=JSON.stringify([source,channel.id,...items]);
    if(lastRows===rowsKey)return;
    lastRows=rowsKey;
    const bottom=list.scrollHeight-list.scrollTop-list.clientHeight<40;
    list.replaceChildren();
    if(!items.length){
      list.append(el('li',{className:'office-chat-empty',text:source==='waiting'?'데모를 재생하면 봇의 모의 대화가 표시됩니다.':channel.type==='room'&&!channel.members.length?'봇을 추가하면 관련 활동이 표시됩니다.':'이 채널에 표시할 내용이 없습니다.'}));
    }
    for(const item of items){
      const row=el('li');row.dataset.messageType=item.type;
      const meta=el('div',{className:'office-chat-meta'});
      const author=item.type==='note'?'나':roleLabel(item.sender)+(item.target?' → '+roleLabel(item.target):'');
      const desc=({note:'내 메모',demo:'모의 대화','demo-signal':'모의 신호',fact:'관측 신호'})[item.type];
      const label=el('strong',{text:author}),badge=el('span',{text:desc}),time=el('time',{text:timeLabel.format(new Date(item.at))});
      time.dateTime=item.at;meta.append(label,badge,time);
      row.append(meta,el('p',{text:item.text}));list.append(row);
    }
    if(changed||bottom)list.scrollTop=list.scrollHeight;
  }
  render();
  return {
    update(state){if(!disposed){model.update(state);render();}},
    openDM(role){if(disposed||!model.openDM(role))return false;notice('');render();return true;},
    destroy(){if(!disposed){disposed=true;host.replaceChildren();host.classList.remove('office-chat');}},
  };
}
