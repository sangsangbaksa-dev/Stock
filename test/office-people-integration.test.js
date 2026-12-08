// Native people are a decoration inside the established scene. Their asset
// request is local-only, never a work event or the readiness gate for cameras.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('late or damaged native people do not reset the room, focus, monitor or building; capable mounts reuse the asset',{skip:!driver,timeout:55_000},async t=>{
  const {chromium}=await import(driver),browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});t.after(()=>browser.close());
  for(const [width,healthy] of [[1280,true],[375,false]]){
    const p=await browser.newPage({viewport:{width,height:735},hasTouch:width<500,reducedMotion:'reduce'}),reqs=[],errors=[],body=await readFile(new URL('../public/office-makehuman-people.json',import.meta.url));let release;
    const gate=new Promise(r=>{release=r;});
    p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',async r=>{
      const u=new URL(r.request().url()),n=u.pathname.slice(1);
      if(u.origin!=='https://office.test'||(!/^[a-z0-9-]+\.(css|html|js)$/.test(n)&&!['office-makehuman-people.json','office-blender-model.json','assets/icons/clawd.webp','favicon.svg'].includes(n))){errors.push('unexpected '+n);return r.abort();}
      reqs.push(n);if(n==='office-makehuman-people.json'){await gate;return r.fulfill({contentType:'application/json',body:healthy?body:'{"format":"wrong format"}'});}
      return r.fulfill({contentType:({css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml',js:'text/javascript',json:'application/json'})[n.split('.').at(-1)],body:await readFile(new URL('../public/'+n,import.meta.url))});
    });
    const b=n=>p.getByRole('button',{name:n,exact:true}),stage=p.locator('.md-atelier-stage');
    await p.goto('https://office.test/office.html?renderer=canvas');await p.locator('[data-renderer=canvas]').waitFor();
    assert.ok(!reqs.some(n=>n.startsWith('office-makehuman')));
    await b('Blender 3D 보기').click();await p.locator('[data-renderer=blender][data-people=loading]').waitFor();
    await p.locator('.md-at-floor').nth(1).click();await b('사장 1인칭').click();await b('모니터 열기').click();
    const before=await p.locator('.md-atelier-monitor h3').textContent();
    release();await p.locator('[data-renderer=blender][data-people='+(healthy?'makehuman':'basic')+']').waitFor();
    assert.equal(await stage.getAttribute('data-office-floor'),'2');assert.equal(await stage.getAttribute('data-office-view'),'walk');
    assert.equal(await p.locator('.md-atelier-monitor h3').textContent(),before);assert.equal(await b('모니터 닫기').evaluate(n=>n===document.activeElement),true);
    await b('모니터 닫기').click();
    if(healthy){await b('기본 보기로 전환').click();await b('Blender 3D 보기').click();await stage.scrollIntoViewIfNeeded();await p.locator('[data-people=makehuman][data-renderer=blender]').waitFor();}
    assert.equal(reqs.filter(n=>n==='office-makehuman-people.json').length,1);assert.deepEqual(errors,[]);
    await p.close();
  }
});
