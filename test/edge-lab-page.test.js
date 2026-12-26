// 엣지 랩 화면의 DOM 동작을 가짜 DOM으로 확인한다(브라우저 없이).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {separateWindows} from './fixtures/edge-independent.js';

class Node {
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.attrs={};this.style={};this.events={};this.hidden=true;this.className='';this.own='';}
  set textContent(v){this.own=String(v);this.children=[];}
  get textContent(){return this.own+this.children.map(c=>typeof c==='string'?c:c.textContent).join(' ');}
  setAttribute(k,v){this.attrs[k]=String(v);}
  append(...n){this.children.push(...n);}
  replaceChildren(...n){this.own='';this.children=n;}
  addEventListener(type,fn){this.events[type]=fn;}
  focus(){this.focused=true;}
}

test('edge lab page: demo result names its period, sample and hurdle; a bad file clears the old result',async()=>{
  const html=await readFile(new URL('../public/edge-lab.html',import.meta.url),'utf8');
  const nodes=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Node('div')]));
  const saved={document:globalThis.document,Node:globalThis.Node};
  globalThis.Node=Node;
  globalThis.document={getElementById:id=>nodes.get(id),createElement:tag=>new Node(tag),body:new Node('body')};
  const settled=async()=>{for(let i=0;i<400&&nodes.get('lab-demo').disabled!==false;i++)await new Promise(r=>setTimeout(r,25));};
  const pick=async file=>{
    nodes.get('lab-demo').disabled=undefined;
    const target={files:file?[file]:[],value:'C:\\fakepath\\a.json'};
    nodes.get('lab-file').events.change({target});
    return target;
  };
  const text=body=>({size:body.length,arrayBuffer:async()=>new TextEncoder().encode(body).buffer});
  try {
    await import('../public/edge-lab.js');
    nodes.get('lab-demo').events.click();
    await settled();
    assert.equal(nodes.get('lab-output').hidden,false,nodes.get('lab-status').textContent);
    assert.match(nodes.get('lab-summary').textContent,/평가 기간은 \d{4}-\d{2}-\d{2}~\d{4}-\d{2}-\d{2}\(\d+개 입력 행\)이고 비용은 빼고 배당은 넣지 않았습니다/);
    assert.match(nodes.get('lab-source').textContent,/실제 연속 거래일을 확인하지 않았습니다/);
    assert.match(nodes.get('lab-survivors').textContent,/후보가 없습니다/);
    assert.match(nodes.get('lab-killed').textContent,/겹치지 않는 평가 기간 부족/);
    await pick(text(JSON.stringify({inputKind:'synthetic',source:'separate-window fixture',sessions:separateWindows(),holdoutStart:new Date(Date.UTC(2023,0,2+275)).toISOString().slice(0,10),costBps:30,minEvents:10,variants:[{type:'institution',volumeRatio:5,horizon:20}]})));
    await settled();
    assert.match(nodes.get('lab-survivors').textContent,/사건일 \d+일.*기간 12개/);
    assert.match(nodes.get('lab-survivors').textContent,/겹치지 않는 기간 평균/);
    assert.match(nodes.get('lab-survivors').textContent,/매매 승인이 아닙니다/);
    assert.doesNotMatch(nodes.get('lab-killed').textContent,/(^|\s)-\d/);

    const target=await pick(text('{"holdoutStart":"2025-01-01"}'));
    await settled();
    assert.equal(target.value,'','같은 파일을 다시 고를 수 있어야 한다');
    assert.equal(nodes.get('lab-output').hidden,true);
    assert.match(nodes.get('lab-status').textContent,/거래일은 최소/);
    assert.equal(nodes.get('lab-status').dataset.error,'');

    await pick(text('null'));await settled();
    assert.match(nodes.get('lab-status').textContent,/JSON 객체여야/);
    await pick(text('{'));await settled();
    assert.match(nodes.get('lab-status').textContent,/JSON 형식이 올바르지 않습니다/);
    await pick({size:0});
    assert.match(nodes.get('lab-status').textContent,/내용이 있는 48 MB 이하/);
  } finally {Object.assign(globalThis,saved);}
});

test('a record shorter than one year is never annualized on the result table',async()=>{
  const {annualized,sheetRows}=await import('../public/research-quant.js');
  assert.equal(annualized({observations:60},'+80.00%'),'1년 미만 · 보류');
  assert.equal(annualized({observations:252},'+8.00%'),'+8.00%');
  const cell=(name,sheet)=>sheetRows.find(([label])=>label.startsWith(name))[1](sheet);
  const short={observations:60,cagr:.8,calmar:9,maxDrawdown:.05,totalReturn:-.021,versus:{alphaAnnual:.5}};
  for(const name of ['연환산 수익률','칼마','연환산 알파'])assert.equal(cell(name,short),'1년 미만 · 보류');
  assert.equal(cell('비용 차감 누적',short),'−2.10%');
});
