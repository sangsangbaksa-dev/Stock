import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkKrxWindowsPaperLocalRoot} from '../../lib/krx-paper-windows-preflight.js';

test('hosted ordinary-path runtime validates original pin and reconciles a synthetic expired plan without a task',{
  skip:process.platform!=='win32'||process.env.KRX_RUN_WINDOWS_LOCAL_PROBE_NATIVE!=='1',
},async()=>{
  const tempRoot=await checkKrxWindowsPaperLocalRoot(process.env.RUNNER_TEMP);
  const temporary=await mkdtemp(join(tempRoot,'paper-runtime-native-'));
  try{
    const planPath=join(temporary,'synthetic fixture plan.json'),dataRoot=join(temporary,'no-evidence-data');
    const plan={version:1,kind:'krx-paper-week-plan',weekId:'runtime-native-fixture',
      expiresAt:'2025-01-11T00:00:00.000Z',evidenceDirectory:'unopened-inputs',
      calendar:Object.fromEntries(['06','07','08','09','10'].map(d=>['2025-01-'+d,{open:'09:00',close:'15:30'}]))};
    const bytes=Buffer.from(JSON.stringify(plan)),expected=createHash('sha256').update(bytes).digest('hex');
    await writeFile(planPath,bytes);
    const entry=fileURLToPath(new URL('../../scripts/krx-paper-week.mjs',import.meta.url));
    const {SystemRoot,WINDIR,LOCALAPPDATA}=process.env;
    const invoke=sha=>spawnSync(process.execPath,[entry,planPath,'--manifest-sha256='+sha],{
      env:{SystemRoot,WINDIR:WINDIR||SystemRoot,LOCALAPPDATA,MARKET_DESK_DIR:dataRoot},
      encoding:'utf8',timeout:45000,windowsHide:true});
    const wrong=invoke((expected[0]==='f'?'a':'f')+expected.slice(1));
    assert.equal(wrong.status,1,wrong.stderr);
    assert.match(wrong.stderr,/예약 등록 뒤 계획 파일이 바뀌었습니다/);
    assert.equal(existsSync(dataRoot),false);
    const correct=invoke(expected);
    assert.equal(correct.status,0,correct.stderr);
    const status=JSON.parse(correct.stdout);
    assert.equal(status.mode,'paper-only');
    assert.equal(status.state,'expired');
    assert.equal(status.verifiedDays,0);
    assert.equal(existsSync(join(dataRoot,'kr','unopened-inputs')),false);
  }finally{await rm(temporary,{recursive:true,force:true});}
});

test('hosted bootstrap-only local probe with fixed system module discovery',{
  skip:process.platform!=='win32'||process.env.KRX_RUN_WINDOWS_LOCAL_PROBE_BOOTSTRAP!=='1',
},async()=>{
  const configured=process.env.RUNNER_TEMP;
  assert.equal(typeof configured,'string');
  const checked=await checkKrxWindowsPaperLocalRoot(configured);
  // Only one ordinary disposable path is verified; no plan or task is created.
  assert.equal(checked.toLowerCase()===configured.replaceAll('/','\\').replace(/\\$/,'').toLowerCase(),true,
    'Hosted ordinary root did not round-trip.');
});
