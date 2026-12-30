import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('a second touch on the first-person canvas does not take the original look gesture',{
  skip:!driver,timeout:45000,
},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url()),name=u.pathname.slice(1);
    if(u.origin!=='https://office.test'||!/^[-\w]+\.(html|css|js|json)$/.test(name))return route.abort();
    return route.fulfill({contentType:({html:'text/html',js:'text/javascript',css:'text/css',json:'application/json'})[name.split('.').at(-1)],
      body:await readFile(new URL('../public/'+name,import.meta.url))});
  });
  await page.goto('https://office.test/office.html?renderer=canvas');
  await page.getByRole('button',{name:'사장 1인칭',exact:true}).tap();
  const canvas=page.locator('.md-atelier-stage canvas').first();
  await canvas.scrollIntoViewIfNeeded();
  const plan=page.locator('.md-at-plan');
  if(!await plan.evaluate(el=>el.open))await plan.locator('summary').tap();
  const box=await canvas.boundingBox(),pt=(x,y,id)=>({x:Math.round(box.x+box.width*x),y:Math.round(box.y+box.height*y),id});
  // Use distinct, small contact IDs accepted by Chromium's touch event protocol.
  const left=pt(.67,.40,1),right=pt(.70,.68,2);
  for(const p of [left,right])assert.equal(await canvas.evaluate((el,p)=>el.ownerDocument.elementFromPoint(p.x,p.y)===el,p),true);
  const client=await page.context().newCDPSession(page);
  const dispatch=(type,...touchPoints)=>client.send('Input.dispatchTouchEvent',{type,touchPoints});
  const pose=async()=>{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
    return page.locator('.plan-you').getAttribute('transform');};
  const initial=await pose();assert.match(initial,/rotate/);
  await dispatch('touchStart',left);left.x+=15;await dispatch('touchMove',left);
  const moved=await pose();assert.notEqual(moved,initial);
  await dispatch('touchStart',left,right);
  right.x+=13;await dispatch('touchMove',left,right);
  assert.equal(await pose(),moved,'joining finger must not rotate the camera');
  left.x+=21;await dispatch('touchMove',left,right);
  const primary=await pose();assert.notEqual(primary,moved,'original finger must still control the look direction');
  await dispatch('touchEnd');
  await dispatch('touchStart',right);right.x+=14;await dispatch('touchMove',right);
  assert.notEqual(await pose(),primary,'a fresh gesture must be accepted after release');
  await dispatch('touchEnd');
  // A primary contact on the walking pad must not prevent a second contact from looking.
  const pad=page.getByRole('button',{name:'왼쪽 이동',exact:true}),pb=await pad.boundingBox();
  const held={id:3,x:Math.round(pb.x+pb.width/2),y:Math.round(pb.y+pb.height/2)};
  assert.equal(await pad.evaluate((el,p)=>el.contains(document.elementFromPoint(p.x,p.y)),held),true);
  const untilPad=await pose();
  await dispatch('touchStart',held);await dispatch('touchStart',held,right);
  right.x+=17;await dispatch('touchMove',held,right);
  const walkingLook=await pose();
  assert.notEqual(walkingLook.split(' rotate')[0],untilPad.split(' rotate')[0],'movement pad stays held');
  assert.notEqual(walkingLook.split(' rotate')[1],untilPad.split(' rotate')[1],'secondary canvas contact may start look when unowned');
  await dispatch('touchEnd');
});
