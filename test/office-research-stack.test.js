import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { RESEARCH_STACK_REPOS } from '../public/office-research-stack.js';

test('20 ordered, categorized candidate sources with explicit review status; no order endpoint',()=>{
  assert.deepEqual(RESEARCH_STACK_REPOS.map(r=>r.id),Array.from({length:20},(_,i)=>i+1));
  assert.equal(new Set(RESEARCH_STACK_REPOS.map(r=>r.slug)).size,20);
  assert.deepEqual(Object.values(RESEARCH_STACK_REPOS.reduce((o,r)=>{
    assert.match(r.revision,/^[a-f0-9]{40}$/);
    assert.ok(r.url.startsWith('https://github.com/'+r.slug+'/blob/'+r.revision+'/'));
    assert.ok(['기존 적용','이번 개선','원리만 참고','연구 참고','연결 제외'].includes(r.status));
    assert.ok(r.license&&r.mechanism&&r.boundary);
    assert.ok(Object.isFrozen(r));assert.ok(r.note);
    o[r.group]=(o[r.group]||0)+1;return o;
  },{})),[6,3,4,3,4]);
});
const binary=process.env.MARKET_DESK_CHROMIUM, modulePath=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('Chromium reference atlas: desktop and mobile, shared state, rendered telemetry and cleanup',
  {skip:!(binary&&modulePath)},async()=>{
  const {chromium}=await import(modulePath);
  const stub='<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:#111}</style><link rel="stylesheet" href="/office-research-stack.css"><main></main><script type="module">import {mountOfficeResearchStack as mount} from "/office-research-stack.js";window.clean=0;window.stack=mount(document.querySelector("main"),{mount3D:async(el,repo)=>{if(window.fail)throw Error();el.textContent=repo.name;el.addEventListener("researchstackselect",e=>el.textContent=e.detail.name);return ()=>window.clean++}});</script></html>';
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(stub);return;}
    if(!['/office-research-stack.css','/office-research-stack.js'].includes(req.url)){res.writeHead(404).end();return;}
    res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript':'text/css');res.end(await readFile(new URL('../public'+req.url,import.meta.url)));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
  try{
    browser=await chromium.launch({executablePath:binary,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
    for(const width of [1366,768,390,320]){
      const page=await browser.newPage({viewport:{width,height:width>800?900:820}});
      const failures=[],outside=[];page.on('pageerror',err=>failures.push(err.message));page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:'))outside.push(r.url())});
      await page.goto('http://127.0.0.1:'+server.address().port);const cards=page.locator('.ors-card');
      await cards.first().waitFor();assert.equal(await cards.count(),20);
      assert.equal(await page.locator('.ors-event').count(),0);
      assert.equal(await page.locator('.ors-empty').isVisible(),true);
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
      assert.equal(overflow,false,'horizontal overflow at '+width);
      const geom=await cards.evaluateAll(bs=>bs.map(b=>Math.round(b.getBoundingClientRect().height)));
      assert.ok(geom.every(h=>h>=44));
      if(process.env.MARKET_DESK_STACK_SCREENSHOT_DIR)await page.screenshot({path:process.env.MARKET_DESK_STACK_SCREENSHOT_DIR+'/office-research-stack-'+width+'.png',fullPage:true});
      await cards.nth(15).click();assert.equal(await page.locator('.ors-repo-title').innerText(),'quantstats');
      const selected=RESEARCH_STACK_REPOS[15];
      for(const where of ['.ors-info',...(width<=850?['.ors-mobile-detail']:[])]){
        const info=page.locator(where);assert.equal(await info.locator('a').getAttribute('href'),selected.url);
        assert.equal(await info.locator('.ors-badge').innerText(),selected.status);
        assert.equal(await info.locator('.ors-license').innerText(),'코드 · '+selected.license);
        assert.deepEqual(await info.locator('dd').allTextContents(),[selected.mechanism,selected.note,selected.boundary]);
      }
      assert.equal(await page.locator('.ors-wire.ors-active').count(),1);
      await page.getByRole('button',{name:'3D 궤도'}).click();
      assert.equal(await page.locator('.ors-orbit').innerText(),'quantstats');await cards.nth(16).click();
      assert.equal(await page.locator('.ors-orbit').innerText(),'FinRL-Trading');
      await page.getByRole('button',{name:'2D 회로'}).click();assert.equal(await page.evaluate(()=>window.clean),1);
      await page.evaluate(()=>window.fail=true);await page.getByRole('button',{name:'3D 궤도'}).click();
      await page.locator('.ors-axis').filter({hasText:'3D를 열 수 없어'}).waitFor();assert.equal(await page.locator('.ors-orbit').count(),0);
      await page.getByRole('combobox').selectOption('signals');assert.equal(await page.locator('.ors-card:visible').count(),4);
      assert.equal(await page.locator('.ors-repo-title').innerText(),'tradingview-indicator-for-ai-agents');
      await page.locator('.ors-card:visible').first().press('End');assert.equal(await page.locator('.ors-repo-title').innerText(),'tradingview-mathematical-indicator');
      assert.equal(await page.locator('.ors-card[aria-pressed="true"]').count(),1);
      await page.evaluate(()=>window.stack.update({modeLabel:'모의 회차',events:[{kind:'warning',time:'09:30',label:'<script>표본 점검</script>'}]}));
      assert.equal(await page.locator('.ors-event').innerText(),'09:30\n<script>표본 점검</script>');
      assert.equal(await page.locator('.ors-event script').count(),0);assert.equal(await page.locator('.ors-empty').isVisible(),false);
      await page.evaluate(()=>{window.stack.update({events:[]});window.stack.dispose();window.stack.dispose()});
      assert.equal(await page.locator('.ors-root').count(),0);
      assert.deepEqual(failures,[]);assert.deepEqual(outside,[]);await page.close();
    }
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
