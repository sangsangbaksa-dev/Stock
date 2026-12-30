// Stock Desk 화면 진입점: 세션, 실시간 연결, 탭, 공통 동작.
import {$,add,el,kstDay,modeText,ms} from './dom.js';
import {action,ApiError,connect,openSession} from './api.js';
import {initDisplay} from './display.js';
import {initChrome} from './chrome.js';
import {initDashboard} from './dashboard.js';
import {initOrders} from './orders.js';
import {initCircuit} from './circuit.js';
import {initApproval} from './approve.js';
import {initStocks} from './stocks.js';
import {initRecords} from './records.js';

const tabs=['dashboard','orders','circuit','chart','records'];
const tabTitles={dashboard:'대시보드',orders:'판단·주문',circuit:'판단 회로',chart:'종목 차트',records:'기록'};
const prefKey='stock-desk:view';
function readPrefs(){
  let p={};try{p=JSON.parse(localStorage.getItem(prefKey)??'{}')||{};}catch{}
  return p;
}

const state={snap:null,received:0,link:'connecting',tab:'dashboard',prefs:readPrefs(),displayFault:false};
let renderTimer=null;
const modules=[];
const display=initDisplay(state,modules);
let heldSince=0;

const ctx={
  state,
  savePrefs(){try{localStorage.setItem(prefKey,JSON.stringify(state.prefs));}catch{}},
  // 서버 시계를 기준으로 남은 시간을 잰다(데모의 가짜 시계도 그대로 따른다).
  serverNow(){
    const t=ms(state.snap?.now);
    return Number.isFinite(t)?t+(performance.now()-state.received):Date.now();
  },
  today(){return state.snap?.market?.day||kstDay(ctx.serverNow());},
  online:()=>state.link==='online'&&!state.displayFault,
  // 한 번만 보낸다. 실패해도 자동으로 다시 보내지 않는다.
  async run(name,payload,{button,success,quiet}={}){
    if(button){button.disabled=true;button.dataset.busy='true';}
    try{
      const result=await action(name,payload);
      if(success)ctx.toast(success,'ok');
      return {ok:true,result};
    }catch(error){
      if(!quiet)ctx.toast(error.message,'error');
      if(error instanceof ApiError&&error.code==='session')setLink('session');
      return {ok:false,error};
    }finally{
      if(button){delete button.dataset.busy;button.disabled=false;scheduleRender(true);}
    }
  },
  toast(message,kind='info'){
    const box=$('toasts'),t=add(el('div','toast'),el('span',null,modeText(state.snap?.mode,message)));
    t.dataset.kind=kind;
    if(kind==='error'||kind==='warn')t.setAttribute('role','alert');
    const close=el('button','toast-close','닫기');close.type='button';close.addEventListener('click',()=>t.remove());
    t.append(close);box.append(t);
    while(box.children.length>4)box.firstElementChild.remove();
    setTimeout(()=>t.remove(),kind==='error'||kind==='warn'?12000:5000);
  },
  // 확인 창. check 를 주면 체크해야 확인할 수 있다.
  ask({title,text,ok='확인',check,signal}){
    if(signal?.aborted)return Promise.resolve(false);
    const dialog=$('ask'),box=$('ask-check'),okButton=$('ask-ok');
    $('ask-title').textContent=title;$('ask-text').textContent=text;okButton.textContent=ok;
    $('ask-check-label').hidden=!check;$('ask-check-text').textContent=check||'';
    box.checked=false;okButton.disabled=!!check;box.onchange=()=>{okButton.disabled=!box.checked;};
    dialog.returnValue='';dialog.showModal();
    const cancel=()=>dialog.close('cancel');
    signal?.addEventListener('abort',cancel,{once:true});
    return new Promise(resolve=>dialog.addEventListener('close',()=>{
      signal?.removeEventListener('abort',cancel);
      resolve(!signal?.aborted&&dialog.returnValue==='ok');
    },{once:true}));
  },
  goTab(tab){if(location.hash!=='#'+tab)location.hash=tab;showTab(tab);},
};

function showTab(tab){
  if(!tabs.includes(tab))return;
  const changed=state.tab!==tab;
  state.tab=tab;
  for(const view of document.querySelectorAll('[data-view]'))view.hidden=view.dataset.view!==tab;
  for(const a of document.querySelectorAll('[data-tab]')){
    if(a.dataset.tab===tab)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  }
  document.title=tabTitles[tab]+' · Stock Desk';
  if(changed){window.scrollTo(0,0);scheduleRender(true);}
}

function render(){
  renderTimer=null;
  display.render();
}
function scheduleRender(now=false){
  if(now){clearTimeout(renderTimer);render();return;}
  if(renderTimer===null)renderTimer=setTimeout(renderWhenFree,80);
}

// 마우스·손가락을 누르고 있는 동안 목록을 갈아끼우면 클릭이 사라지므로 잠깐 미룬다(최대 2초).
function renderWhenFree(){
  if(heldSince&&performance.now()-heldSince<2000){renderTimer=setTimeout(renderWhenFree,120);return;}
  render();
}

function setLink(link){
  if(state.link===link||state.link==='session'&&link==='offline')return;
  state.link=link;
  display.protect(()=>ctx.approval?.check());
  scheduleRender(true);
}

async function main(){
  modules.push(initChrome(ctx));
  ctx.approval=initApproval(ctx);
  ctx.stocks=initStocks(ctx);
  modules.push(initDashboard(ctx),initOrders(ctx),ctx.stocks,initRecords(ctx),initCircuit(ctx));

  const hash=decodeURIComponent(location.hash.slice(1));
  const preview=location.port==='31848'&&location.search==='?preview=1';
  let pendingPreview=preview,showExample=false;
  let nonce='';
  if(hash&&!tabs.includes(hash)&&hash!=='site-main'){
    nonce=hash;
    history.replaceState(null,'',location.pathname+(preview?'?preview=1':'')); // 주소에서 nonce 를 먼저 지운다.
  }else showTab(hash||'dashboard');
  window.addEventListener('hashchange',()=>showTab(location.hash.slice(1)));
  document.addEventListener('pointerdown',()=>{heldSince=performance.now();},true);
  for(const type of ['pointerup','pointercancel'])document.addEventListener(type,()=>setTimeout(()=>{heldSince=0;},0),true);
  window.addEventListener('blur',()=>{heldSince=0;});
  $('skip').addEventListener('click',e=>{e.preventDefault();$('site-main').focus();});

  // 화면 위에 붙은 머리 높이만큼 건너뛰기·초점 위치를 내린다.
  const top=$('app-top'),head=top.querySelector('.site-head');
  const measure=new ResizeObserver(()=>document.documentElement.style.setProperty('--app-top',(top.offsetHeight||head.offsetHeight)+'px'));
  measure.observe(top);measure.observe(head);

  render();
  if(nonce)await openSession(nonce);
  // 최초 세션 쿠키가 준비된 뒤 조회한다. 지수 로딩은 주문 화면을 지연시키지 않는다.
  if(document.getElementById('index-chart'))void import('./indices.js').catch(()=>{
    for(const label of document.querySelectorAll('.market-indices small'))label.textContent='조회 오류';
  });
  connect({
    onState:setLink,
    onSnapshot(snap){
      // 직후에 정상 시세가 와도 지연 중이던 확인창이 다시 진행되지 않게 한다.
      const delayed=snap?.connection?.quotes==='stale'&&state.snap?.connection?.quotes!=='stale';
      state.snap=snap;state.received=performance.now();
      if(!display.protect(()=>ctx.approval.check())){scheduleRender(true);return;}
      if(pendingPreview&&snap.mode==='demo'&&snap.watch?.length){
        pendingPreview=false;showExample=true;
        ctx.goTab('orders');
        void ctx.run('analyze');
      }
      if(showExample&&snap.mode==='demo'&&snap.proposals?.length){
        showExample=false;
        ctx.approval.preview(snap);
      }
      scheduleRender(delayed);
    },
  });
  // 남은 시간처럼 시간이 흐르며 바뀌는 글자만 1초마다 갱신한다.
  setInterval(display.tick,1000);
}

main();
