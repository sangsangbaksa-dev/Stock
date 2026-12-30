import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createSnapshotStream} from '../desk-app/lib/snapshot-stream.js';
import {connect} from '../desk-app/web/api.js';

// 실제 네트워크와 타이머를 쓰지 않는다. 취소 전에 대기열에 들어간 콜백도 직접 재생한다.
function setup(t,{throws=0,onSnapshot,onState}={}){
  const sockets=[],requests=[],timers=new Map(),states=[],snapshots=[],trace=[];
  let time=0,serial=0,peak=0;
  const active=()=>sockets.filter(s=>!s.closed).length+requests.filter(q=>!q.signal.aborted).length;
  const measure=()=>{peak=Math.max(peak,active());};
  const alarm=()=>[...timers.values()][0];
  function advance(ms){
    const end=time+ms;
    while(alarm()?.due<=end){
      const {id,due,fn}=alarm();
      timers.delete(id);
      time=due;
      fn();
    }
    time=end;
  }
  class FakeSource{
    static CLOSED=2;
    constructor(url){
      if(throws-- > 0)throw Error('unavailable');
      this.url=url;
      this.readyState=0;
      this.closed=0;
      sockets.push(this);
      measure();
    }
    push(data={market:{phase:'open'}}){
      this.readyState=1;
      this.onmessage?.({data:typeof data==='string'?data:JSON.stringify(data)});
    }
    fail(closed=false){
      this.readyState=closed?2:0;
      this.onerror?.();
    }
    close(){
      this.closed++;
      this.readyState=2;
      this.onerror?.();
    }
  }
  const client=connect({
    onState(state){states.push(state);trace.push(state);onState?.(state);},
    onSnapshot(snap){snapshots.push(snap);trace.push('snapshot');onSnapshot?.(snap);}
  },{
    EventSourceImpl:FakeSource,now:()=>time,
    fetcher:(url,options)=>new Promise((resolve,reject)=>{
      requests.push({url,...options,resolve,reject});
      measure();
    }),
    setTimer(fn,ms){
      assert.equal(timers.size,0);
      assert.ok(ms>0&&ms<=30_000);
      const id=serial++;
      timers.set(id,{id,fn,due:time+ms});
      return id;
    },
    clearTimer:id=>timers.delete(id)
  });
  t.after(()=>{
    client.close();
    assert.equal(timers.size,0);
    assert.equal(active(),0);
    assert.ok(peak<=1,'상태 확인 요청과 EventSource가 겹치지 않아야 한다');
    for(const s of sockets){
      assert.equal(s.url,'/api/events');
      assert.equal(s.closed,1);
      assert.equal(s.onmessage,null);
      assert.equal(s.onerror,null);
    }
    for(const q of requests){
      assert.equal(q.url,'/api/events');
      assert.equal(q.method,'GET');
      assert.equal(q.credentials,'same-origin');
      assert.equal(q.cache,'no-store');
      assert.equal(q.redirect,'error');
      assert.equal(q.body,undefined);
      assert.equal(q.signal.aborted,true);
    }
  });
  return {client,states,snapshots,trace,sockets,requests,advance,alarm,
    jump:ms=>{time+=ms;},source:()=>sockets.at(-1)};
}

test('첫 상태가 20초 동안 오지 않거나 잘못된 데이터만 오면 오프라인으로 바뀌고 한 번만 재접속한다',t=>{
  const h=setup(t);
  const first=h.source(),stale=first.onmessage,oldError=first.onerror;
  h.advance(19_999);
  for(const data of ['{','null','true','[]',{}, {market:'invalid'}, {market:[]}, {pipeline:{}}])
    first.push(data);
  assert.deepEqual(h.states,[]);
  h.advance(1);
  assert.deepEqual(h.states,['offline']);
  assert.equal(first.closed,1);
  h.advance(1999);
  assert.equal(h.sockets.length,1);
  h.advance(1);
  assert.equal(h.sockets.length,2);
  h.source().push({pipeline:[]});
  assert.deepEqual(h.trace,['offline','snapshot','online']);
  stale({data:'{"market":{"phase":"closed"}}'});
  oldError();
  assert.deepEqual(h.snapshots,[{pipeline:[]}]);
  assert.equal(h.requests.length,0);
});

test('정상 상태를 받을 때마다 감시를 연장하고 이전 타이머는 무시한다',t=>{
  const h=setup(t);
  for(let i=0;i<12;i++){
    const old=h.alarm();
    h.advance(5000);
    h.source().push();
    old.fn();
  }
  assert.equal(h.snapshots.length,12);
  assert.equal(h.sockets.length,1);
  h.advance(19_999);
  assert.equal(h.states.at(-1),'online');
  h.advance(1);
  assert.equal(h.states.at(-1),'offline');
  h.advance(2000);
  assert.equal(h.sockets.length,2);
  assert.equal(h.states.at(-1),'offline');
});

test('멈춘 서버가 같은 기준 시각만 보내면 감시를 연장하지 않고 새 시각을 확인할 때까지 오프라인을 유지한다',t=>{
  const h=setup(t);
  const frame={market:{phase:'open'},now:'2026-12-29T00:00:00.000Z'};
  h.source().push(frame);
  h.source().push({...frame,stop:{active:true}});
  assert.equal(h.snapshots.at(-1).stop.active,true,'같은 순간에 온 상태 변경은 반영한다');
  for(let i=0;i<3;i++){
    h.advance(5000);
    h.source().push(frame);
  }
  assert.equal(h.snapshots.at(-1).stop.active,true,'오래된 메시지를 반복해 화면을 되돌리지 않는다');
  h.advance(5000);
  assert.equal(h.states.at(-1),'offline');
  h.advance(2000);
  h.source().push(frame);
  h.source().push({market:{phase:'open'}});
  h.source().push({...frame,now:null});
  h.source().push({...frame,now:'invalid'});
  assert.equal(h.states.at(-1),'offline');
  h.source().push({...frame,now:'2026-12-29T00:00:23.000Z'});
  assert.equal(h.states.at(-1),'online');
});

test('같은 연결에서 서버 시각이 되돌아가면 과거 화면을 적용하지 않고 새 연결로 다시 확인한다',t=>{
  const h=setup(t);
  const frame={market:{phase:'open'},now:'2026-12-29T00:00:10.000Z'};
  h.source().push(frame);
  h.advance(1000);
  const corrected={...frame,now:'2026-12-29T00:00:09.000Z'};
  h.source().push(corrected);
  assert.deepEqual(h.snapshots,[frame]);
  assert.equal(h.states.at(-1),'offline');
  h.advance(2000);
  h.source().push(corrected);
  assert.equal(h.states.at(-1),'online');
});

test('짧게 끊기는 연결은 2·4·8·16·30초로 늦추고 10초 정상 수신을 확인한 뒤에만 간격을 복원한다',t=>{
  const h=setup(t);
  for(const delay of [2000,4000,8000,16000,30000,30000]){
    const before=h.sockets.length;
    h.source().push();
    h.advance(9999);
    h.source().push();
    h.source().fail();
    h.advance(delay-1);
    assert.equal(h.sockets.length,before);
    h.advance(1);
    assert.equal(h.sockets.length,before+1);
  }
  const before=h.sockets.length;
  h.source().push();
  h.advance(10_000);
  h.source().push();
  h.source().fail();
  h.advance(2000);
  assert.equal(h.sockets.length,before+1);
  assert.equal(h.requests.length,0);
});

test('종료된 SSE에 401이 확인되면 세션 만료를 알리고 자동·수동 재접속을 모두 중단한다',async t=>{
  const h=setup(t);
  h.source().fail(true);
  assert.equal(h.requests.length,1);
  const check=h.requests[0];
  assert.equal(check.signal.aborted,false);
  check.resolve({status:401});
  await Promise.resolve();
  assert.deepEqual(h.states,['offline','session']);
  assert.equal(check.signal.aborted,true);
  assert.equal(h.alarm(),undefined);
  h.client.reconnect();
  h.advance(120_000);
  assert.equal(h.sockets.length,1);
});

test('상태 확인이 성공하거나 일시적으로 실패한 경우 확인 요청을 끝낸 뒤에만 다시 연결한다',async t=>{
  for(const status of [200,503,null]){
    const h=setup(t);
    h.source().fail(true);
    const probe=h.requests[0];
    if(status)probe.resolve({status});else probe.reject(Error('unavailable'));
    await Promise.resolve();
    assert.equal(probe.signal.aborted,true);
    h.advance(2000);
    assert.equal(h.sockets.length,2);
    h.source().push();
    assert.deepEqual(h.states,['offline','online']);
    h.client.close();
  }
});

test('응답 없는 확인 요청은 5초 뒤 중단하며 늦게 돌아온 만료 응답은 새 연결을 끊지 않는다',async t=>{
  const h=setup(t);
  h.source().fail(true);
  const probe=h.requests[0];
  h.advance(4999);
  assert.equal(probe.signal.aborted,false);
  h.advance(1);
  assert.equal(probe.signal.aborted,true);
  h.advance(2000);
  h.source().push();
  probe.resolve({status:401});
  await Promise.resolve();
  assert.deepEqual(h.states,['offline','online']);
  assert.equal(h.sockets.length,2);
});

test('직접 종료하면 수신 대기·상태 확인·재접속 대기의 모든 타이머와 늦은 응답이 무효가 된다',async t=>{
  for(const phase of ['watch','probe','retry']){
    const h=setup(t);
    const first=h.source(),message=first.onmessage,error=first.onerror;
    if(phase!=='watch')first.fail(phase==='probe');
    const alarm=h.alarm(),before=h.trace.slice();
    h.client.close();
    h.client.close();
    alarm.fn();
    message({data:'{"market":{}}'});
    error();
    h.requests[0]?.resolve({status:401});
    await Promise.resolve();
    h.advance(120_000);
    assert.deepEqual(h.trace,before);
    assert.equal(h.sockets.length,1);
    assert.equal(h.alarm(),undefined);
  }
});

test('명시적 재접속은 이전 연결을 교체하고 이전 상태 확인과 예약된 재접속을 무시한다',async t=>{
  const h=setup(t);
  h.source().push();
  h.client.reconnect();
  assert.equal(h.states.at(-1),'offline');
  h.source().fail(true);
  h.client.reconnect();
  h.requests[0].resolve({status:401});
  await Promise.resolve();
  h.source().fail();
  const pending=h.alarm();
  h.client.reconnect();
  pending.fn();
  h.source().push();
  assert.equal(h.sockets.length,4);
  assert.equal(h.states.includes('session'),false);
  assert.equal(h.states.at(-1),'online');
});

test('스트림 생성 자체가 실패할 때도 간격을 두며 복구 후 첫 정상 상태를 기다린다',t=>{
  const h=setup(t,{throws:2});
  h.advance(5999);
  assert.equal(h.sockets.length,0);
  h.advance(1);
  assert.equal(h.sockets.length,1);
  assert.equal(h.states.at(-1),'offline');
  h.source().push();
  assert.equal(h.states.at(-1),'online');
});

test('절전 등으로 타이머가 밀리거나 시각이 역행해도 뒤늦은 상태를 온라인으로 복구하지 않는다',t=>{
  for(const gap of [20_000,-1]){
    const h=setup(t);
    h.source().push();
    h.jump(gap);
    h.source().push();
    assert.deepEqual(h.states,['online','offline']);
    assert.equal(h.snapshots.length,1);
  }
});

test('응답을 처리하는 도중 수동 종료하면 온라인 상태를 다시 표시하지 않는다',t=>{
  const h=setup(t,{onSnapshot:()=>h.client.close()});
  h.source().push();
  assert.deepEqual(h.trace,['snapshot']);
  assert.equal(h.alarm(),undefined);
});

test('상태를 화면에 적용하다 실패하면 이전 값을 온라인으로 표시하지 않고 새 연결을 기다린다',t=>{
  for(const sameStamp of [false,true]){
    const h=setup(t,{onSnapshot:s=>{if(s.broken)throw Error('private');}});
    const frame=ms=>({market:{phase:'open'},now:new Date(ms).toISOString()});
    h.source().push(frame(0));
    const old=h.source();
    old.push({...frame(sameStamp?0:1000),broken:true});
    assert.deepEqual(h.states,['online','offline']);
    assert.equal(old.closed,1);
    h.advance(2000);
    h.source().push({...frame(3000),broken:true});
    h.advance(3999);
    assert.equal(h.sockets.length,2);
    assert.equal(h.states.at(-1),'offline');
    h.advance(1);
    h.source().push(frame(7000));
    assert.equal(h.states.at(-1),'online');
    assert.equal(h.requests.length,0);
  }
});

test('서버 상태 생성 실패와 화면 재연결을 이어서 검증하며 이전 상태를 재사용하지 않는다',t=>{
  let step=0;
  const h=setup(t);
  const stream=createSnapshotStream(()=>{
    if(step===1)throw Error('private');
    return {market:{phase:'open'},now:new Date(step*5000).toISOString(),step};
  });
  t.after(stream.close);
  const attach=()=>{
    const source=h.source(),res=new EventEmitter();
    res.write=frame=>{
      source.push(frame.match(/^data: (.+)$/m)[1]);
      return true;
    };
    res.end=res.destroy=()=>source.fail();
    assert.equal(stream.attach(res),true);
  };
  attach();
  step=1;
  stream.broadcast();
  assert.equal(stream.size(),0);
  assert.deepEqual(h.states,['online','offline']);
  assert.equal(h.snapshots.length,1);
  h.advance(2000);
  step=2;
  attach();
  assert.deepEqual(h.states,['online','offline','online']);
  assert.deepEqual(h.snapshots.map(s=>s.step),[0,2]);
});
