import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {officeFacilityAt,officeWalkable,officeSightTarget,researchOrbitFaces,researchOrbitAnchor} from '../public/office-scene.js';

test('facility sightlines and collision envelopes agree on every floor',()=>{
  for(const [i,view] of ['plan','stack','terminal'].entries()){
    const level=i+1,face={x:2.85,z:4.02,yaw:0,pitch:0,jump:0};
    assert.equal(officeFacilityAt(level).view,view);
    assert.equal(officeSightTarget(face,level),'facility:'+view);
    for(const altered of [{z:3.01},{x:1.99},{yaw:Math.PI},{pitch:1.1},{z:7}])assert.notEqual(officeSightTarget({...face,...altered},level),'facility:'+view);
    const zone=[2.32,2.70,2.85,3.38];
    for(const x of zone){
      assert.ok(!officeWalkable(x,3.12,level),'cannot enter plinth');
      assert.ok(!officeWalkable(x,3.41,level),'player radius clears wall');
      assert.ok(officeWalkable(x,3.77,level),'corridor still open');
    }
    for(let x=2.5;x<=5;x+=.1)assert.ok(officeWalkable(x,3.87,level),'visitor can cross the corridor');
  }
});

test('Claude orbit is a bounded 3D installation above the floor-two console',()=>{
  const origin=researchOrbitAnchor,first=researchOrbitFaces(0),side=researchOrbitFaces(Math.PI/2);
  assert.ok(first.length>200&&first.length<380);assert.equal(first.length,side.length);
  assert.notDeepEqual(first,side);
  assert.ok(first.some(f=>f.vertices.every(p=>p[2]>origin.z+.065&&p[2]<origin.z+.08)));
  const coords=first.flatMap(f=>f.vertices);
  assert.ok(coords.every(p=>p.every(Number.isFinite)&&Math.abs(p[0]-origin.x)<.44&&
    Math.abs(p[2]-origin.z)<.44&&p[1]>1.89&&p[1]<2.75));
  const aimed={x:origin.x,z:4.65,yaw:0,pitch:.48,jump:0};
  assert.equal(officeSightTarget(aimed,2),'facility:stack');
  for(const f of [1,3])assert.ok(!officeSightTarget(aimed,f)?.startsWith('facility:'));
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('one headquarters: touch or keyboard opens each physical station and returns to the same floor',{
  skip:!driver,timeout:65_000},async t=>{
  const {chromium}=await import(driver);
  const b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM,
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});t.after(()=>b.close());
  for(const [width,renderer] of [[390,'canvas'],[1280,'blender']])await t.test(width+'px '+renderer,async()=>{
    const p=await b.newPage({viewport:{width,height:860},hasTouch:width<500,reducedMotion:'reduce'});
    try{
      await p.route('**/*',async r=>{
        const url=new URL(r.request().url()),f=url.pathname.slice(1);
        if(url.origin!=='https://hq.test'||!(/^[-\w]+\.(js|css|html)$/.test(f)||['office-blender-model.json','office-makehuman-people.json'].includes(f)))return r.abort();
        const m=f.split('.').at(-1);
        return r.fulfill({body:await readFile(new URL('../public/'+f,import.meta.url)),
          contentType:{js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',html:'text/html; charset=utf-8',json:'application/json'}[m]});
      });
      await p.goto('https://hq.test/office.html'+('?renderer='+renderer));
      await p.locator('.md-atelier-stage[data-renderer='+renderer+']').waitFor();
      assert.equal(await p.locator('.office-view-tabs button').count(),1,'three old work tabs are gone');
      const button=name=>p.getByRole('button',{name,exact:true}),stage=p.locator('.md-atelier-stage'),canvas=stage.locator('canvas');
      const step=async(name,n)=>await button(name).evaluate((b,n)=>{for(let i=0;i<n;i++)b.click();},n);
      await button('사장 1인칭').click();
      for(const [i,r] of [
        {view:'plan',role:'session',name:'로비 배치 안내',turns:1,steps:7},
        {view:'stack',role:'debate-triage',name:'연구층 리서치 관제',turns:1,steps:7},
        {view:'terminal',role:'evidence-juror',name:'의사결정층 분석 터미널',turns:3,steps:0},
      ].entries()){
        if(i)await p.getByLabel('사무실 역할 선택').selectOption(r.role);
        await step('오른쪽 회전',r.turns);
        await step('오른쪽 이동',r.steps);
        await canvas.scrollIntoViewIfNeeded();
        const use=button('바라보는 대상 열기 · '+r.name);
        await use.waitFor();
        assert.equal(await use.evaluate(b=>!!b.closest('.md-atelier-walk-tools')),width<500);
        if(width<500)await use.tap();else{await canvas.focus();await p.keyboard.press('KeyE');}
        await p.locator('#office-'+r.view).waitFor();
        assert.equal(new URL(p.url()).searchParams.get('view'),r.view);
        if(r.view==='stack'){
          assert.equal(new URL(p.url()).searchParams.get('visual'),'3d');
          await p.locator('#office-stack .md-orbit canvas').waitFor();
          assert.equal(await button('3D 궤도').getAttribute('aria-pressed'),'true');
        }
        const back=button('3D 사옥으로 돌아가기');assert.equal(await back.evaluate(n=>n===document.activeElement),true);
        await back.click();await canvas.waitFor();
        assert.equal(await stage.getAttribute('data-office-floor'),String(i+1));
        assert.equal(await stage.getAttribute('data-office-view'),'walk');
        assert.equal(await canvas.evaluate(n=>n===document.activeElement),true);
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
      }
    }finally{await p.close();}
  });
});
