import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {kisLoginAvailable} from '../lib/krx-kis-preflight.js';
import {reserveVtsLogin} from '../lib/krx-kis-vts-policy.js';

const cli=fileURLToPath(new URL('../scripts/krx-kis-vts.mjs',import.meta.url));
async function temp(t){
  const path=await mkdtemp(join(tmpdir(),'stock-kis-rehearsal-'));
  t.after(()=>rm(path,{recursive:true,force:true}));
  return path;
}

test('VTS demo exercises fills and both cancellations without a socket or any user state',async t=>{
  const root=await temp(t);
  const hook=`import {Socket} from 'node:net';
    let forbidden=0;
    globalThis.fetch=Socket.prototype.connect=()=>{forbidden++;throw Error('Unexpected network');};
    process.on('exit',()=>{if(forbidden)process.exitCode=9;});`;
  const result=spawnSync(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(hook),cli,'demo'],
    {cwd:root,encoding:'utf8',timeout:90000,env:{...process.env,HOME:root,USERPROFILE:root,MARKET_DESK_DIR:root,KIS_MODE:'real'}});
  assert.equal(result.status,0,result.stderr);
  const output=JSON.parse(result.stdout);
  assert.equal(output.syntheticOnly,true);
  assert.equal(output.networkRequests,0);
  assert.equal(output.liveTrading,false);
  assert.equal(output.submission,false);
  assert.equal(output.brokerAuthentication,false);
  assert.deepEqual(output.cases.map(c=>[c.name,c.state,c.simulatedOrders,c.simulatedCancels,c.retainedShares]),[
    ['round-trip','filled',2,0,0],['cancel-buy','cancelled',1,1,0],
    ['cancel-sell','cancelled',2,1,1],['lost-ack','unresolved',1,0,null],
    ['probe-cancel','cancelled',3,1,0],['probe-fill','filled',3,0,1]]);
  assert.equal(output.cases[3].resumeBlocked,true);
  assert.deepEqual(output.cases[0].legs.map(x=>[x.side,x.filledShares,x.balanceMatched]),[['buy',1,true],['sell',1,true]]);
  assert.doesNotMatch(result.stdout+result.stderr,/demo-key|demo-secret|offline-fixture|00000000|ODNO|CANO|appsecret|authorizationRef/i);
  assert.deepEqual(await readdir(root),[]);
});

test('VTS read and order sessions share a one-minute OAuth interval, including across minute boundaries',async t=>{
  const when=new Date('2026-12-04T02:03:59.900Z'),plus=ms=>new Date(+when+ms);
  const dir=await temp(t);
  reserveVtsLogin(dir,when);
  for(const delta of [0,99,100,59999]){
    assert.equal(kisLoginAvailable(dir,plus(delta)),false);
    assert.throws(()=>reserveVtsLogin(dir,plus(delta)),/auth-cooldown/);
  }
  assert.equal(kisLoginAvailable(dir,plus(60000)),true);
  reserveVtsLogin(dir,plus(60000));
  const other=await temp(t);
  await writeFile(join(other,'read-2026-12-04.once'),when.toISOString()+'\n',{mode:0o600});
  assert.throws(()=>reserveVtsLogin(other,plus(59999)),/auth-cooldown/);
  reserveVtsLogin(other,plus(60000));
  const corrupt=await temp(t);
  await writeFile(join(corrupt,'read-2026-12-04.once'),'damaged',{mode:0o600});
  assert.throws(()=>reserveVtsLogin(corrupt,plus(90000)),/auth-cooldown/);
});
