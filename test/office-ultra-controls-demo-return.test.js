import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const at='2026-12-07T01:00:00.000Z',later='2026-12-07T01:01:00.000Z';
const source={version:1,kind:'market-desk-office-replay',recordedAt:later,events:[
  {role:'session',run:'run-1',kind:'start',at},
  {role:'session',run:'run-2',kind:'idle',at:later},
]};
const file=record=>({name:'offline.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(record))});
const active=page=>page.evaluate(()=>document.activeElement.id);
const mode=(page,expected)=>page.waitForFunction(value=>document.querySelector('#office-mode').textContent===value,expected);

test('leaving a demo restores its observation source without reloading, reimporting, or inventing live activity',
  {skip:!driver,timeout:60_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  async function open(local=false,width=1280){
    const page=await browser.newPage({viewport:{width,height:760},hasTouch:width<500,reducedMotion:'reduce'});
    const origin=local?'http://127.0.0.1:4397':'https://office.test';
    const unexpected=[],stateReads=[];
    page.setDefaultTimeout(3000);
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),name=url.pathname.slice(1);
      if(req.method()==='GET'&&url.origin===origin){
        if(local&&name==='office-state'){
          stateReads.push(name);
          return route.fulfill({json:{version:1,mode:'live',source:'claude-code-hooks',serverAt:later,events:source.events}});
        }
        if(/^[-\w]+\.(html|css|js|json)$/.test(name)||['assets/icons/clawd.webp','favicon.svg'].includes(name)){
          const type=({html:'text/html',webp:'image/webp',svg:'image/svg+xml',css:'text/css',js:'text/javascript',json:'application/json'})[name.split('.').at(-1)];
          return route.fulfill({contentType:type,body:await readFile(new URL('../public/'+name,import.meta.url))});
        }
      }
      unexpected.push(req.method()+' '+url.pathname);return route.abort();
    });
    await page.clock.install({time:new Date(later)});
    await page.goto(origin+'/office.html?renderer=canvas');
    return {page,unexpected,stateReads,demo:page.locator('#office-demo'),exit:page.locator('#office-demo-exit')};
  }

  await t.test('public exit clears demo signals and returns focus without starting a live connection',async()=>{
    const {page,unexpected,demo,exit}=await open();
    try{
      await demo.focus();await page.keyboard.press('Enter');await page.clock.runFor(3000);
      assert.ok(await page.locator('#office-events button').count()>0);
      assert.equal(await exit.isVisible(),true,'the public demo must be escapable');
      await exit.focus();await page.keyboard.press('Enter');
      await mode(page,'공개 화면 · 데모 대기');
      assert.equal(await active(page),'office-demo');assert.equal(await exit.isVisible(),false);
      assert.equal(await page.locator('#office-events button').count(),0);
      assert.equal(await page.locator('#office-live').isVisible(),false);
      assert.deepEqual(unexpected,[]);
    }finally{await page.close();}
  });
  await t.test('file entry preserves the selected session and pinned signal even after restarting the demo',async()=>{
    const {page,unexpected,demo,exit}=await open(false,375);
    try{
      await page.locator('.office-record-tools summary').click();
      await page.locator('#office-file').setInputFiles(file(source));await mode(page,'기록 파일 · 실시간 아님');
      await page.locator('#office-run').selectOption('run-1');
      const original=page.locator('#office-events button');
      const originalLabel=await original.getAttribute('aria-label');
      await original.click();await mode(page,'기록 재생 · 실시간 아님');
      await demo.click();await page.clock.runFor(2400);await demo.click();
      assert.equal(await exit.isVisible(),true);
      assert.equal(await exit.textContent(),'기록으로 돌아가기');
      await exit.focus();await page.keyboard.press('Enter');
      await mode(page,'기록 재생 · 실시간 아님');
      assert.equal(await page.locator('#office-run').inputValue(),'run-1');
      assert.equal(await page.locator('#office-run').isDisabled(),true);
      assert.equal(await original.getAttribute('aria-label'),originalLabel);
      await page.locator('#office-replay-exit').click();
      await mode(page,'기록 파일 · 실시간 아님');
      assert.equal(await page.locator('#office-run').inputValue(),'run-1');
      assert.ok(await original.evaluate(n=>n===document.activeElement));
      // Opening a different file from the demo must supersede the old source.
      await demo.click();await page.locator('#office-file').setInputFiles(file({...source,events:[source.events[1]]}));
      await mode(page,'기록 파일 · 실시간 아님');assert.equal(await exit.isVisible(),false);
      assert.equal(await page.locator('#office-events time').getAttribute('datetime'),later);
      await page.locator('#office-file-close').click();await mode(page,'공개 화면 · 데모 대기');
      await demo.click();await exit.click();await mode(page,'공개 화면 · 데모 대기');
      assert.equal(await page.locator('#office-file-close').isVisible(),false);assert.deepEqual(unexpected,[]);
    }finally{await page.close();}
  });
  await t.test('local demo returns to observed fixture without writes or stealing unrelated focus',async()=>{
    const {page,unexpected,stateReads,demo,exit}=await open(true);
    try{
      await mode(page,'연결됨 · 세션 대기');await demo.click();await page.clock.runFor(2400);
      assert.equal(await exit.isVisible(),true);assert.equal(await exit.textContent(),'실시간 보기');
      await page.locator('#office-view-scene').focus();await exit.evaluate(n=>n.click());
      await mode(page,'연결됨 · 세션 대기');
      assert.equal(await active(page),'office-view-scene');
      assert.equal(await page.locator('#office-events time').first().getAttribute('datetime'),later);
      assert.ok(stateReads.length>0);assert.deepEqual(unexpected,[]);
    }finally{await page.close();}
  });
});
