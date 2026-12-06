// Optional browser regression against production-shaped local files only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildPages} from '../scripts/build-pages.mjs';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;

test('guide search, keyboard jump, history and bookmarks on mobile and desktop, including read-only Pages', {skip:!driver,timeout:90_000}, async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  const temp=await mkdtemp(join(tmpdir(),'market-desk-guide-test-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const mirror=join(temp,'mirror');
  await buildPages(mirror);
  const origin='https://guide.test';
  const section='일반 심층 검토 모델 구성';
  const id='guide-section-일반-심층-검토-모델-구성';
  const fragment='#'+encodeURIComponent(id);
  const mime={js:'text/javascript',css:'text/css',html:'text/html',md:'text/plain'};
  for(const [width,path] of [[320,'/?view=guide'],[1440,'/?view=guide'],[412,'/guide.html'],[390,'/Stock/guide.html'],[375,'/Stock/desk.html?view=guide']]){
    const context=await browser.newContext({viewport:{width,height:760}});
    try{
      const page=await context.newPage(), errors=[], requests=[];
      page.setDefaultTimeout(4500);
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url()),isMirror=url.pathname.startsWith('/Stock/');
        const file=url.pathname==='/'?'index.html':url.pathname.slice(isMirror?7:1);
        requests.push(url.pathname);
        if(url.origin!==origin||!/^[a-z0-9-]+\.(js|css|html|md)$/.test(file))
          return route.fulfill({status:404,body:''});
        const body=await readFile(isMirror?join(mirror,file):new URL('../public/'+file,import.meta.url)).catch(()=>null);
        return route.fulfill(body?{contentType:mime[file.split('.').at(-1)],body}:{status:404,body:''});
      });

      const visibleHeading=()=>page.waitForFunction(id=>{
        const rect=document.getElementById(id)?.getBoundingClientRect();
        const mast=document.querySelector('.desk-mast')?.getBoundingClientRect();
        return rect&&rect.top>=Math.max(0,(mast?.bottom??0)-2)&&rect.top<innerHeight/2;
      },id,{timeout:5000});
      await page.goto(origin+path+fragment);
      await visibleHeading();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.goto(origin+path);
      await page.getByText('목차와 항목 검색',{exact:true}).click();
      const search=page.getByRole('searchbox',{name:'항목 제목 검색'});
      await search.fill('존재하지 않는 제목');
      await page.getByText('일치하는 항목이 없습니다.',{exact:true}).waitFor();
      await search.fill('일반 모델 구성');
      const result=page.getByRole('navigation',{name:'운영 지침 목차'}).getByRole('link',{name:section,exact:true});
      assert.equal(await result.getAttribute('href'),fragment);
      assert.equal(await page.locator('#guide-contents li:visible').count(),1);
      await result.focus();
      const initial=await page.evaluate(()=>scrollY);
      await page.keyboard.press('Enter');
      await visibleHeading();
      assert.equal(new URL(page.url()).hash,fragment);
      assert.equal(await page.evaluate(()=>document.activeElement.id),id);
      await page.goBack();
      await page.waitForFunction(y=>Math.abs(scrollY-y)<3,initial,{timeout:5000});
      await page.goForward();
      await visibleHeading();
      assert.deepEqual(errors,[]);
      assert.ok(!requests.some(path=>/\/api\/status|\/app\.js/.test(path)));
    }finally{await context.close();}
  }
});
