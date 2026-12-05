import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateRawSync} from 'node:zlib';
import {fetchSearchUniverse,fetchUniverse} from '../lib/krx-universe.js';
const layouts={KOSPI:[288,41,60,81,160,'100001'],KOSDAQ:[282,36,55,76,155,'200002'],KONEX:[245,2,21,42,121,'300003']};
const markets=Object.keys(layouts);
function zip(board){
  const [length,price,halt,volume,runup,symbol]=layouts[board],row=Buffer.alloc(length+1,32);
  row[length]=10;row.write(symbol);row.write('MOCK-STOCK',21);row.write(board==='KONEX'?'KN':'ST',61);
  row.write('000001000',61+price);row.write('NNN00NN',61+halt);row.write('000000000010',61+volume);row.write('N',61+runup);
  const encoded=deflateRawSync(row),name=Buffer.from(board.toLowerCase()+'_code.mst'),h=Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(8,8);h.writeUInt16LE((46<<9)|(12<<5)|4,12);
  h.writeUInt32LE(crc32(row),14);h.writeUInt32LE(encoded.length,18);h.writeUInt32LE(row.length,22);h.writeUInt16LE(name.length,26);
  return Buffer.concat([h,name,encoded]);
}
function boardFor(url){return new URL(url).pathname.split('/').at(-1).split('_')[0].toUpperCase();}
function streamZip(b){
  const bytes=zip(b);let at=0;
  return new Response(new ReadableStream({pull(c){
    if(at>=bytes.length){c.close();return;}
    c.enqueue(bytes.subarray(at,at+7));at+=7;
  }}));
}
function withBadKOSPI(factory){return async url=>boardFor(url)==='KOSPI'?factory(url):streamZip(boardFor(url));}
async function expectedPartial(get){
  const got=await fetchSearchUniverse(get);
  assert.deepEqual(got.dates,{KOSDAQ:'2026-12-04',KONEX:'2026-12-04'});
  assert.deepEqual(got.listings.map(r=>r.symbol),['200002','300003']);
  await assert.rejects(fetchUniverse(get),e=>e.message.includes('KOSPI'));
}
test('configured board fetch does not permit redirect or follow endpoint substitution; normal small streaming responses need no length or MIME headers',async()=>{
  const calls=[];
  const out=await fetchUniverse(async(url,op)=>{
    calls.push(url);
    assert.equal(op.redirect,'error');assert.ok(op.signal instanceof AbortSignal);
    assert.equal(new URL(url).origin,'https://new.real.download.dws.co.kr');
    return streamZip(boardFor(url));
  });
  assert.deepEqual(out.dates,Object.fromEntries(markets.map(m=>[m,'2026-12-04'])));
  assert.equal(new Set(calls).size,3);
  for(const props of [{redirected:{value:true}},{url:{value:'https://example.invalid/unapproved-code.zip'}}]){
    await expectedPartial(withBadKOSPI(()=>Object.defineProperties(new Response(zip('KOSPI')),props)));
  }
});
test('oversized or malformed declared size is rejected before reading the stream or invoking bulk read',async()=>{
  for(const length of ['83886081','no-size','83886081, 90']){
    let calls=0,aborted=0,arrayBufferCalls=0;
    const get=withBadKOSPI(()=>{
      const source=new ReadableStream({
        pull(c){calls++;c.enqueue(zip('KOSPI'));c.close();},
        cancel(){aborted++;}
      },{highWaterMark:0});
      const response=new Response(source,{headers:{'content-length':length}});
      const old=response.arrayBuffer.bind(response);
      response.arrayBuffer=()=>{arrayBufferCalls++;return old();};
      return response;
    });
    await expectedPartial(get);
    assert.equal(calls,0);assert.equal(arrayBufferCalls,0);assert.equal(aborted,2);
  }
});
test('a missing or falsely small declared length cannot bypass the stream cap or defer cancellation',async()=>{
  for(const length of [null,'32']){
    let pulled=0,aborted=0,arrayBufferCalls=0;
    const block=new Uint8Array(1024*1024);
    const get=withBadKOSPI(()=>{
      let part=0;
      const stream=new ReadableStream({
        pull(c){
          pulled++;part++;
          if(part<=10)c.enqueue(block);
          else c.close();
        },
        cancel(){aborted++;}
      },{highWaterMark:0});
      const response=new Response(stream,length===null?{}:{headers:{'content-length':length}});
      const old=response.arrayBuffer.bind(response);
      response.arrayBuffer=()=>{arrayBufferCalls++;return old();};
      return response;
    });
    await expectedPartial(get);
    assert.equal(aborted,2);assert.equal(arrayBufferCalls,0);assert.equal(pulled,18);
  }
});
