import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runKrxPaperSyntheticFixture,syntheticCompletedWeekdays} from '../../lib/krx-paper-synthetic-fixture.js';

const selfCheck=fileURLToPath(new URL('../../scripts/krx-paper-self-check.mjs',import.meta.url));
const run=(args=[],options={})=>spawnSync(process.execPath,[selfCheck,...args],{
  cwd:fileURLToPath(new URL('../..',import.meta.url)),encoding:'utf8',timeout:225000,windowsHide:true,...options,
});

test('relative fixture excludes KST weekends and the current weekday until after its synthetic close',()=>{
  assert.deepEqual(syntheticCompletedWeekdays(Date.parse('2026-12-11T06:30:30Z')),
    ['2026-12-04','2026-12-07','2026-12-08','2026-12-09','2026-12-10']);
  const completed=['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'];
  assert.deepEqual(syntheticCompletedWeekdays(Date.parse('2026-12-11T06:31:00Z')),completed);
  assert.deepEqual(syntheticCompletedWeekdays(Date.parse('2026-12-13T10:00:00Z')),completed);
  assert.deepEqual(syntheticCompletedWeekdays(Date.parse('2026-12-26T03:00:00Z')),['2026-12-18','2026-12-21','2026-12-22','2026-12-23','2026-12-24']);
  assert.deepEqual(syntheticCompletedWeekdays(Date.parse('2027-01-04T06:31:00Z')),['2026-12-24','2026-12-28','2026-12-29','2026-12-30','2027-01-04']);
});

test('no plan or data-root arguments are accepted, and non-Windows does not report success',()=>{
  const supplied=run(['--manifest=PRIVATE_PATH']);
  assert.equal(supplied.status,1);
  assert.equal(supplied.stdout,'');
  assert.doesNotMatch(supplied.stderr,/PRIVATE_PATH/);
  if(process.platform!=='win32'){
    const unsupported=run();
    assert.equal(unsupported.status,1);
    assert.equal(unsupported.stdout,'');
    assert.match(unsupported.stderr,/Windows/);
  }
});

test('shared synthetic evidence generator and exact CLI operate against a disposable POSIX fixture', {
  skip:process.platform==='win32',timeout:235000,
},async()=>{
  assert.equal(await runKrxPaperSyntheticFixture(),5);
});

test('hosted Windows user command verifies five synthetic sessions and removes only its owned fixture', {
  skip:process.platform!=='win32'||process.env.KRX_RUN_WINDOWS_FIVE_SYNTHETIC_FIXTURE!=='1',
  timeout:235000,
},async()=>{
  const temp=await mkdtemp(join(tmpdir(),'krx-paper-self-check-test-'));
  try{
    const {SystemRoot,WINDIR,LOCALAPPDATA}=process.env;
    const check=run([],{env:{SystemRoot,WINDIR:WINDIR||SystemRoot,LOCALAPPDATA,TEMP:temp,TMP:temp,
      MARKET_DESK_DIR:join(temp,'never-use-existing-market-desk-data')}});
    assert.equal(check.status,0,check.error?'Could not finish synthetic evaluator.':check.stderr.trim());
    assert.deepEqual(JSON.parse(check.stdout),{kind:'krx-paper-windows-self-check',state:'pass',sample:'synthetic',
      mode:'paper-only',syntheticSessions:5,schedulerChecked:false,noLiveOrders:true});
    assert.deepEqual(await readdir(temp),[]);
  }finally{await rm(temp,{recursive:true,force:true});}
});
