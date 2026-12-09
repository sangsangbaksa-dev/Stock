import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildScene,installState,mulberry} from '../public/upgrade.js';
import {AGENT_UPGRADE_REPOS} from '../public/agent-upgrade-data.js';

test('engine scene is deterministic and gives every repo its own cluster',()=>{
  const a=buildScene(AGENT_UPGRADE_REPOS),b=buildScene(AGENT_UPGRADE_REPOS);
  assert.equal(a.clusters.length,AGENT_UPGRADE_REPOS.length);
  assert.deepEqual(a.clusters.map(c=>c.pts.length),b.clusters.map(c=>c.pts.length));
  assert.deepEqual(a.engine[7],b.engine[7]);
  // 엔진은 원점에 있고, 군집 중심은 엔진 바깥에 놓인다
  for(const c of a.clusters)assert.ok(Math.hypot(c.center.x,c.center.y,c.center.z)>a.ER*2,c.repo.slug);
  // 별 수가 많은 리포가 더 많은 점을 가진다
  const big=a.clusters.find(c=>c.repo.slug==='obra/superpowers'),small=a.clusters.find(c=>c.repo.slug==='browser-use/browser-harness');
  assert.ok(big.pts.length>small.pts.length);
  const r=mulberry(1);assert.ok(r()>=0&&r()<1);
});

test('install cycle walks every repo once, then holds before starting over',()=>{
  const n=12;
  assert.deepEqual(installState(0,n),{done:0,current:0,progress:0});
  const mid=installState(5200*3+2600,n);
  assert.equal(mid.current,3);assert.equal(mid.done,3);assert.ok(Math.abs(mid.progress-.5)<1e-9);
  assert.deepEqual(installState(5200*12+100,n),{done:12,current:-1,progress:1});
  assert.equal(installState(5200*12+4200,n).current,0);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('upgrade page renders the engine, queue, traits and stars without errors on desktop and phone',{skip:!driver,timeout:40_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});
  t.after(()=>browser.close());
  for(const width of [390,1440]){
    const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.route('https://desk.test/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(path))return route.abort();
      const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[path.split('.').at(-1)];
      await route.fulfill({body:await readFile(new URL('../public'+path,import.meta.url)),contentType:type});
    });
    await page.goto('https://desk.test/upgrade.html');
    await page.waitForSelector('#up-queue li');
    assert.equal(await page.locator('#up-queue button').count(),12);
    assert.equal(await page.locator('#up-traits li').count(),6);
    assert.equal(await page.locator('#up-bars li').count(),12);
    assert.match(await page.locator('#up-callout h3').textContent(),/\S/);
    // 줄인 움직임 설정이면 멈춘 상태로 시작하고, 큐 버튼으로 해당 리포로 이동한다
    assert.equal(await page.locator('#up-pause').getAttribute('aria-pressed'),'true');
    await page.locator('#up-queue button').nth(8).click();
    assert.match(await page.locator('#up-callout h3').textContent(),/claude-mem/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no sideways scroll');
    // Blender 렌더 스프라이트(6칸 × 4줄)를 실제로 받아 엔진 자리에 쓴다
    assert.equal(await page.evaluate(()=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i.naturalWidth/i.naturalHeight);i.onerror=()=>ok(0);i.src='/assets/engine-sprite.webp';})),1.5);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
