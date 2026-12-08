import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('2D atlas shares real role/replay state and never starts the GPU for a plan-only visit',{skip:!driver,timeout:90000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  for(const width of [320,1280])await t.test(width+'px',async()=>{
    const page=await browser.newPage({viewport:{width,height:800},reducedMotion:'reduce'});
    try{
      const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url()),f=u.pathname.slice(1);requests.push(f);
        if(u.origin!=='https://office.test'||!/^[-\w]+\.(html|js|css|json)$/.test(f))return route.abort();
        return route.fulfill({contentType:({html:'text/html',js:'text/javascript',css:'text/css',json:'application/json'})[f.split('.').at(-1)],body:await readFile(new URL('../public/'+f,import.meta.url))});
      });
      await page.clock.install({time:new Date('2026-12-07T02:00:00Z')});
      await page.clock.pauseAt(new Date('2026-12-07T02:00:01Z'));
      await page.goto('https://office.test/office.html?view=plan&renderer=canvas');
      const atlas=page.locator('#office-plan');await atlas.locator('svg').waitFor();
      assert.equal(await page.locator('#office-scene canvas').count(),0);
      assert.equal(await atlas.locator('.md-plan-row[data-signal=none]').count(),4);
      assert.equal(await atlas.locator('.md-plan-source').textContent(),'공개 화면 · 데모 대기');
      await atlas.getByRole('button',{name:'3층',exact:true}).click();
      assert.equal(await atlas.locator('.md-plan-row').count(),5);
      await atlas.locator('.md-plan-station[data-plan-role="final-judge"]').click();
      assert.equal(await atlas.locator('h4').textContent(),'모의 최종 판단');
      const button=atlas.locator('.md-plan-row[aria-pressed=true]');
      await button.focus();await page.clock.runFor(1200);assert.ok(await button.evaluate(n=>n===document.activeElement));
      await page.locator('#office-demo').click();await page.clock.runFor(5400);
      await atlas.getByRole('button',{name:'2층',exact:true}).click();
      assert.match(await atlas.locator('.md-plan-handoff').textContent(),/심층 검토 총괄 → 2층 일반 토론 선별/);
      assert.ok(await atlas.locator('.md-plan-wire').isVisible());
      assert.equal(await atlas.locator('.md-plan-source').textContent(),'모의 데모 · 실제 데이터 아님');
      assert.ok(!requests.some(f=>/\.glb$|^api\//.test(f)),'no 3D asset, data fetch or model call on public atlas');
      await page.locator('#office-facility-close').click();
      await page.locator('.office-building-directory summary').click();
      await page.locator('#office-view-terminal').click();
      await page.locator('.office-terminal-signals tbody tr button').last().click();
      await page.locator('#office-facility-close').click();
      await page.locator('#office-view-plan').click();
      assert.equal(await atlas.locator('.md-plan-source').textContent(),'모의 데모 · 시점 보기');
      assert.ok(!(await atlas.locator('.md-plan-wire').isVisible()),'later handoff must not leak into pinned history');
      await page.locator('#office-replay-exit').click();
      assert.ok(await page.locator('#office-facility-close').evaluate(n=>n===document.activeElement));
      const at='2026-01-02T01:00:00.000Z';
      const sample={kind:'market-desk-office-replay',version:1,recordedAt:at,events:[
        {role:'evidence-juror',target:'final-judge',kind:'handoff',at:'2026-01-02T00:59:00.000Z',run:'private-sample'},
        {role:'risk-juror',kind:'error',at,run:'private-sample',prompt:'should-not-appear'},
      ]};
      await page.locator('#office-file').setInputFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(sample))});
      await atlas.getByRole('button',{name:'3층',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.md-plan-source')?.textContent==='기록 파일 · 실시간 아님');
      assert.equal(await atlas.locator('.md-plan-row[data-signal=error]').count(),1);
      assert.match(await atlas.locator('.md-plan-handoff').textContent(),/기록된 인계:.*09:59:00 KST/);
      assert.ok(await atlas.locator('.md-plan-wire-recorded').isVisible());
      assert.doesNotMatch(await atlas.textContent(),/private-sample|should-not-appear/);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      for(const b of await atlas.locator('button:visible').all())assert.ok((await b.boundingBox()).height>=44);
      await atlas.getByRole('button',{name:'3D에서 이 좌석 보기'}).click();
      assert.ok(await page.locator('#office-scene-view').isVisible());
      assert.equal(new URL(page.url()).searchParams.get('view'),null);assert.deepEqual(errors,[]);
    }finally{await page.close();}
  });
});
