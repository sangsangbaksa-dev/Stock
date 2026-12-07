import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {officeWalkable} from '../public/office-scene.js';

const model=JSON.parse(readFileSync(new URL('../public/office-blender-model.json',import.meta.url),'utf8'));
// Vertical probe through the exported architecture (exclude floor finishes and
// overhead fittings). Where a visitor can stand, their body must fit as well.
function occupied(floor,x,z){
  const {positions:p,triangles:t}=floor;
  for(let i=0;i<t.length;i+=4){
    const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3;
    const ax=p[a]/1000,az=p[a+2]/1000,bx=p[b]/1000,bz=p[b+2]/1000,cx=p[c]/1000,cz=p[c+2]/1000;
    if(x<Math.min(ax,bx,cx)||x>Math.max(ax,bx,cx)||z<Math.min(az,bz,cz)||z>Math.max(az,bz,cz))continue;
    const det=(bz-cz)*(ax-cx)+(cx-bx)*(az-cz);
    if(Math.abs(det)<1e-10)continue;
    const u=((bz-cz)*(x-cx)+(cx-bx)*(z-cz))/det,v=((cz-az)*(x-cx)+(ax-cx)*(z-cz))/det,w=1-u-v;
    if(Math.min(u,v,w)<-1e-8)continue;
    const y=(u*p[a+1]+v*p[b+1]+w*p[c+1])/1000;
    if(y>.18&&y<1.98)return true;
  }
  return false;
}
const anchors=[[-5.2,-2.3],[-1.5,-2.3],[2.5,-2.3],[4.9,1.65]];
test('all 13 occupied desks leave both chair-side approaches open without clipping seats or tabletops',()=>{
  for(const floor of model.floors){
    for(const [x,z] of floor.level===3?[...anchors,[-2.1,1.65]]:anchors){
      const fit=(dx,dz)=>officeWalkable(x+dx,z+dz,floor.level);
      for(const side of [-1,1]){
        const dx=side*.97;
        for(const r of [-.20,0,.20])assert.equal(occupied(floor,x+dx+r,z+1.06),false,'shoulder-width clear in the actual mesh');
        for(const dz of [1.46,1.36,1.26,1.16,1.06,.96])assert.ok(fit(dx,dz),'chair-side aisle blocked: '+[floor.level,x,z,dx,dz]);
        assert.ok(occupied(floor,x+dx,z+.50),'actual desk surface');
        assert.equal(fit(dx,.70),false,'keep some shoulder clearance before the desktop');
      }
      assert.ok(occupied(floor,x,z+1.13),'actual chair back');
      assert.equal(fit(0,1.33),false,'a visitor may not overlap the chair with their body');
      assert.ok(fit(0,1.41),'leave space beyond the chair back');
    }
  }
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('visitor can walk alongside the chair and stops at the visible worktop on desktop and phone',{skip:!driver,timeout:60_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(()=>browser.close());
  for(const width of [1280,390])await t.test(width+'px',async()=>{
    const page=await browser.newPage({viewport:{width,height:780},hasTouch:width<500,isMobile:width<500});
    try{
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url()),name=url.pathname.slice(1),ext=name.split('.').at(-1);
        if(url.origin!=='https://office.test'||route.request().method()!=='GET'||!(/^[\w-]+\.(html|js|css)$/.test(name)||['office-blender-model.json','office-makehuman-people.json'].includes(name)))return route.abort();
        return route.fulfill({body:readFileSync(new URL('../public/'+name,import.meta.url)),contentType:({html:'text/html',js:'text/javascript',css:'text/css',json:'application/json'})[ext]});
      });
      await page.goto('https://office.test/office.html');
      await page.locator('.md-atelier-stage[data-renderer=blender]').waitFor();
      const button=name=>page.getByRole('button',{name,exact:true});
      await button('정문 가까이').click();await button('로비 입장').click();
      const plan=page.locator('.md-at-plan'),pointer=plan.locator('.plan-you');
      if(!await plan.evaluate(el=>el.open))await plan.locator('summary').click();
      await plan.scrollIntoViewIfNeeded();
      const step=async(name,n)=>button(name).evaluate((el,n)=>{for(let i=0;i<n;i++)el.click();},n);
      await step('오른쪽 이동',11);await step('앞으로',2);
      // Standing to the left of the front-right chair, not at a phantom
      // full-width chair back. Read the live floorplan, not officeWalkable().
      const pose=()=>pointer.evaluate(el=>{
        const m=el.transform.baseVal.getItem(0).matrix;return {x:m.e,z:m.f};
      });
      await page.waitForFunction(()=>document.querySelector('.plan-you').transform.baseVal.getItem(0).matrix.f<2.75);
      const before=await pose();assert.ok(before.z>2.5&&before.x>3.8&&before.x<4.1);
      await step('앞으로',3);
      // A diagonal movement slides along the desk, proving the next frame
      // has been drawn while the tabletop prevents motion on the Z axis.
      await page.waitForFunction(x=>document.querySelector('.plan-you').transform.baseVal.getItem(0).matrix.e<x-.10,before.x);
      assert.equal((await pose()).z,before.z,'desk should stop forward travel');
    }finally{await page.close();}
  });
});
