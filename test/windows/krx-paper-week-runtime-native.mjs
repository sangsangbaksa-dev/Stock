import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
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


test('hosted budget export checks the current local Windows root without creating evidence',{
  skip:process.platform!=='win32'||process.env.KRX_RUN_WINDOWS_LOCAL_PROBE_NATIVE!=='1',
},async()=>{
  const temp=await checkKrxWindowsPaperLocalRoot(process.env.RUNNER_TEMP);
  const root=await mkdtemp(join(temp,'budget-receipt-native-'));
  try{
    const {SystemRoot,WINDIR,LOCALAPPDATA}=process.env;
    const cli=fileURLToPath(new URL('../../scripts/krx-budget-receipt.mjs',import.meta.url));
    const env={SystemRoot,WINDIR:WINDIR||SystemRoot,LOCALAPPDATA};
    const invoke=raw=>spawnSync(process.execPath,[cli],{env:{...env,MARKET_DESK_DIR:raw},encoding:'utf8',timeout:30000,windowsHide:true});
    const no=invoke(join(root,'not-created'));
    assert.equal(no.status,2,no.stderr);
    assert.equal(JSON.parse(no.stdout).counts,null);
    assert.equal(existsSync(join(root,'not-created')),false);
    const unknownDrive=invoke('C:not-a-local-absolute-root');
    assert.equal(unknownDrive.status,1);
    assert.equal(unknownDrive.stdout,'');
    // Avoid flakiness around KST midnight; both possible adjacent buckets
    // are known-empty in this isolated fixture.
    for(const moment of [Date.now()-60000,Date.now(),Date.now()+60000]){
      const day=new Date(moment+9*3600000).toISOString().slice(0,10);
      await mkdir(join(root,'kr',day,'claims'),{recursive:true});
    }
    const yes=invoke(root);
    assert.equal(yes.status,0,yes.stderr);
    const received=JSON.parse(yes.stdout);
    assert.equal(received.scope,'local-reservations');
    assert.deepEqual(received.counts.dayAutomatic,{ordinary:0,urgent:0});
    assert.equal(received.usageRecordAt,null);
  }finally{await rm(root,{recursive:true,force:true});}
});
