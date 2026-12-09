import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {officeDeviceOrigin} from '../public/office-device-schema.js';
import {officeDeviceHandler} from '../lib/office-device-settings.js';
import {ownerHandle,passkeySession,sealPasskeySession} from '../lib/owner-passkey-session.js';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const mime={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'};
test('two browser contexts save wall preferences, reload and surface a stale edit without commands',{
  skip:!driver,timeout:30_000,
},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  let row=null,rev=0;
  const secret='08'.repeat(32),now=new Date('2026-12-09T04:00:00.000Z');
  const owner=sealPasskeySession('owner',{sub:ownerHandle.toString('base64url')},secret,now,300);
  const handle=officeDeviceHandler({config:()=>secret,clock:()=>now,store:{
    read:async()=>row&&structuredClone(row),
    write:async(value,prev)=>{if((row?.etag??null)!==prev)return null;const etag='r'+(++rev);row={value,etag};return etag;}
  }});
  const methods=[];
  async function device(width,authorized){
    const ctx=await browser.newContext({viewport:{width,height:850},reducedMotion:'reduce'});
    t.after(()=>ctx.close());
    if(authorized)await ctx.addCookies([{name:passkeySession,value:owner,url:officeDeviceOrigin,secure:true,httpOnly:true,sameSite:'Strict'}]);
    const page=await ctx.newPage();
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==officeDeviceOrigin)return route.abort();
      if(url.pathname==='/api/office-device-settings'){
        methods.push(req.method());
        const result={headers:{}};
        await handle({method:req.method(),body:req.postData(),headers:await req.allHeaders()},{
          setHeader(key,value){result.headers[key]=value;},
          status(value){result.status=value;return this;},
          json(value){result.json=value;return this;}
        });
        return route.fulfill(result);
      }
      const file=url.pathname==='/office.html'?'command-center.html':url.pathname.slice(1),type=mime[file.split('.').at(-1)];
      if(!type||!/^[a-z0-9./-]+$/.test(file))return route.abort();
      return route.fulfill({contentType:type,body:await readFile(new URL('../public/'+file,import.meta.url))});
    });
    await page.goto(officeDeviceOrigin+'/office.html');
    return page;
  }
  const a=await device(1440,true),b=await device(320,true),c=await device(390,false);
  const save=page=>page.getByRole('button',{name:'모든 기기에 저장'});
  const status=page=>page.locator('.cw-device-status');
  await a.getByText('기본값 · 아직 저장하지 않음',{exact:true}).waitFor();
  await b.getByText('기본값 · 아직 저장하지 않음',{exact:true}).waitFor();
  await c.getByRole('link',{name:'Waldo 패스키 로그인'}).waitFor();
  assert.equal(await save(c).isDisabled(),true);
  await a.locator('#cw-device-role').selectOption('risk');
  await a.locator('#cw-device-motion').uncheck();
  await save(a).click();
  await status(a).getByText('모든 기기에 저장했어요.').waitFor();
  await b.locator('#cw-device-role').selectOption('judge');
  await save(b).click();
  await b.getByText(/다른 기기의 저장본이 바뀌었어요/).waitFor();
  assert.equal(await save(b).isDisabled(),true);
  await b.getByRole('button',{name:'저장본 다시 불러오기'}).click();
  await b.getByText(/저장본 ·/).waitFor();
  assert.equal(await b.locator('#cw-device-role').inputValue(),'risk');
  assert.equal(await b.locator('#cw-device-motion').isChecked(),false);
  assert.equal(await b.getByRole('button',{name:/위험 배심/}).getAttribute('aria-pressed'),'true');
  assert.equal(await b.getByRole('button',{name:'회전 켜기'}).getAttribute('aria-pressed'),'false');
  assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(row.value.settings,{role:'risk',motion:'off'});
  assert.equal(methods.filter(x=>x==='POST').length,2);
});
