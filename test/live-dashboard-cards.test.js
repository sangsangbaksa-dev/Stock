// 12/25 배포본에만 있던 대시보드 카드(모의 판단·모의매매·실계좌 보유)를 저장소로 되돌리며 붙인 검사.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {projectReview} from '../lib/astra-review-card.js';
import {reviewHandler} from '../lib/astra-review-handler.js';
import {paperProjection} from '../lib/stock-paper-projection.js';
import {parseHoldings} from '../public/stock-holdings.js';

const at='2026-12-28T01:00:00.000Z';
const source={kind:'astra-simulation',model:'gpt-6.3-astra',at,rows:[
  {symbol:'005930',name:'삼성전자',side:'buy',shares:3,price:70000,phase:'candidate'},
  {symbol:'000660',name:'SK하이닉스',side:'hold',shares:0,price:200000,phase:'hold'}]};
const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(c){this.code=c;return this;},json(b){this.body=b;return this;}});
async function call(req,{record={value:source,etag:'e1'},owner=true,now=Date.parse(at)+1000,write=async()=>'e2'}={}){
  const res=response(),saved=[];
  const handler=reviewHandler({origin:'https://desk.test',owner:async()=>owner,now:()=>now,
    blob:{read:async()=>record,write:async(...args)=>{saved.push(args);return write();}}});
  await handler({headers:{},...req},res);
  return {res,saved};
}
const post=body=>({method:'POST',headers:{origin:'https://desk.test','content-type':'application/json'},body});

test('모의 판단은 소유자만 보고, 검토 확인은 주문을 만들지 않는다',async()=>{
  assert.equal((await call({method:'GET'},{owner:false})).res.code,401);
  const {res}=await call({method:'GET'});
  assert.equal(res.code,200);
  assert.equal(res.body.submission,false);
  const id=res.body.data.rows[0].id;
  const ok=await call(post({action:'acknowledge-simulation',id}));
  assert.equal(ok.res.body.state,'reviewed');
  assert.equal(ok.res.body.submission,false);
  assert.deepEqual(ok.saved[0][1].reviewed,[id]);
  assert.equal((await call(post({action:'order',id}))).res.code,400);
});

test('5분이 지난 판단, 관망 종목, 다른 출처의 요청은 확인할 수 없다',async()=>{
  const [buy,hold]=projectReview(source).rows,body=id=>post({action:'acknowledge-simulation',id});
  assert.equal((await call(body(buy.id),{now:Date.parse(at)+300000})).res.code,409);
  assert.equal((await call(body(hold.id))).res.code,409);
  assert.equal((await call({...body(buy.id),headers:{origin:'https://evil.test','content-type':'application/json'}})).res.code,403);
  assert.equal((await call(body(buy.id),{write:async()=>null})).res.body.state,'conflict');
});

test('모의매매 요약은 정해진 칸만 내보낸다',()=>{
  const data={kind:'stock-paper',version:1,status:'active',at,pending:1,returnBps:-12,secret:'x',
    positions:[{symbol:'005930',shares:3,name:'삼성전자',account:'x'}],fills:[{symbol:'005930',shares:3,side:'buy',at,order:'x'}]};
  const view=paperProjection(data);
  assert.doesNotMatch(JSON.stringify(view),/secret|account|order/);
  assert.throws(()=>paperProjection({...data,positions:Array(11).fill(data.positions[0])}));
});

test('보유 파일은 중복 종목과 미래 시각을 거절한다',()=>{
  const row={symbol:'005930',name:'삼성전자',price:70000,shares:3},file=extra=>JSON.stringify({kind:'stock-kis-readonly-v1',asOf:at,holdings:[row],...extra});
  const now=Date.parse(at);
  assert.equal(parseHoldings(file(),now).total,210000);
  assert.throws(()=>parseHoldings(file({holdings:[row,row]}),now));
  assert.throws(()=>parseHoldings(file({asOf:'2026-12-29T01:00:00.000Z'}),now));
});

test('보유 파일 카드는 서버로 아무것도 보내지 않는다',async()=>{
  const code=await readFile(new URL('../public/stock-holdings.js',import.meta.url),'utf8');
  assert.doesNotMatch(code,/fetch\(|XMLHttpRequest|sendBeacon|localStorage/);
});
