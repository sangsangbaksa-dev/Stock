import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {initDaily} from '../desk-app/web/dashboard.js';

const html=await readFile(new URL('../desk-app/web/index.html',import.meta.url),'utf8');
const base=future=>({
  mode:'demo',now:future?'2026-12-29T12:00:00Z':'2026-12-29T01:00:00Z',
  account:{enrolled:true,mask:'가상'},connection:{quotes:'stream'},stop:{active:false},
  daily:{connected:true,active:false,canStart:!future,until:'2026-12-29T11:00:00Z',intraday:false,
    ...(future?{next:{day:'2026-12-30',until:'2026-12-30T11:00:00Z',reserved:false,canStart:true,intraday:false}}:{})},
  limits:{capitalKrw:10000000,perStockKrw:1000000,perSectorKrw:2500000,
    daily:{limitKrw:100000},weekly:{limitKrw:500000},cumulative:{limitKrw:1000000}},
});

// 요청 본문까지만 수집한다. 서버·인증 수단은 생성하지 않는다.
function mount(t,future=false){
  const nodes=new Map([...html.matchAll(/id="(daily-[^"]+)"/g)].map(([,key])=>[key,{
    dataset:{},events:{},addEventListener(name,fn){this.events[name]=fn;},
  }]));
  const el=id=>nodes.get('daily-'+id),old=globalThis.document;
  globalThis.document={getElementById:id=>nodes.get(id),hasFocus:()=>true,hidden:false};
  t.after(()=>{if(old===undefined)delete globalThis.document;else globalThis.document=old;});
  const requests=[],prompts=[],snap=base(future);
  const ctx={state:{snap,link:'online'},online:()=>ctx.state.link==='online',serverNow:()=>Date.parse(ctx.state.snap.now),
    approval:{current:()=>null},toast(){},ask:async p=>{prompts.push(p);return true;},
    run:async(name,payload)=>{requests.push([name,payload]);return {ok:false};}};
  const draw=initDaily(ctx),render=()=>draw(ctx.state.snap);
  render();
  const toggle=el('intraday');
  const change=(checked=true,isTrusted=true)=>{toggle.checked=checked;toggle.events.change({isTrusted});};
  const submit=()=>el('start').events.click({isTrusted:true});
  return {ctx,render,toggle,change,submit,requests,prompts,snap,el};
}

for(const future of [false,true]){
  const date=future?'내일':'오늘';
  test(date+' 새 승인 화면은 단타 기본 허용을 명시하고 직접 해제한 선택은 유지한다',async t=>{
    const {snap,toggle,render,submit,requests,prompts,change}=mount(t,future);
    snap.daily.intradayDefault=true;
    snap.limits.peakExitPolicy='observed-peak-v2';
    render();
    assert.equal(toggle.checked,true);
    await submit();
    assert.equal(requests[0][1].intraday,true);
    assert.match(prompts[0].text,/5시간~2주/);
    change(false);render();render();
    assert.equal(toggle.checked,false);
    await submit();
    assert.notEqual(requests[1][1].intraday,true);
    assert.equal(toggle.checked,false);
  });
  test(date+' 승인에서 직접 선택했을 때만 단타 요청을 보내고 재시도는 꺼짐으로 시작한다',async t=>{
    const {toggle,change,submit,requests,prompts,render}=mount(t,future);
    const normal=future?{day:'2026-12-30'}:{};
    assert.equal(toggle.checked,false);
    assert.equal(toggle.disabled,false);
    change(true,false);
    assert.equal(toggle.checked,false);
    await submit();
    change();render();
    assert.equal(toggle.checked,true);
    const pending=submit();
    assert.equal(toggle.disabled,true);
    change(false);
    assert.equal(toggle.checked,true);
    await pending;
    assert.equal(toggle.checked,false);
    assert.equal(toggle.disabled,false);
    await submit();
    assert.deepEqual(requests,[['daily.options',normal],['daily.options',{...normal,intraday:true}],['daily.options',normal]]);
    assert.match(prompts[0].text,/단타 미허용/);
    assert.match(prompts[1].text,/단타 허용.*당일 매수 체결분.*당일 매도 체결분.*재매수.*금지.*자동 청산.*비용.*손실/);
  });

  test(date+' 승인·예약 중에는 서버가 확정한 단타 상태만 표시하며 종료 시 다시 꺼진다',async t=>{
    const {toggle,change,submit,requests,render,snap,el}=mount(t,future);
    const grant=snap.daily.next||snap.daily;
    if(future)grant.reserved=true;
    else grant.active=true;
    for(const value of [false,true,'true']){
      grant.intraday=value;render();
      assert.equal(toggle.disabled,true);
      assert.equal(toggle.checked,value===true);
      assert.equal(el('start').hidden,true);
      assert.equal(el('stop').hidden,false);
      change(value!==true);
      assert.equal(toggle.checked,value===true);
      if(value===true)assert.match(el('intraday-status').textContent,future?/단타 허용 예약됨/:/단타 허용 중/);
      await submit();
    }
    grant.intraday=true;render();
    snap.daily=base(future).daily;render();
    assert.equal(toggle.checked,false);
    assert.equal(toggle.disabled,false);
    assert.equal(requests.length,0);
  });
}

test('구버전 서버에서는 단타 선택만 차단하고 기존 기본 승인 요청을 보존한다',async t=>{
  const {ctx,render,toggle,submit,change,requests}=mount(t);
  for(const future of [false,true]){
    const snap=ctx.state.snap=base(future);
    delete (snap.daily.next||snap.daily).intraday;
    render();change();
    assert.equal(toggle.disabled,true);
    assert.equal(toggle.checked,false);
    await submit();
  }
  assert.deepEqual(requests,[['daily.options',{}],['daily.options',{day:'2026-12-30'}]]);
});

test('단타 선택 후 승인 대기 중 계좌·날짜·시세·연결 변경 시 선택을 폐기하고 승인을 중단한다',async t=>{
  const {toggle,change,submit,requests,render,ctx}=mount(t);
  for(const mutate of [
    s=>{s.account.mask='다른 가상 계좌';},s=>Object.assign(s,base(true)),
    s=>{s.connection.quotes='stale';},()=>{ctx.state.link='offline';},
  ]){
    ctx.state.link='online';ctx.state.snap=base(false);render();change();
    let aborted=false;
    ctx.ask=async ({signal})=>{mutate(ctx.state.snap);render();aborted=signal.aborted;return true;};
    await submit();
    assert.equal(aborted,true);
    assert.equal(toggle.checked,false);
    assert.equal(requests.length,0);
  }
});

test('확인 취소·화면 값 불일치·승인 범위 전환 뒤 이전 단타 선택이 자동으로 적용되지 않는다',async t=>{
  const {toggle,change,submit,requests,render,ctx}=mount(t);
  change();ctx.ask=async()=>false;
  await submit();
  assert.equal(toggle.checked,false);
  ctx.ask=async()=>true;
  toggle.checked=true;
  await submit();
  assert.equal(requests.length,0);
  assert.equal(toggle.checked,false);
  change();ctx.state.snap=base(true);render();
  assert.equal(toggle.checked,false);
  await submit();
  assert.deepEqual(requests,[['daily.options',{day:'2026-12-30'}]]);
});
