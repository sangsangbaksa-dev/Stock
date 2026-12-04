import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateRawSync} from 'node:zlib';
import {fetchSearchUniverse,fetchUniverse,markets} from '../lib/krx-universe.js';
import {createUniverseHandler} from '../api/universe.js';

const specs={KOSPI:[288,41,60,81],KOSDAQ:[282,36,55,76],KONEX:[245,2,21,42]};
const day='2026-12-04';
const clock=()=>new Date(day+'T10:00:00+09:00');
const symbols={KOSPI:['005930'],KOSDAQ:['062770'],KONEX:['0061P0']};

function archive(market,symbols){
  const [length,price,halt,volume]=specs[market];
  const bytes=Buffer.concat(symbols.map(symbol=>{
    const row=Buffer.alloc(length+1,32);
    row[length]=10;
    row.write(symbol);
    row.write('Company '+symbol,21);
    row.write('ST',61);
    row.write('000001000',61+price);
    row.write('NNN',61+halt);
    row.write('000000000010',61+volume);
    return row;
  }));
  const compressed=deflateRawSync(bytes),name=Buffer.from(market.toLowerCase()+'_code.mst'),header=Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50);header.writeUInt16LE(8,8);header.writeUInt16LE((46<<9)|(12<<5)|4,12);
  header.writeUInt32LE(crc32(bytes),14);header.writeUInt32LE(compressed.length,18);header.writeUInt32LE(bytes.length,22);
  header.writeUInt16LE(name.length,26);
  return Buffer.concat([header,name,compressed]);
}

function provider(data){
  const boards=new Map(markets.map(market=>[market.toLowerCase()+'_code.mst.zip',market]));
  return async url=>{
    const market=boards.get(new URL(url).pathname.split('/').at(-1));
    return data[market]?new Response(archive(market,data[market])):new Response(null,{status:503});
  };
}

async function response(get){
  const out={};
  const req={method:'GET'},res={
    setHeader(name,value){out[name]=value;},
    status(code){out.code=code;return this;},
    json(body){out.body=body;},
  };
  await createUniverseHandler({load:()=>fetchSearchUniverse(get),readCatalog:()=>undefined,clock})(req,res);
  return out;
}

test('consistent source boards are all available to search and automation',async()=>{
  const get=provider(symbols), strict=await fetchUniverse(get),search=await response(get);
  assert.equal(strict.listings.length,3);
  assert.equal(search.code,200);
  assert.match(search['Cache-Control'],/public/);
  assert.equal(search.body.exchangeStatus,'complete');
  assert.deepEqual(search.body.counts,{KOSPI:1,KOSDAQ:1,KONEX:1});
});

test('a repeated code within one exchange archive keeps other boards searchable but blocks automation',async()=>{
  const get=provider({...symbols,KOSPI:['005930','005930','111111']});
  await assert.rejects(fetchUniverse(get),/마스터 종목코드 중복/);
  const search=await response(get);
  assert.equal(search.code,200);
  assert.equal(search['Cache-Control'],'no-store');
  assert.equal(search.body.exchangeStatus,'partial');
  assert.deepEqual(search.body.counts,{KOSPI:null,KOSDAQ:1,KONEX:1});
  assert.deepEqual(search.body.listings.map(row=>row.symbol),['062770','0061P0']);
});

test('a cross-board duplicate keeps the independent board but never chooses a disputed listing',async()=>{
  const get=provider({...symbols,KOSDAQ:['005930','062770']});
  await assert.rejects(fetchUniverse(get),/공급처 종목코드 중복/);
  const search=await response(get);
  assert.equal(search.code,200);
  assert.equal(search['Cache-Control'],'no-store');
  assert.equal(search.body.exchangeStatus,'partial');
  assert.deepEqual(search.body.counts,{KOSPI:null,KOSDAQ:null,KONEX:1});
  assert.deepEqual(search.body.listings.map(row=>row.symbol),['0061P0']);
});

test('all conflicting boards, including chained collisions, are unavailable instead of showing a false zero',async()=>{
  const get=provider({...symbols,KOSDAQ:['005930','0061P0']});
  await assert.rejects(fetchUniverse(get),/공급처 종목코드 중복/);
  const search=await response(get);
  assert.equal(search.code,503);
  assert.equal(search['Cache-Control'],'no-store');
  assert.equal(search.body.exchangeStatus,'unavailable');
  assert.equal(search.body.counts,null);
});
