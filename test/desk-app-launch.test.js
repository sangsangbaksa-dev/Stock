import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {startDesk} from '../desk-app/scheduled-launch.mjs';

test('예약 실행기는 준비 응답을 받고 서버 종료를 기다리지 않으며 재실행을 구분한다', async t => {
  const dir=await mkdtemp(join(tmpdir(),'desk-launch-'));
  const script=join(dir,'fixture.mjs'), alive=join(dir,'alive');
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:120}));
  await writeFile(script,[
    "import {writeFileSync} from 'node:fs';",
    "const [mode,file]=process.argv.slice(2);",
    "if(mode==='quit')process.exit(0);",
    "if(mode==='cold')process.once('disconnect',()=>writeFileSync(file,'running'));",
    "process.send({ready: mode!=='failed',reused: mode==='reuse'});"
  ].join('\n'));
  assert.equal(await startDesk(script,['cold',alive],5000),'started');
  for(let n=0;n<60&&!(await readFile(alive).catch(()=>null));n++)await wait(25);
  assert.equal(await readFile(alive,'utf8'),'running');
  assert.equal(await startDesk(script,['reuse'],5000),'reused');
  assert.equal(await startDesk(script,['failed'],5000),'failed');
  assert.equal(await startDesk(script,['quit'],5000),'failed');
});
