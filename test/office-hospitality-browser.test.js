// Aesthetic motions and the native lobby action cannot manufacture a work event.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('opt-in rest is clearly labeled and never sends events; only the explicit entrance carries the lobby marker',{skip:!driver,timeout:45_000},async t=>{
  const {chromium}=await import(driver),browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1100,height:760},reducedMotion:'no-preference'}),errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    const origin=performance.now();Date.now=()=>8400*4*51000+500+Math.floor(performance.now()-origin);
    const real=WebGLRenderingContext.prototype.bufferData;
    window.mutableUploads=0;WebGLRenderingContext.prototype.bufferData=function(...args){if(args[2]===this.DYNAMIC_DRAW)window.mutableUploads++;return real.apply(this,args);};
  });
  await page.route('**/*',async r=>{const u=new URL(r.request().url()),n=u.pathname.slice(1);requests.push(n);
    if(u.origin!=='https://office.test'||(!/^[a-z0-9-]+\.(css|html|js)$/.test(n)&&!['office-blender-model.json','office-makehuman-people.json','assets/icons/clawd.webp','favicon.svg'].includes(n))){errors.push('unexpected request '+n);return r.abort();}
    return r.fulfill({contentType:({css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml',js:'text/javascript',json:'application/json'})[n.split('.').at(-1)],body:await readFile(new URL('../public/'+n,import.meta.url))});
  });
  await page.goto('https://office.test/office.html');
  const b=n=>page.getByRole('button',{name:n,exact:true}),stage=page.locator('.md-atelier-stage'),mode=m=>page.locator('.md-atelier-stage[data-renderer=blender][data-office-view='+m+']').waitFor();
  await mode('exterior');await page.locator('.md-atelier-stage[data-people=makehuman]').waitFor();const rest=b('휴식 연출'),hint=page.getByText('휴식 연출 · 업무 기록 아님',{exact:true});
  assert.equal(await rest.getAttribute('aria-pressed'),'false');assert.equal(await hint.isVisible(),false);assert.equal(await page.locator('[data-office-lobby-enter]').count(),0);
  await b('정문 가까이').click();await mode('entry');assert.equal(await page.locator('button[data-office-lobby-enter]').count(),1);
  await b('로비 입장').click();await mode('walk');assert.equal(await stage.getAttribute('data-office-floor'),'1');assert.equal(await page.locator('[data-office-lobby-enter]').count(),0);
  const requestCount=requests.length;
  await rest.click();await hint.waitFor();assert.equal(await rest.getAttribute('aria-pressed'),'true');
  // The full 8.4-second staggered cycle has one short motion, even when
  // the office genuinely has no stored signals. It is a GPU-only decoration.
  await stage.scrollIntoViewIfNeeded();
  const baseline=await page.evaluate(()=>window.mutableUploads);
  await page.waitForFunction(n=>window.mutableUploads>n,baseline,{timeout:11000});
  await page.emulateMedia({reducedMotion:'reduce'});await page.waitForFunction(()=>document.querySelector('.md-at-render-controls button[aria-pressed]').disabled);
  assert.equal(await hint.isVisible(),false);assert.equal(await rest.getAttribute('aria-pressed'),'false');
  await page.waitForTimeout(200);const stop=await page.evaluate(()=>window.mutableUploads);
  await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.mutableUploads),stop);
  assert.equal(requests.length,requestCount);assert.deepEqual(errors,[]);
});
