import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateRawSync} from 'node:zlib';
import {fetchSearchUniverse,fetchUniverse,readMaster,selectCoverage} from '../lib/krx-universe.js';

const day='2026-12-04',direct='9F0001',second='9F0002',third='9F0003';
const specs={
  KOSPI:[288,41,60,81,22,32,29,0,160],KOSDAQ:[282,36,55,76,18,27,24,30,155],KONEX:[245,2,21,42,0,0,0,0,121],
};
const ordinary={KOSPI:[[direct,'ST']],KOSDAQ:[[second,'ST']],KONEX:[[third,'KN']]};
function archive(market,rows){
  const [width,price,halt,volume,etp,hot,spac,caution,runUp]=specs[market];
  const raw=Buffer.concat(rows.map(([code,group,product='0'])=>{
    const bytes=Buffer.alloc(width,32),field=(offset,text)=>bytes.write(text,61+offset);
    bytes.write(code);bytes.write('SYNTHETIC SECURITY',21);
    field(0,group);field(price,'000010000');field(volume,'000000100000');field(halt,'NNN00NN');field(runUp,'N');
    if(market!=='KONEX'){field(16,'N');field(etp,product);field(hot,'0');field(spac,'N');if(caution)field(caution,'N');}
    return Buffer.concat([bytes,Buffer.from('\r\n')]);
  }));
  const name=Buffer.from(market.toLowerCase()+'_code.mst'),enc=deflateRawSync(raw),header=Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50);header.writeUInt16LE(8,8);header.writeUInt16LE((46<<9)|(12<<5)|4,12);
  header.writeUInt32LE(crc32(raw),14);header.writeUInt32LE(enc.length,18);header.writeUInt32LE(raw.length,22);
  header.writeUInt16LE(name.length,26);return Buffer.concat([header,name,enc]);
}
const get=rows=>async url=>{
  const board=new URL(url).pathname.split('/').at(-1).split('_')[0].toUpperCase();
  return new Response(archive(board,rows[board]));
};

test('same-board direct plus an excluded group with the same canonical ID rejects that board, independent search still works',async()=>{
  const rows={...ordinary,KOSPI:[[direct,'EF','1'],...ordinary.KOSPI]};
  assert.throws(()=>readMaster('KOSPI',archive('KOSPI',rows.KOSPI)),/마스터 종목코드 중복/);
  await assert.rejects(fetchUniverse(get(rows)),/KOSPI.*중복/);
  const partial=await fetchSearchUniverse(get(rows));
  assert.deepEqual(partial.dates,{KOSDAQ:day,KONEX:day});
  assert.deepEqual(partial.listings.map(x=>x.symbol),[second,third]);
});
test('a cross-board canonical conflict with excluded or unknown group cannot produce a clear chosen stock',async()=>{
  for(const [group,etp] of [['EF','1'],['ZZ','0']]){
    const rows={...ordinary,KOSDAQ:[...ordinary.KOSDAQ,[direct,group,etp]]};
    await assert.rejects(fetchUniverse(get(rows)),/공급처 종목코드 중복/);
    const search=await fetchSearchUniverse(get(rows));
    assert.deepEqual(search.dates,{KONEX:day});
    assert.deepEqual(search.listings.map(row=>row.symbol),[third]);
  }
});
test('internal conflict or lack of displayable rows does not erase the board identities needed to quarantine cross-board duplicates',async()=>{
  for(const KOSDAQ of [
    [[direct,'ZZ']], // No displayable stocks in this board, but still an identity conflict.
    [...ordinary.KOSDAQ,[second,'EF','1'],[direct,'ZZ']], // Internal and cross-board conflict.
  ]){
    const rows={...ordinary,KOSDAQ};
    await assert.rejects(fetchUniverse(get(rows)),/주식 목록 없음|종목코드 중복/);
    const search=await fetchSearchUniverse(get(rows));
    assert.deepEqual(search.dates,{KONEX:day});assert.deepEqual(search.listings.map(row=>row.symbol),[third]);
  }
});
test('distinct direct boards remain selectable; unsupported or longer IDs are never eligible or silently considered held',async()=>{
  const unsupported='9F0010',rows={...ordinary,KOSPI:[...ordinary.KOSPI,[unsupported,'EF','1'],[direct+'00','ZZ']]};
  const u=await fetchUniverse(get(rows));
  assert.deepEqual(u.dates,{KOSPI:day,KOSDAQ:day,KONEX:day});
  assert.deepEqual(u.listings.map(row=>row.symbol),[direct,second,third]);
  assert.ok(u.listings.every(row=>row.entryBlock===null));
  const candidates=selectCoverage(u.listings,{[second]:800});
  assert.deepEqual(new Set(candidates.map(row=>row.symbol)),new Set([direct,second,third]));
  assert.throws(()=>selectCoverage(u.listings,{[unsupported]:800}),/보유 종목/);
});
