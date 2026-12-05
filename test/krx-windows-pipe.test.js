import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {readKrxWindowsSnapshot} from '../lib/krx-windows-pipe.js';

const read=(...values)=>readKrxWindowsSnapshot(Readable.from(values));
const frame=bytes=>'KRX1:'+Buffer.from(bytes).toString('base64');

test('Windows preflight accepts a single BOM-prefixed ASCII envelope and round-trips Unicode without argv exposure',async()=>{
  const snapshot={state:'installed',definition:{workingDirectory:'C:\\한국 지도\\Agent & Ops',arguments:'a b "c"'}};
  const raw=Buffer.from(frame(JSON.stringify(snapshot))+'\r\n');
  assert.deepEqual(await read(Buffer.from([0xef,0xbb]),Buffer.from([0xbf]),raw.subarray(0,9),raw.subarray(9)),snapshot);
});

test('snapshot framing fails without displaying buffered input',async()=>{
  for(const [expected,input] of [
    ['snapshot-empty','\uFEFF\r\n'],['snapshot-frame','private-snapshot'],
    ['snapshot-frame','KRX1:e30'],['snapshot-frame',frame('{}')+'\r\n'+frame('{}')],
    ['snapshot-json',frame('{"private-key":')],['snapshot-json',frame(Buffer.from([0xff]))],
    ['snapshot-json',frame('null')],['snapshot-oversize',frame(' '.repeat(16385))],
  ]){
    await assert.rejects(()=>read(input),error=>error.stage===expected&&!error.message.includes('private'));
  }
});
