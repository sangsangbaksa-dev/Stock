import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('2F lounge hint follows the visible native room without relabeling destinations or the fallback', {skip:!driver,timeout:45000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(()=>browser.close());
  for(const width of [390,1280])await t.test(width+'px',async()=>{
    const page=await browser.newPage({viewport:{width,height:780},isMobile:width===390,hasTouch:width===390});
    try{
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url()),name=u.pathname.slice(1),ext=name.split('.').at(-1);
        if(u.origin!=='https://office.test'||route.request().method()!=='GET'||!(/^[a-z0-9-]+\.(html|css|js)$/.test(name)||['office-blender-model.json','office-makehuman-people.json'].includes(name)))return route.abort();
        return route.fulfill({body:await readFile(new URL('../public/'+name,import.meta.url)),
          contentType:({html:'text/html',css:'text/css',js:'text/javascript',json:'application/json'})[ext]});
      });
      await page.goto('https://office.test/office.html');
      const stage=page.locator('.md-atelier-stage'),note=page.locator('.md-atelier-note'),b=name=>page.getByRole('button',{name,exact:true});
      await page.locator('.md-atelier-stage[data-renderer=blender]').waitFor();
      assert.doesNotMatch(await note.innerText(),/휴게실/);
      await b('정문 가까이').click();await b('로비 입장').click();
      await b('엘리베이터 호출').click();await b('2층 리서치 스튜디오').click();
      await page.locator('.md-atelier-stage[data-office-floor="2"][data-office-view=walk]').waitFor();
      assert.match(await note.innerText(),/초록 러그와 벤치.*휴게실/);
      await b('사무실로').click();await b('회사 전체').click();
      assert.doesNotMatch(await note.innerText(),/휴게실/);
      await b('2층 리서치 스튜디오').click();await note.scrollIntoViewIfNeeded();
      assert.equal(await note.isVisible(),true);
      const box=await note.boundingBox();
      assert.ok(box&&box.x>=0&&box.x+box.width<=width+1&&box.y>=0&&box.y+box.height<=781,'whole hint fits the viewport');
      assert.match(await note.innerText(),/초록 러그와 벤치.*휴게실/);
      await b('기본 보기로 전환').click();assert.equal(await stage.getAttribute('data-office-floor'),'2');
      assert.doesNotMatch(await note.innerText(),/초록 러그|휴게실/);
    }finally{await page.close();}
  });
});
