import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;

test('phone bottom navigation keeps seven links visible and focus clear at 200% text', {skip:!driver,timeout:40_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  for(const width of [320,390])await t.test(width+'px',async()=>{
    const page=await browser.newPage({viewport:{width,height:760},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
    try{
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin!=='https://desk.test')return route.abort();
        const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
        if(!/^[-\w.]+\.(?:css|html|json|js)$/.test(name))return route.fulfill({status:404});
        try{
          const body=await readFile(new URL('../public/'+name,import.meta.url));
          const type={js:'text/javascript',css:'text/css',html:'text/html',json:'application/json'}[name.split('.').at(-1)];
          return route.fulfill({body,contentType:type+'; charset=utf-8'});
        }catch(e){if(e.code!=='ENOENT')throw e;return route.fulfill({status:404});}
      });
      await page.goto('https://desk.test/?view=flow');
      const data=page.locator('[data-flow-node="data"]'),mast=page.locator('.desk-mast');
      await data.waitFor();
      const shortcut=page.getByRole('link',{name:'클로드 코드 3D',exact:true});
      assert.equal(await shortcut.getAttribute('href'),'/office.html?view=stack&visual=3d');
      const before=await mast.evaluate(node=>{
        const links=[...node.querySelectorAll('.desk-nav a')],counts={};
        for(const link of links){const y=Math.round(link.getBoundingClientRect().top);counts[y]=(counts[y]??0)+1;}
        const first=document.querySelector('[data-flow-node="data"]').getBoundingClientRect();
        return {rows:Object.values(counts),position:getComputedStyle(node).position,
          flowTop:first.top,flowBottom:first.bottom,w:document.documentElement.scrollWidth,
          navTop:node.querySelector('.desk-nav').getBoundingClientRect().top, navBottom:node.querySelector('.desk-nav').getBoundingClientRect().bottom,
          extrasBelow:document.querySelector('.krx-network-paper').getBoundingClientRect().top>first.bottom};
      });
      assert.deepEqual(before.rows,[7]);assert.equal(before.position,'relative');
      assert.equal(before.w,width);assert.ok(before.flowTop>=0&&before.flowBottom<=before.navTop && before.navBottom<=760,JSON.stringify(before));
      assert.equal(before.extrasBelow,true);
      await page.evaluate(()=>window.scrollTo({top:document.querySelector('.krx-network-viewport').getBoundingClientRect().top+scrollY-1,behavior:'instant'}));
      await data.focus();
      const after=await page.evaluate(()=>{
        const node=document.querySelector('[data-flow-node="data"]'),r=node.getBoundingClientRect(),
          hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return {mast:document.querySelector('.desk-mast').getBoundingClientRect().bottom,
          top:r.top,bottom:r.bottom,navTop:document.querySelector('.desk-nav').getBoundingClientRect().top,hit:node.contains(hit)};
      });
      assert.ok(after.mast<0&&after.top>0&&after.bottom<after.navTop&&after.hit,JSON.stringify(after));
      await page.addStyleTag({content:'html{font-size:200%}'});
      const zoom=page.getByRole('button',{name:'확대 보기',exact:true});
      await zoom.focus();await page.keyboard.press('Enter');
      const map=page.locator('.krx-network-viewport');
      assert.equal(await map.getAttribute('data-mode'),'actual');
      await page.locator('.krx-network-jumps').getByRole('button',{name:'에이전트 검토'}).focus();
      await page.keyboard.press('Enter');
      const snap=()=>page.evaluate(()=>{
        const e=document.activeElement,r=e.getBoundingClientRect(),nav=document.querySelector('.desk-nav').getBoundingClientRect();
        const p=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return {e:e.id||e.textContent,top:r.top,bottom:r.bottom,nav:nav.top,hit:e.contains(p),width:document.documentElement.scrollWidth};
      });
      const enlarged=await snap();
      assert.match(enlarged.e,/^krx-flow-manual$/);
      assert.ok(enlarged.hit&&enlarged.bottom<enlarged.nav,JSON.stringify(enlarged));
      await page.keyboard.press('Escape');assert.equal(await map.getAttribute('data-mode'),'fit');
      const last=page.locator('[data-flow-node]').last();await last.scrollIntoViewIfNeeded();await last.focus();
      const atEnd=await snap();
      assert.ok(atEnd.hit&&atEnd.top>=0&&atEnd.bottom<=atEnd.nav,JSON.stringify(atEnd));
      const detail=page.getByRole('button',{name:'역할 상세 보기',exact:true});
      await detail.focus();await page.keyboard.press('Enter');
      const detailFocus=await snap();
      assert.equal(detailFocus.e,'krx-network-detail-title');
      assert.ok(detailFocus.hit&&detailFocus.bottom<detailFocus.nav,JSON.stringify(detailFocus));
      const importLink=page.getByRole('link',{name:'기록 불러오기',exact:true});
      await importLink.focus();await page.keyboard.press('Enter');
      await page.locator('#desk-title').waitFor();
      const imported=await snap();
      assert.equal(imported.e,'desk-title');
      assert.ok(imported.hit&&imported.top>=0&&imported.bottom<imported.nav,JSON.stringify(imported));
      assert.equal(imported.width,width);
      const beforeFiles=await page.locator('#desktop-file').evaluate(el=>el.files.length);
      assert.equal(beforeFiles,0);
    }finally{await page.close();}
  });
});
