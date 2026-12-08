import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('office immersive controls on native, denied and touch-only browsers',{skip:!driver,timeout:60000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  async function room(t,{touch=false,setup}={}){
    const page=await browser.newPage({viewport:touch?{width:390,height:844}:{width:1280,height:920},hasTouch:touch,isMobile:touch,reducedMotion:'reduce'});
    t.after(()=>page.close());page.setDefaultTimeout(7000);
    if(setup)await page.addInitScript(setup);
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url()),file=u.pathname.slice(1);
      if(u.origin!=='https://office.test'||!/^[\w-]+\.(html|js|css)$/.test(file))return r.abort();
      return r.fulfill({contentType:({html:'text/html',js:'text/javascript',css:'text/css'})[file.split('.').pop()],
        body:await readFile(new URL('../public/'+file,import.meta.url))});
    });
    await page.goto('https://office.test/office.html?renderer=canvas');
    await page.locator('.md-at-immersion').waitFor();return page;
  }
  const btn=(p,name)=>p.getByRole('button',{name,exact:true});
  const pose=p=>p.locator('.plan-you').getAttribute('transform');
  const changed=(p,from)=>p.waitForFunction(old=>{const a=document.querySelector('.plan-you').getAttribute('transform');return !!a&&a!==old;},from);
  await t.test('real native fullscreen, genuine click locks, no drag needed; explicit release and OS exit',async t=>{
    const p=await room(t);
    await btn(p,'전체 화면').click();
    await p.waitForFunction(()=>document.fullscreenElement===document.querySelector('.md-atelier'));
    assert.equal(await btn(p,'전체 화면 종료').getAttribute('aria-pressed'),'true');
    await btn(p,'1인칭 · 마우스 고정').click();
    await p.waitForFunction(()=>document.pointerLockElement===document.querySelector('.md-atelier-stage canvas'));
    assert.equal(await btn(p,'고정 해제 · Esc').getAttribute('aria-pressed'),'true');
    await p.waitForFunction(()=>document.querySelector('.plan-you').hasAttribute('transform'));
    const before=await pose(p);
    // Headless CDP absolute mouse moves include the inverse OS recenter event.
    // Exercise the page's delta handler under a genuinely acquired native lock.
    await p.evaluate(()=>document.pointerLockElement.dispatchEvent(new MouseEvent('mousemove',{movementX:32,movementY:-4,bubbles:true})));
    await changed(p,before);
    // An accessible keyboard gesture works even when the cursor cannot reach a button.
    await p.keyboard.press('Escape');
    await p.waitForFunction(()=>!document.pointerLockElement);
    assert.equal(await p.locator('.md-atelier-stage').getAttribute('data-office-view'),'walk');
    if(await p.evaluate(()=>!!document.fullscreenElement))await btn(p,'전체 화면 종료').click();
    await p.waitForFunction(()=>!document.fullscreenElement);
    await btn(p,'전체 화면').click();
    await p.waitForFunction(()=>!!document.fullscreenElement);
    await p.evaluate(()=>document.exitFullscreen());
    await p.waitForFunction(()=>document.querySelector('.md-at-immersion button:last-child').getAttribute('aria-pressed')==='false');
  });
  await t.test('lock/fullscreen policy denial leaves a working, unlocked drag camera',async t=>{
    const p=await room(t,{setup:()=>{
      Object.defineProperty(Element.prototype,'requestPointerLock',{value:()=>Promise.reject(new DOMException('denied','NotAllowedError'))});
      Object.defineProperty(Element.prototype,'requestFullscreen',{value:()=>Promise.reject(new DOMException('denied','NotAllowedError'))});
    }});
    await btn(p,'전체 화면').click();await p.getByRole('status').filter({hasText:'전체 화면 전환을 허용하지 않았습니다'}).waitFor();
    const inline=btn(p,'화면 축소');
    assert.equal(await inline.getAttribute('aria-pressed'),'true');
    assert.equal(await p.locator('.md-atelier').evaluate(root=>root.classList.contains('md-at-large')),true);
    await inline.press('Escape');
    assert.equal(await btn(p,'전체 화면').evaluate(b=>document.activeElement===b),true);
    assert.equal(await btn(p,'전체 화면').getAttribute('aria-pressed'),'false');
    await btn(p,'1인칭 · 마우스 고정').click();await p.getByRole('status').filter({hasText:'드래그해서 둘러보세요'}).waitFor();
    assert.equal(await p.evaluate(()=>!!document.pointerLockElement||!!document.fullscreenElement),false);
    const canvas=p.locator('.md-atelier-stage canvas').first();await canvas.scrollIntoViewIfNeeded();
    await p.waitForFunction(()=>document.querySelector('.plan-you').hasAttribute('transform'));
    const b=await canvas.boundingBox(),before=await pose(p),x=b.x+b.width*.6,y=b.y+b.height*.45;
    await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+35,y);await p.mouse.up();await changed(p,before);
  });
  await t.test('a fullscreen tour opens the physical lobby console once and returns to the same pose',async t=>{
    const p=await room(t);
    await btn(p,'전체 화면').click();
    await p.waitForFunction(()=>document.fullscreenElement===document.querySelector('.md-atelier'));
    await btn(p,'사장 1인칭').click();
    await btn(p,'오른쪽 회전').evaluate(b=>b.click());
    await btn(p,'오른쪽 이동').evaluate(b=>{for(let i=0;i<7;i++)b.click();});
    const use=btn(p,'바라보는 대상 열기 · 로비 배치 안내');await use.waitFor();
    const before=await pose(p);
    await use.evaluate(b=>{
      const close=document.exitFullscreen.bind(document);
      window.fixtureExits=0;
      document.exitFullscreen=()=>{window.fixtureExits++;return new Promise((resolve,reject)=>{
        setTimeout(()=>close().then(resolve,reject),60);
      });};
      b.click();b.click();
    });
    await p.locator('#office-plan').waitFor();
    assert.equal(await p.evaluate(()=>window.fixtureExits),1);
    assert.equal(await p.evaluate(()=>document.fullscreenElement),null);
    const back=btn(p,'3D 사옥으로 돌아가기');
    assert.equal(await back.evaluate(b=>document.activeElement===b),true);
    await back.click();
    const canvas=p.locator('.md-atelier-stage canvas').first();
    assert.equal(await canvas.evaluate(c=>document.activeElement===c),true);
    assert.equal(await pose(p),before);
  });
  await t.test('touch-only without fullscreen offers a labelled inline alternative and keeps the real pad',async t=>{
    const p=await room(t,{touch:true,setup:()=>{
      Object.defineProperty(Element.prototype,'requestFullscreen',{value:undefined});
      Object.defineProperty(Element.prototype,'requestPointerLock',{value:undefined});
    }});
    assert.equal(await btn(p,'1인칭 · 마우스 고정').count(),0);
    await btn(p,'화면 확대').tap();assert.equal(await btn(p,'화면 축소').getAttribute('aria-pressed'),'true');
    assert.equal(await p.evaluate(()=>!!document.fullscreenElement),false);
    await btn(p,'화면 축소').tap();await btn(p,'사장 1인칭').tap();
    assert.equal(await btn(p,'앞으로').isVisible(),true);
    assert.equal(await btn(p,'마우스 고정').count(),0);
    for(const size of [{width:390,height:640},{width:568,height:320}]){
      await p.setViewportSize(size);
      await btn(p,'화면 확대').tap();
      const bounds=await p.locator('.md-atelier').evaluate(root=>{
        const stage=root.querySelector('.md-atelier-stage'),pad=root.querySelector('.md-atelier-walk-tools');
        return {frame:stage.getBoundingClientRect().height,pad:pad.getBoundingClientRect().height,height:innerHeight,actionInDock:pad.contains(root.querySelector('.md-at-use'))};
      });
      assert.equal(bounds.actionInDock,true);
      assert.ok(bounds.frame+bounds.pad<=bounds.height,'scene and both rows fit in one viewport: '+JSON.stringify(bounds));
      await btn(p,'화면 축소').tap();
    }
  });
});
