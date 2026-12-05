import test from 'node:test';
import assert from 'node:assert/strict';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {parseFlowImport} from '../public/flow-observation.js';
import {createFlowRecordsPanel} from '../public/flow-records-panel.js';

const stamp='2026-12-04T00:32:10.000Z', at=new Date(stamp);
const readiness={state:'feed-blocked',nextSlotAt:null,usageExpiresAt:null,recoveryPending:false,failureKind:null};
const fakeNode=(tag)=>({tag,children:[],dataset:{},listeners:{},textContent:'',value:'',
  addEventListener(key,fn){this.listeners[key]=fn;},
  append(...children){this.children.push(...children);},
  replaceChildren(...children){this.children=children;},
});
const descendants=node=>[node,...(node?.children||[]).flatMap(child=>descendants(child))];

test('flow shows feed permission block from the CLI without attributing agent/model execution',async()=>{
  const {health}=await runKrxAutoCycle({checkMarket:()=>({mode:'feed-blocked'}),getReadiness:()=>readiness,now:()=>at});
  const {state,record}=parseFlowImport(health,{now:+at});
  assert.equal(state,null);
  assert.equal(record.kind,'health');
  assert.equal(record.healthSource,'scheduled');
  assert.match(record.status,/시세원 이용 권한 미확인/);
  assert.deepEqual(record.readiness,readiness);
  assert.deepEqual(record.rows,[]);
  assert.deepEqual(record.nodes,[]);
  assert.equal(record.model,null);
  const hits=[];
  const view=createFlowRecordsPanel({createElement:fakeNode},nodes=>hits.push(nodes));
  view.update([record],+at+60000);
  const text=descendants(view.panel).map(node=>node?.textContent||'').join('\n');
  assert.match(text,/시세원 이용 권한 미확인/);
  assert.match(text,/시세원·한도 조건 \(기록 당시\)/);
  assert.match(text,/Fable·배심 등은 배정이나 메모만으로 실행 표시하지 않습니다/);
  assert.doesNotMatch(text,/undefined|실행 완료/);
  assert.deepEqual(hits,[[]]);
});

test('a provided-file health receipt is visibly distinct from an automatic execution',()=>{
  const receipt={version:1,kind:'krx-auto-health',market:'KRX',source:'provided',state:'rules',startedAt:stamp,finishedAt:stamp};
  const {record}=parseFlowImport(receipt,{now:+at});
  assert.equal(record.label,'지정 파일 점검 상태');
  assert.equal(record.healthSource,'provided');
  const view=createFlowRecordsPanel({createElement:fakeNode},()=>{});
  view.update([record],+at);
  const text=descendants(view.panel).map(node=>node?.textContent||'').join('\n');
  assert.match(text,/지정 파일 점검 소요/);
  assert.doesNotMatch(text,/자동 점검 전체 소요/);
  assert.deepEqual(record.rows,[]);
  assert.deepEqual(record.nodes,[]);
});
