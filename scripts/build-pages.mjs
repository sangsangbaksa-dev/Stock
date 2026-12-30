import {copyFile,lstat,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

// Only these public, source-controlled application assets belong in the mirror.
// In particular, never publish .env, .market-desk, API handlers, operational JSON exports,
// credentials, broker files, snapshots, or an automatic directory dump.
const assets=[
  'mechanic.js','account.css','app.js','commands.css','comparison.js','competition.js','desktop-file-import.js','desktop.js',
  'flow-krx.css','flow-legacy.js','flow-observation.js','flow-records-panel.js','flow.js',
  'guide.css','guide.html','guide.js','index.html','krx-auto-readiness.js','krx-budget-receipt.js',
  'krx-budget.js','krx-coverage.js','krx-dispatch-record.js','krx-health.js','krx-holding-sweep-record.js','krx-industry.js',
  'krx-paper-execution.js','krx-risk-ratio.js','krx-paper-week-evidence.js','krx-result.js','krx-review-roles.js','krx-scheduler-report.js',
  'krx-subinterval-drawdown.js','krx-sweep.js','krx-watch-status.js','landing.css','landing.html',
  'landing.js','desk-menu.css','desktop-legacy.js','market-desk-guide.md','market-scope.js','navigation.js','command-center.html','office-state.js','office-orbit.css','office-orbit.js',
  'ops-budget-receipt-panel.js',
  'ops-observation-policy.js','performance-attribution.js','style.css','teams.js','trade-case.js',
  'us-equities.js','universe.css','universe.js','research.html','research.css','research.js',
  'krx-research.js','krx-research-demo.js','krx-research-worker.js','krx-research-format.js','ds.css','favicon.svg','office-command-wall.js','office-command-wall.css','assets/og-image.jpg','mobile.css','mobile.js',
  'krx-hurdle.js','krx-headroom.js','krx-underwater.js','krx-day-grid.js','krx-xray.js','krx-circuit.js','xray-panel.js','xray.css','assets/headroom-level.webp','assets/underwater-tank.webp','assets/daygrid-tiles.webp','assets/hero-desk.webp','assets/hero-desk-sm.webp','assets/hurdle-scale.webp',
  ...['overview','search','records','research','agents','office','guide'].map(name=>`assets/icons/${name}.webp`),'assets/icons/clawd.webp',
  'research-evidence.js','krx-ticker-window-coverage.js','krx-quant-stats.js','krx-factor-check.js','research-quant.js','research-quant.css','agents-state.js',
  'upgrade.html','upgrade.css','upgrade.js','engine-tools.js','agent-workbench-core.js','krx-three-strike.js','assets/engine-sprite.webp','site.css',
  'site-shell.js','site-forecast.js','file-json-text.js','site-data.js','site-risk.js','krx-sessions.js','krx-disclosure-classify.js','krx-dilution-guard.js','krx-event-guard.js','research-season.js','krx-season.js',
];
const base='/Stock/',prod='https://stock-market-desk-phi.vercel.app/';
const status='GitHub Pages 미러 · 정적 읽기 전용';
const note='시세와 계정은 연결하지 않습니다. 연결도·운영 지침과 이 기기에서 여는 기록을 확인할 수 있습니다.';
const csp="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'self'";
function unique(value,marker,next){
  const i=value.indexOf(marker);
  if(i<0||value.indexOf(marker,i+marker.length)!==-1)throw Error('Pages source marker changed');
  return value.slice(0,i)+next+value.slice(i+marker.length);
}
function between(value,first,next,newValue){
  const start=value.indexOf(first),end=value.indexOf(next,start+first.length);
  if(start<0||end<0)throw Error('Pages source section changed');
  return value.slice(0,start)+newValue+'\n'+value.slice(end);
}
const privatePanel=(route,title,description)=>`  <div class="desk-view" data-desk-view="${route}" hidden>
    <section class="commands-shell"><header class="commands-intro">
      <p class="eyebrow">MARKET DESK / READ-ONLY MIRROR</p>
      <h2 data-view-heading tabindex="-1">${title}<span>.</span></h2>
      <p>${description}</p>
      <p><a class="account-link" href="${prod}?view=${route}">Vercel 원본에서 ${title} 열기</a></p>
    </header></section>
  </div>`;
function transform(file,value){
  if(file.endsWith('.html')){
    value=value.replace(/(?:href|src)="\/(?!\/)[^"]*"/g,match=>{
      const i=match.indexOf('/'),link=match.slice(i+1,-1);
      return match.slice(0,i)+base+(link.startsWith('?view=')?'desk.html'+link:link)+'"';
    });
    value=unique(value,'<head>',`<head>\n<meta http-equiv="Content-Security-Policy" content="${csp}">\n<meta name="referrer" content="no-referrer">\n<link rel="stylesheet" href="${base}pages-mirror.css">`);
    value=value.replace(/<body\b[^>]*>/,body=>`${body}\n<aside class="pages-status" role="note"><strong>${status}</strong> <span>${note}</span></aside>`);
  }
  if(file==='command-center.html'){
    for(const marker of ['<script type="module" src="./office-device-panel.js"></script>','<link rel="stylesheet" href="./office-device-panel.css">'])value=unique(value,marker,'');
  } else if(file==='index.html'){
    for(const forbidden of ['commands','account','member'])value=unique(value,`<script type="module" src="${base}${forbidden}.js"></script>`, '');
    value=between(value,'  <div class="desk-view" data-desk-view="human-guide" hidden>',
      '  <div class="desk-view" data-desk-view="commands" hidden>',
      privatePanel('human-guide','Made by human','개인 지침은 이 공개 미러에서 읽거나 저장하지 않습니다.'));
    value=between(value,'  <div class="desk-view" data-desk-view="commands" hidden>',
      '  <div class="desk-view" data-desk-view="account" hidden>',
      privatePanel('commands','운용 명령','이 주소에서는 공유 명령을 읽거나 내보내거나 수정하지 않습니다.'));
    value=between(value,'  <div class="desk-view" data-desk-view="account" hidden>',
      '  <noscript>',privatePanel('account','계정','이 주소에는 로그인 및 패스키 입력 화면이 없습니다.'));
    value=unique(value,'불러온 파일만 이 브라우저에 저장하며 PC를 실시간으로 감시하지 않습니다.',
      '불러온 상태는 이 탭의 메모리에만 표시합니다. 새로고침하거나 탭을 닫으면 사라지며 PC를 실시간으로 감시하지 않습니다.');
  }else if(file==='landing.html'){
    value=unique(value,`<script type="module" src="${base}member.js"></script>`, '');
    value=between(value,'      <section id="member-landing"','      <p class="hero-note">',
      `      <p><a href="${prod}landing.html#member-landing">원본에서 Waldo 운영자 또는 기존 리서치 계정 로그인 →</a></p>`);
  }else if(file==='app.js'){
    value=between(value,'async function refresh(){','let desktopHistory=[];',
      "async function refresh(){\n  server={mode:'setup',market:'KRX'};\n  render();\n}");
    // No production-origin legacy cleanup or storage reads on this mirror.
    value=unique(value,'getStorage:()=>window.localStorage','getStorage:()=>({removeItem(){}})');
  }else if(file==='mechanic.js'){
    // 미러는 저장소를 쓰지 않는다. 자동으로 다시 열지 않고 안내 막대만 띄운다.
    value=unique(value,'try{return window.sessionStorage;}catch(e){return null;}','return null;');
  }else if(file==='navigation.js'){
    // Pages project paths share an origin: do not run production-origin cleanup.
    value=unique(value,'removeLegacy(()=>win.localStorage)','removeLegacy(()=>({removeItem(){}}))');
  }else if(file==='krx-health.js'){
    // Project paths on a Pages owner hostname share an origin. Scope evidence to
    // this panel instance, including clear/merge bookkeeping, not that origin.
    const marker='export function startKrxHealthPanel(doc, win,{clock=Date.now}={}) {';
    value=unique(value,marker,marker+`
  const mirrorMemory=new Map();
  const mirrorStorage={
    getItem:key=>mirrorMemory.get(key)??null,
    setItem:(key,value)=>mirrorMemory.set(key,value),
    removeItem:key=>mirrorMemory.delete(key),
  };`);
    value=value.replaceAll('win.localStorage','mirrorStorage');
    value=between(value,"  win.addEventListener?.('storage',event=>{","  dayFilter?.addEventListener('change',render);",'');
    value=unique(value,'파일 기록을 이 브라우저에 불러왔습니다. PC 실시간 상태는 확인하지 않습니다.',
      '파일 기록을 이 탭에만 불러왔습니다. 새로고침하거나 탭을 닫으면 사라집니다.');
  }else if(file==='site-shell.js'){
    // Pages project paths share an origin: keep loaded files in this page's memory only.
    value=unique(value,'try{return win.sessionStorage;}catch{return null;}',
      'const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>{m.set(k,v);},removeItem:k=>{m.delete(k);}};');
    // 같은 이유로 '이 기기에 계속 보관'도 끈다(보관 선택이 화면에 나오지 않는다).
    value=unique(value,'try{return win.localStorage;}catch{return null;}','return null;');
  }else if(file==='universe.js'){
    value=between(value,'  async function load() {','  retry.onclick=',
      "  async function load() {\n    state='unavailable'; search.disabled=true; retry.hidden=true;\n    status.textContent='정적 미러에서는 종목 조회를 하지 않습니다. 아래 공식 자료를 이용하세요.';\n    drawScope();show();count.textContent='검증된 종목 목록을 불러오지 않았습니다.';\n  }");
  }else if(file==='guide.js'){
    value=unique(value,"const source = '/market-desk-guide.md';",`const source = '${base}market-desk-guide.md';`);
  }else if(file==='flow.js'){
    value=value.replaceAll("'/?view=",`'${base}desk.html?view=`);
  }else if(file==='market-desk-guide.md'){
    value=value.replaceAll('](/?view=',`](${base}desk.html?view=`).replaceAll('](/office.html)',`](${base}office.html)`);
  }else if(file==='landing.js'){
    value=unique(value,"  if(url.pathname!=='/' || url.searchParams.has('view')) return null;\n  const view=legacySections.get(url.hash.slice(1));",
      `  if(!['${base}','${base}index.html','${base}landing.html'].includes(url.pathname)) return null;\n  const view=legacySections.get(url.searchParams.get('view'))??legacySections.get(url.hash.slice(1));`);
    value=unique(value,"  url.hash='';","  url.pathname='"+base+"desk.html';\n  url.hash='';");
  }
  return value;
}

export async function buildPages(output,source=fileURLToPath(new URL('../public/',import.meta.url))){
  // Refuse to remove or overwrite any path, even on a typo.
  await mkdir(output,{recursive:false});
  for(const file of assets){
    const path=join(source,file),info=await lstat(path);
    if(!info.isFile()||info.nlink!==1||info.size<1||info.size>1024*1024)throw Error('Unexpected public asset');
    // Windows Git checkouts may use CRLF; source markers and static output are canonical LF.
    let contents;
    if(/\.(webp|jpg)$/.test(file))contents=await readFile(path);
    else contents=transform(file,(await readFile(path,'utf8')).replace(/\r\n/g,'\n'));
    const target=file==='index.html'?'desk.html':file==='command-center.html'?'office.html':file;
    if(target.includes('/'))await mkdir(join(output,target,'..'),{recursive:true});
    await writeFile(join(output,target),contents,{flag:'wx'});
    if(file==='command-center.html')await copyFile(join(output,target),join(output,'command-center.html'));
    if(file==='landing.html')await copyFile(join(output,target),join(output,'index.html'));
  }
  await writeFile(join(output,'.nojekyll'),'',{flag:'wx'});
  await writeFile(join(output,'pages-mirror.css'),'.pages-status{box-sizing:border-box;padding:.65rem max(1rem,4vw);font:inherit;font-size:.86rem;line-height:1.55;color:#d4f7e5;background:#102720;border-bottom:1px solid #2b5044}.pages-status strong{color:#a9f2d5;margin-right:.65rem}.pages-status span{display:inline-block}\n',{flag:'wx'});
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv.length!==3||!process.argv[2]||process.argv[2].startsWith('-'))throw Error('Usage: node scripts/build-pages.mjs NEW_OUTPUT_FOLDER');
  await buildPages(resolve(process.argv[2]));
}
