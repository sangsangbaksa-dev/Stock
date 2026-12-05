import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

test('a conflicting completed index bar stops the real scheduled CLI before creating a slot file',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'krx-auto-feed-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(join(dir,'kr'),{recursive:true});
  await writeFile(join(dir,'kr','feed-access.json'),JSON.stringify({version:1,provider:'naver-stock',
    scope:'automated-quotes-and-news-analysis',claudeUseApproved:false,validThrough:'2026-12-31',authorizationRef:'fixture only'}));
  const preload=join(dir,'feed.mjs'),trace=join(dir,'requests.log');
  await writeFile(preload,`
    import {appendFileSync} from 'node:fs';
    const RealDate=globalThis.Date;
    const now='2026-12-04T10:00:00+09:00';
    globalThis.Date=class extends RealDate {
      constructor(...args){ super(...(args.length?args:[now])); }
      static now(){ return RealDate.parse(now); }
    };
    globalThis.fetch=async input=>{
      const path=new URL(input).pathname;
      appendFileSync(process.env.TEST_FEED_TRACE,path+'\\n');
      if (path!=='/chart/domestic/index/KOSPI/minute30') throw Error('Unexpected fetch');
      const bar={openPrice:100,highPrice:110,lowPrice:95,currentPrice:106,accumulatedTradingVolume:900};
      return Response.json([
        {...bar,localDateTime:'202612040900'},
        {...bar,localDateTime:'202612040930'},
        {...bar,localDateTime:'20261204093000',currentPrice:107},
      ]);
    };
  `);
  const script=fileURLToPath(new URL('../scripts/krx-auto.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[script],{
    encoding:'utf8',timeout:10000,cwd:dir,
    env:{...process.env,NODE_OPTIONS:'--import='+pathToFileURL(preload).href,
      KRX_AUTO_ENABLED:'false',MARKET_DESK_DIR:dir,TEST_FEED_TRACE:trace},
  });
  assert.ifError(run.error);
  assert.equal(run.status,1,run.stderr);
  assert.match(run.stderr,/같은 슬롯은 재시도할 수 있습니다/);
  const output=JSON.parse(run.stdout);
  assert.equal(output.mode,'error');
  assert.equal(output.health.state,'check-error');
  assert.equal(output.health.source,'scheduled');
  assert.equal(output.statusSaved,true);
  assert.deepEqual((await readdir(join(dir,'kr'))).sort(),['2026-12-04','auto-status.json','feed-access.json']);
  assert.deepEqual(await readdir(join(dir,'kr','2026-12-04')),['.scan-lock.sqlite']);
  assert.deepEqual(JSON.parse(await readFile(join(dir,'kr','auto-status.json'),'utf8')),output.health);
  assert.equal((await readFile(trace,'utf8')).trim(),'/chart/domestic/index/KOSPI/minute30');
});
