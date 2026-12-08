import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('two isolated browsers see one notebook and deleting a save removes it on refresh',{skip:!driver,timeout:25000},async t=>{
  const {chromium}=await import(driver);
  const b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
  const origin='https://desk-history.test';
  const rows=[];let id=0;
  const page=async width=>{
    const p=await b.newPage({viewport:{width,height:800}});
    await p.route('**/*',async r=>{
      const url=new URL(r.request().url());if(url.origin!==origin)return r.abort();
      if(url.pathname==='/api/input-history'){
        const method=r.request().method();
        if(method==='POST'){
          const {body}=r.request().postDataJSON();
          const record={id:String(++id),body,createdAt:'2026-12-08T07:30:00Z'};
          rows.unshift(record);
          return r.fulfill({status:201,json:{record}});
        }
        if(method==='DELETE'){
          const {id}=r.request().postDataJSON(),at=rows.findIndex(x=>x.id===id);
          if(at>=0)rows.splice(at,1);
          return r.fulfill({json:{deleted:at>=0}});
        }
        return r.fulfill({json:{records:rows,before:null}});
      }
      if(!/^\/input-history\.(html|js|css)$/.test(url.pathname))return r.abort();
      const ext=url.pathname.split('.').at(-1);
      return r.fulfill({body:await readFile(new URL('../public'+url.pathname,import.meta.url)),
        contentType:{html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8'}[ext]});
    });
    await p.goto(origin+'/input-history.html');return p;
  };
  const [phone,pc]=await Promise.all([page(390),page(1280)]);
  const raw='<b>긴급 관찰만</b>';
  await phone.getByRole('textbox',{name:'새 지침 또는 메모'}).fill(raw);
  await phone.getByRole('button',{name:'기록 남기기'}).click();
  await phone.getByText('모든 기기에 저장했습니다.').waitFor();
  await pc.getByRole('button',{name:'최신 기록'}).click();
  await pc.getByText(raw,{exact:true}).waitFor();
  assert.equal(await pc.locator('#history-list b').count(),0,'saved notes render as plain text');
  pc.once('dialog',dialog=>dialog.accept());
  await pc.getByRole('button',{name:'이 글 삭제'}).click();
  await pc.getByText('공유 기록에서 삭제했습니다.').waitFor();
  await phone.getByRole('button',{name:'최신 기록'}).click();
  await phone.getByText('저장한 글이 없습니다.').waitFor();
});
