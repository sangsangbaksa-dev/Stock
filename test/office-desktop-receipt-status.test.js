import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('../scripts/krx-office-desktop.mjs',import.meta.url));
const uri='market-desk://office/latest-arrival';
const request=(id,method,params)=>({jsonrpc:'2.0',id,method,params});

test('stdio: absent, unreadable and restored local receipts are distinct on both Desktop reads',async t=>{
  const root=await mkdtemp(join(tmpdir(),'desk-receipt-status-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,'kr','office-presence'),file=join(folder,'last-arrival.json');
  const input=[request(1,'initialize',{protocolVersion:'2025-11-25'}),
    {jsonrpc:'2.0',method:'notifications/initialized'},
    request(2,'tools/call',{name:'office_latest_arrival',arguments:{}}),
    request(3,'resources/read',{uri}),
    request(4,'resources/subscribe',{uri}),
  ].map(entry=>JSON.stringify(entry)).join('\n')+'\n';
  const read=()=>{
    const child=spawnSync(process.execPath,[script],{env:{...process.env,MARKET_DESK_DIR:root},encoding:'utf8',input,timeout:8000});
    assert.equal(child.status,0,child.stderr);
    assert.doesNotMatch(child.stdout,/PRIVATE-CANARY|desk-receipt-status-/);
    return child.stdout.trim().split('\n').map(line=>JSON.parse(line));
  };
  const confirm=expected=>{
    const [,tool,resource,subscribe]=read();
    assert.notEqual(tool.result.isError,true);
    assert.deepEqual(JSON.parse(tool.result.content[0].text),expected);
    assert.deepEqual(JSON.parse(resource.result.contents[0].text),expected);
    assert.deepEqual(subscribe.result,{});
  };
  confirm({recorded:false});
  await mkdir(folder,{recursive:true});
  await writeFile(file,'{"PRIVATE-CANARY":');
  const [,tool,resource,subscribe]=read();
  assert.equal(tool.result.isError,true,'cannot verify a damaged record; do not report no arrival');
  assert.equal(Object.hasOwn(tool.result,'structuredContent'),false);
  assert.doesNotMatch(tool.result.content[0].text,/recorded|ENOENT|SyntaxError/);
  assert.equal(resource.error.code,-32603);
  assert.equal(subscribe.error.code,-32603);
  const at='2026-12-07T02:30:00.000Z';
  await writeFile(file,JSON.stringify({schema:1,kind:'office-lobby-arrival',source:'local',at,message:'PRIVATE-CANARY'}));
  confirm({recorded:true,at});
});
