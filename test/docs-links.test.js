// README·docs·운영 지침과 소개/지침/관제 화면의 내부 링크, 앵커, npm 명령이 실제로 있는지 전부 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {access,readFile,readdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=path=>readFile(resolve(root,path),'utf8');
const exists=path=>access(resolve(root,path)).then(()=>true,()=>false);
const site='https://stock-market-desk-phi.vercel.app';
// 다른 작업에서 함께 들어오는 화면. 합친 뒤에는 비워도 통과해야 한다.
const arriving=new Set(['stocks.html']);

const plain=text=>text.replace(/`([^`]*)`/g,'$1').replace(/\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/\*{1,2}([^*]+)\*{1,2}/g,'$1');
const slug=text=>plain(text).trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu,'').replace(/\s/g,'-');
function anchors(markdown){
  const seen=new Map(),out=new Set();
  for(const [,title] of markdown.replace(/^```[\s\S]*?^```/gm,'').matchAll(/^#{1,6}\s+(.+?)\s*$/gm)){
    const base=slug(title),n=seen.get(base)??0;
    seen.set(base,n+1);out.add(n?base+'-'+n:base);
  }
  return out;
}
const views=new Set([...(await read('public/index.html')).matchAll(/data-desk-view="([^"]+)"/g)].map(m=>m[1]));
const ids=html=>new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));

async function sitePage(url){
  if(url.pathname==='/'&&url.searchParams.has('view'))return views.has(url.searchParams.get('view'))?null:'없는 화면 이름';
  const file={'/':'home.html','/office.html':'command-center.html'}[url.pathname]??url.pathname.slice(1);
  if(arriving.has(file))return null;
  if(!await exists('public/'+file))return '없는 파일';
  if(url.hash&&file.endsWith('.html')&&!ids(await read('public/'+file)).has(decodeURIComponent(url.hash.slice(1))))return '없는 앵커';
  return null;
}

test('문서의 내부 링크와 앵커가 모두 열린다',async()=>{
  const files=['README.md','public/market-desk-guide.md',...(await readdir(resolve(root,'docs'))).filter(f=>f.endsWith('.md')).map(f=>'docs/'+f)];
  const broken=[];
  for(const file of files){
    const markdown=await read(file);
    for(const [,href] of markdown.matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/g)){
      if(href===site||href.startsWith(site+'/')||href.startsWith('/')){
        const why=await sitePage(new URL(href,site));
        if(why)broken.push([file,href,why]);
      }else if(!/^[a-z]+:/i.test(href)){
        const [path,hash]=href.split('#');
        const target=path?resolve(root,dirname(file),decodeURIComponent(path)):resolve(root,file);
        if(!await exists(target))broken.push([file,href,'없는 파일']);
        else if(hash&&target.endsWith('.md')&&!anchors(await readFile(target,'utf8')).has(decodeURIComponent(hash)))broken.push([file,href,'없는 앵커']);
      }
    }
  }
  assert.deepEqual(broken,[]);
});

test('문서가 안내하는 npm 명령이 package.json에 있다',async()=>{
  const scripts=JSON.parse(await read('package.json')).scripts,missing=[];
  for(const file of ['README.md','CLAUDE.md','public/market-desk-guide.md',...(await readdir(resolve(root,'docs'))).map(f=>'docs/'+f)])
    for(const [,name] of (await read(file)).matchAll(/npm run (?:--silent )?([a-z][a-z0-9-]*(?::[a-z0-9-]+)?)(?![a-z0-9:*-])/g))
      if(!Object.hasOwn(scripts,name))missing.push([file,name]);
  assert.deepEqual(missing,[]);
});

test('소개·지침·관제 화면의 링크가 모두 열리고 사라진 단추 이름을 안내하지 않는다',async()=>{
  const broken=[];
  for(const page of ['landing.html','guide.html','command-center.html'])
    for(const [,href] of (await read('public/'+page)).matchAll(/\b(?:href|src)="([^"]+)"/g)){
      if(/^(?:data|mailto):/.test(href))continue;
      const url=new URL(href,site+'/'+page);
      if(url.origin!==site)continue;
      const why=await sitePage(url);
      if(why)broken.push([page,href,why]);
    }
  assert.deepEqual(broken,[]);
  for(const file of ['README.md','public/market-desk-guide.md','docs/us-desktop.md','docs/us-market.md'])
    assert.doesNotMatch(await read(file),/Claude 결과 불러오기|명령 파일 다운로드/,file);
  assert.match(await read('public/home.html'),/>결과 파일 불러오기</);
  assert.match(await read('public/index.html'),/>터미널 기록 불러오기</);
  assert.match(await read('public/index.html'),/>명령 JSON 다운로드</);
});
