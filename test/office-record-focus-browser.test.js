import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const recordedAt='2026-11-23T01:00:01.000Z';
const replay={version:1,kind:'market-desk-office-replay',recordedAt,
  events:[{at:recordedAt,role:'session',kind:'start',run:'run-1'}]};
test('closing a local office replay keeps keyboard focus inside the file tools', {skip:!driver,timeout:60_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [1280,375])await t.test(width+'px',async()=>{
    const page=await browser.newPage({viewport:{width,height:760},hasTouch:width<500,reducedMotion:'reduce'});
    try{
      page.setDefaultTimeout(5000);
      const unexpected=[];
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url()),file=url.pathname.slice(1);
        if(url.origin!=='https://office.test'||(!/^[\w-]+\.(js|css|html)$/.test(file)&&!['assets/icons/clawd.webp','favicon.svg'].includes(file))||route.request().method()!=='GET'){
          unexpected.push(url.pathname);return route.abort();
        }
        await route.fulfill({contentType:({js:'text/javascript',css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml'})[file.split('.').pop()],
          body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await page.goto('https://office.test/office.html');
      const summary=page.locator('.office-record-tools > summary');
      const open=page.getByRole('button',{name:'기록 파일 열기',exact:true}),close=page.getByRole('button',{name:'기록 파일 닫기',exact:true});
      const active=()=>page.evaluate(()=>document.activeElement.id||document.activeElement.tagName);
      // Both views share the file controls. Supply synthetic bytes to the
      // native file input; the OS file dialog itself is outside this test.
      if(width<500){await page.locator('.office-building-directory summary').click();await page.locator('#office-view-terminal').focus();await page.keyboard.press('Enter');}
      await summary.focus();await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');assert.equal(await active(),'office-file-open');
      const fixture={name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(replay))};
      const invalid={...replay,events:[...replay.events,{at:recordedAt,run:'run-1',role:'scheduled-urgent',kind:'start',target:'risk-juror'}]};
      await page.locator('#office-file').setInputFiles({...fixture,buffer:Buffer.from(JSON.stringify(invalid))});
      await page.getByText('사무실 기록 형식을 확인하세요.',{exact:true}).waitFor();
      assert.equal(await page.locator('#office-mode').textContent(),'공개 화면 · 데모 대기');
      assert.equal(await close.isVisible(),false);
      await page.locator('#office-file').setInputFiles(fixture);
      await close.waitFor();await open.focus();await page.keyboard.press('Tab');
      assert.equal(await active(),'office-file-close');await page.keyboard.press('Enter');
      await close.waitFor({state:'hidden'});
      assert.equal(await active(),'office-file-open');
      assert.match(await page.locator('#office-file-status').textContent(),/닫았습니다/);
      assert.equal(await summary.evaluate(n=>n.parentElement.open),true);
      assert.equal(await page.locator('#office-mode').textContent(),'공개 화면 · 데모 대기');
      // Closing from another control's context must not unexpectedly take focus.
      await page.locator('#office-file').setInputFiles(fixture);await close.waitFor();
      await summary.focus();await close.evaluate(button=>button.click());
      assert.equal(await summary.evaluate(n=>n===n.ownerDocument.activeElement),true);
      assert.deepEqual(unexpected,[]);
    }finally{await page.close();}
  });
});
