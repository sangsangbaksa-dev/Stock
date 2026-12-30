import test from 'node:test';
import assert from 'node:assert/strict';
import {startDesktopFileImport} from '../public/desktop-file-import.js';

const at='2026-12-04T02:00:00.000Z',frameAt='2026-12-04T00:00:00.000Z';
const result={
  version:1,market:'KRX',state:'complete',checkedAt:at,
  unusedField:{fixture:'NOT-A-CREDENTIAL'},
  rows:[{symbol:'005930',route:'skip',currentBps:800,quoteAt:at,reason:'같은 비중 유지',
    invalidate:'완료된 봉의 근거가 다를 때',
    sources:[{label:'가공 자료',url:'https://example.com/evidence',at}]}],
  comparison:{symbols:['005930'],initialWeights:{'005930':800},initialKrw:50000000,
    feeBps:8,slippageBps:10,sellTaxBps:{'005930':15},participationBps:100,
    frames:[{at:frameAt,quotes:{'005930':{open:10000,close:10100,openVolume:100000,
      halted:false,corporateAction:false}}}]},
};
const inputFile=value=>{const raw=JSON.stringify(value);return {size:Buffer.byteLength(raw),text:async()=>raw};};
function fixture({getStorage,selected}={}){
  const el=()=>({events:{},value:'',focus(){this.focused=true;},addEventListener(key,fn){this.events[key]=fn;}});
  const input=el(),clear=el();if(selected)input.files=[selected];
  const old=[
    ['market-desk.desktop.v1','RAW-OLD-FIXTURE'],
    ['market-desk.desktop.debates.v1','OLD-COUNTS'],
    ['market-desk.krx-health.v1','OPERATIONS-STATUS'],
    ['shared-commands-fixture','OPERATOR-COMMANDS'],
  ];
  const entries=new Map(old);
  const calls=[],applied=[],messages=[];
  let resets=0;
  startDesktopFileImport({input,clear,getStorage:getStorage??(()=>({
    removeItem(key){calls.push(['delete',key]);entries.delete(key);},
    getItem(key){calls.push(['read',key]);return entries.get(key);},
    setItem(key,value){calls.push(['write',key]);entries.set(key,value);},
  })),feedback:text=>messages.push(text),apply:parsed=>applied.push(parsed),reset:()=>{resets++;applied.length=0;}});
  return {input,clear,calls,applied,messages,entries,resets:()=>resets,
    choose(file){input.files=[file];return input.events.change();},close(){clear.events.click();}};
}
const deferred=()=>{let done;const promise=new Promise(resolve=>{done=resolve;});return {promise,done};};

test('a file chosen during lazy startup is applied once, and a later choice or clear still takes priority',async()=>{
  const turn=()=>new Promise(resolve=>setImmediate(resolve));
  const early=fixture({selected:inputFile(result)});
  await turn();
  assert.equal(early.applied.length,1);
  assert.match(early.messages.at(-1),/이 탭에만/);
  for(const cancel of [true,false]){
    const wait=deferred();
    const t=fixture({selected:{size:100,text:()=>wait.promise}});
    if(cancel)t.close();else await t.choose(inputFile(result));
    wait.done('PRIVATE-EARLY-READ');
    await turn();
    assert.equal(t.applied.length,cancel?0:1);
    assert.doesNotMatch(t.messages.join(' '),/PRIVATE|유효한 JSON/);
  }
});

test('tab-local import preserves comparison, simulated fills, flow, and sources without putting the original into storage',async()=>{
  const t=fixture();
  assert.deepEqual(t.calls,[
    ['delete','market-desk.desktop.v1'],['delete','market-desk.desktop.debates.v1'],
  ]);
  assert.deepEqual([...t.entries.keys()],['market-desk.krx-health.v1','shared-commands-fixture']);
  assert.equal(t.applied.length,0);
  await t.choose(inputFile({recordedAt:at,result}));
  const [parsed]=t.applied;
  assert.equal(parsed.state.comparison.initialCapital,50000000);
  assert.equal(parsed.state.comparison.strategies.ai.fills.length,1);
  assert.equal(parsed.state.snapshot.publication.routing[0].sources[0].url,'https://example.com/evidence');
  assert.equal(parsed.record.kind,'ledger');
  assert.deepEqual(parsed.record.rows[0].nodes,['data','saved']);
  assert.equal(parsed.record.rows[0].conditions,'완료된 봉의 근거가 다를 때');
  assert.doesNotMatch(JSON.stringify(parsed),/NOT-A-CREDENTIAL/);
  assert.deepEqual(t.calls.map(([op])=>op),['delete','delete']);
  assert.match(t.messages.at(-1),/이 탭에만.*새로고침.*사라집니다/);
  t.close();
  assert.equal(t.resets(),1);
  assert.equal(t.applied.length,0);
  assert.equal(t.input.focused,true);
  assert.match(t.messages.at(-1),/터미널 기록을 지웠습니다/);
  assert.deepEqual([...t.entries.keys()],['market-desk.krx-health.v1','shared-commands-fixture']);
});

test('failed imports use fixed errors instead of filenames, JSON excerpts, browser exceptions, or previous data',async()=>{
  const t=fixture();
  const cases=[
    [{size:4*1024*1024+1,text:()=>assert.fail('oversized read')},'4MB 이하의 결과 파일을 선택하세요.'],
    [{size:20,async text(){throw Error('PRIVATE-FILE-MARKER');}},'선택한 파일을 읽을 수 없습니다.'],
    [{size:20,async text(){return 'PRIVATE-JSON-MARKER';}},'유효한 JSON 파일인지 확인하세요.'],
    [inputFile({market:'US',unusedField:'PRIVATE-SCHEMA-MARKER'}),'한국장 결과·점검 기록의 형식과 점검 시각을 확인하세요.'],
  ];
  for(const [file,message] of cases){
    await t.choose(file);
    assert.equal(t.messages.at(-1),message);
    assert.equal(t.input.value,'');
  }
  assert.equal(t.applied.length,0);
  assert.doesNotMatch(t.messages.join(' '),/PRIVATE-/);
});

test('a newer file or clear wins against unfinished file reads, even when browser storage is blocked',async()=>{
  const t=fixture({getStorage:()=>{throw Error('PRIVATE-STORAGE-MARKER');}});
  assert.match(t.messages.at(-1),/이전 브라우저 저장 기록의 삭제를 확인하지 못했습니다/);
  const older=deferred();
  const waitOld=t.choose({size:500,text:()=>older.promise});
  await t.choose(inputFile(result));
  older.done('PRIVATE-LATE-MARKER');
  await waitOld;
  assert.equal(t.applied.length,1);
  assert.match(t.messages.at(-1),/이 탭에만/);
  const afterClear=deferred();
  const waitClear=t.choose({size:500,text:()=>afterClear.promise});
  t.close();
  afterClear.done(JSON.stringify(result));
  await waitClear;
  assert.equal(t.applied.length,0);
  assert.equal(t.resets(),1);
  assert.doesNotMatch(t.messages.join(' '),/PRIVATE-/);
});

test('Windows BOM JSON imports identically to UTF-8 without writing the original to storage',async()=>{
  const t=fixture(),json=JSON.stringify(result),le=Buffer.from(json,'utf16le');
  const files=[new File([Buffer.from([0xff,0xfe]),le],'result.json'),
    new File([Buffer.from([0xfe,0xff]),Buffer.from(le).swap16()],'result.json'),
    new File([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(json)],'result.json')];
  for(const f of files)await t.choose(f);
  assert.equal(t.applied.length,3);
  assert.deepEqual(t.applied[0],t.applied[1]);assert.deepEqual(t.applied[1],t.applied[2]);
  assert.ok(t.calls.every(([op])=>op==='delete'));
});

test('a file selected before lazy desk initialization is consumed once; clear and new selection still win',async()=>{
 const t=fixture({selected:inputFile(result)});await new Promise(r=>setImmediate(r));assert.equal(t.applied.length,1);
 const old=deferred(),u=fixture({selected:{size:500,text:()=>old.promise}});
 await u.choose(inputFile(result));old.done(JSON.stringify(result));await new Promise(r=>setImmediate(r));assert.equal(u.applied.length,1);
 const pending=deferred(),v=fixture({selected:{size:500,text:()=>pending.promise}});v.close();pending.done(JSON.stringify(result));await new Promise(r=>setImmediate(r));assert.equal(v.applied.length,0);
});

test('direct and wrapped example imports never replace tab-local paper records',async()=>{
 const t=fixture();await t.choose(inputFile(result));assert.equal(t.applied.length,1);
 for(const value of [{...result,demo:true},{recordedAt:at,result:{...result,demo:true}},{demo:true,kind:'krx-auto-health'}]){
   await t.choose(inputFile(value));assert.equal(t.applied.length,1);assert.match(t.messages.at(-1),/예시 파일은 기존 투자 기록 화면에 불러오지 않습니다/);
 }
 assert.equal(t.applied[0].state.demo,undefined);assert.equal(t.input.value,'');
});
