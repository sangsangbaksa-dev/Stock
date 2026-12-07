import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('office entry is an in-scene action that keeps the approach visible on short phones',{skip:!driver,timeout:35000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM,
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:568},hasTouch:true,isMobile:true});
  t.after(()=>page.close());
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url()),f=u.pathname.slice(1);
    const types={html:'text/html',css:'text/css',js:'text/javascript',json:'application/json'};
    if(u.origin!=='https://office.test'||!/^[-\w]+\.(html|css|js|json)$/.test(f))return route.abort();
    return route.fulfill({contentType:types[f.split('.').at(-1)],body:await readFile(new URL('../public/'+f,import.meta.url))});
  });
  await page.goto('https://office.test/office.html?renderer=blender');
  const stage=page.locator('.md-atelier-stage[data-renderer=blender]');await stage.waitFor();
  const entrance=stage.getByRole('button',{name:'정문 가까이',exact:true});await entrance.waitFor();
  await entrance.tap();
  await page.locator('.md-atelier-stage[data-office-view=entry]').waitFor();
  const box=await stage.boundingBox();
  const inView=Math.max(0,Math.min(box.y+box.height,568)-Math.max(box.y,0));
  assert.ok(inView>=box.height*.62,'approach view should be visible instead of scrolling past the scene');
  const lobby=stage.getByRole('button',{name:'로비 입장',exact:true});
  assert.equal(await lobby.getAttribute('data-office-lobby-enter'),'');
  await lobby.tap();
  await page.locator('.md-atelier-stage[data-office-view=walk][data-office-floor="1"]').waitFor();
  assert.equal(await lobby.isVisible(),false);
});
