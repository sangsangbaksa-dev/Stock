#!/usr/bin/env node
// Market Desk 수리기사: 화면 파일을 점검하고, 되돌릴 수 있는 고장만 고친다.
//   npm run mechanic                    점검만
//   npm run mechanic -- --fix           생성 파일 재생성 + 사라진 화면 파일 복구
//   npm run mechanic -- --restore FILE  문법이 깨진 화면 파일을 마지막 커밋으로 되돌림(깨진 본은 보관)
// 주문·계정·장부·시세·배포는 다루지 않는다.
import {execFileSync,spawnSync} from 'node:child_process';
import {copyFile,lstat,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,join,posix,relative,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const generated=['teams.js','competition.js'];
const slash=path=>path.split(sep).join('/');
async function walk(dir,base=dir){
  const out=[];
  for(const entry of await readdir(dir,{withFileTypes:true})){
    if(entry.name==='node_modules'||entry.name.startsWith('.'))continue;
    const path=join(dir,entry.name);
    if(entry.isDirectory())out.push(...await walk(path,base));
    else if(entry.isFile())out.push(slash(relative(base,path)));
  }
  return out;
}
const git=(root,args)=>execFileSync('git',args,{cwd:root,maxBuffer:32*1024*1024,stdio:['ignore','pipe','ignore']});
const tracked=root=>{
  try{return git(root,['ls-tree','-r','--name-only','-z','HEAD','--','public']).toString('utf8').split('\0').filter(Boolean);}
  catch{return null;}
};
const importPattern=/(?:^|[;\n}])\s*(?:import|export)\s*(?:[\w$*{][^'"`;]*?\sfrom\s*|(?=['"]))['"]([^'"]+)['"]/g;
const linkPattern=/<(?:script|link|img|source)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/g;
const target=(from,link)=>{
  const clean=link.split(/[?#]/)[0];
  if(!clean||/^(?:[a-z]+:|\/\/|\/api\/|\/$)/i.test(clean))return null;
  return clean.startsWith('/')?clean.slice(1):posix.normalize(posix.join(posix.dirname(from),clean));
};

export async function inspect(root){
  const pub=join(root,'public'),faults=[];
  const add=(kind,file,detail)=>faults.push({kind,file:'public/'+file,detail});
  const files=await walk(pub),present=new Set(files),known=tracked(root);
  for(const file of known??[])if(!present.has(file.slice(7)))add('missing',file.slice(7),'커밋에는 있는데 폴더에 없습니다.');
  const gone=new Set(faults.map(f=>f.file.slice(7)));
  for(const file of generated){
    if(!present.has(file)){if(!gone.has(file))add('missing',file,'생성 파일이 없습니다.');continue;}
    const [a,b]=await Promise.all([readFile(join(root,'lib',file)),readFile(join(pub,file))]);
    if(!a.equals(b))add('stale',file,'lib/'+file+'와 다릅니다.');
  }
  for(const file of files){
    if(!/\.(?:js|html|json)$/.test(file))continue;
    const text=await readFile(join(pub,file),'utf8');
    if(!text.trim()){add('broken',file,'빈 파일입니다.');continue;}
    if(file.endsWith('.json')){try{JSON.parse(text);}catch{add('broken',file,'JSON 형식이 깨졌습니다.');}continue;}
    if(file.endsWith('.js')){
      const run=spawnSync(process.execPath,['--input-type=module','--check'],{input:text,encoding:'utf8',timeout:20_000});
      if(run.status!==0){add('broken',file,run.stderr?.match(/^\w*Error:.*$/m)?.[0]??'문법 검사를 마치지 못했습니다.');continue;}
    }
    for(const [,link] of text.matchAll(file.endsWith('.js')?importPattern:linkPattern)){
      if(file.endsWith('.js')&&!/^[./]/.test(link))continue;
      const to=target(file,link);
      if(to&&!present.has(to)&&!gone.has(to))add('link',file,'없는 파일을 부릅니다: '+to);
    }
  }
  return {faults,checked:files.length,git:known!==null};
}

export async function repair(root,faults){
  const done=[];
  for(const {kind,file} of faults){
    const name=file.slice(7),path=join(root,file);
    if((kind==='stale'||kind==='missing')&&generated.includes(name)){
      await copyFile(join(root,'lib',name),path);done.push(file+' 다시 생성');
    }else if(kind==='missing'){
      await mkdir(dirname(path),{recursive:true});
      await writeFile(path,git(root,['show','HEAD:'+file]),{flag:'wx'});done.push(file+' 마지막 커밋에서 복구');
    }
  }
  return done;
}

// 사람이 파일을 지목할 때만 쓴다. 깨진 본은 지우지 않고 옆 폴더에 남긴다.
export async function restore(root,file,now=new Date()){
  file=slash(relative(root,resolve(root,file)));
  if(!/^public\/[^\0]+$/.test(file))throw Error('public 안의 파일만 되돌립니다.');
  if(!tracked(root)?.includes(file))throw Error('마지막 커밋에 없는 파일이라 되돌릴 수 없습니다.');
  const path=join(root,file),info=await lstat(path);
  if(!info.isFile()||info.nlink!==1)throw Error('일반 파일만 되돌립니다.');
  const {faults}=await inspect(root);
  if(!faults.some(f=>f.file===file&&f.kind==='broken'))throw Error('깨진 파일이 아니라서 되돌리지 않습니다. 작업 중인 변경을 지울 수 있습니다.');
  const backup=join(root,'.mechanic',now.toISOString().replace(/[:.]/g,'-'),file);
  await mkdir(dirname(backup),{recursive:true});
  await copyFile(path,backup);
  await writeFile(path,git(root,['show','HEAD:'+file]));
  return slash(relative(root,backup));
}

export async function main(args,root=fileURLToPath(new URL('..',import.meta.url)),print=console.log){
  if(args.length===2&&args[0]==='--restore'){
    print('되돌렸습니다. 깨진 본: '+await restore(root,args[1]));args=[];
  }else if(args.length>1||(args.length===1&&args[0]!=='--fix'))throw Error('사용법: npm run mechanic [-- --fix | --restore public/파일]');
  let result=await inspect(root);
  if(args[0]==='--fix'){
    for(const line of await repair(root,result.faults))print('고침  '+line);
    result=await inspect(root);
  }
  const label={missing:'없음',stale:'어긋남',broken:'깨짐',link:'끊김'};
  for(const f of result.faults)print(label[f.kind]+'  '+f.file+' — '+f.detail);
  if(!result.git)print('git 기록을 읽지 못해 사라진 파일은 확인하지 못했습니다.');
  print(result.faults.length?`고장 ${result.faults.length}건 · 파일 ${result.checked}개 점검`:`이상 없음 · 파일 ${result.checked}개 점검`);
  return result.faults.length||!result.git?1:0;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  main(process.argv.slice(2)).then(code=>{process.exitCode=code;},error=>{console.error(error.message);process.exitCode=1;});
