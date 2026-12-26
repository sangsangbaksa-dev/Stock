import {readJsonText} from './file-json-text.js';
// 대시보드·상세항목·엔진 공통: 기록 출처 표시, 결과 파일 불러오기, 이 기기에 보관, 예시로 되돌리기, 파일 끌어다 놓기.
import {currentView,forget,kst,lastKrxSession,readSiteFile,recordAge,recordStore,save,storageKey} from './site-data.js';

import {nextKrxSessionClose} from './krx-sessions.js';
import {firstForecastMark} from './site-forecast.js';

const maxBytes=4*1024*1024;
const resultFile='결과 파일(market-desk-result.json)';
const placeText={
  tab:'이 탭에만 보관되고 탭을 닫으면 사라집니다.',
  device:'이 기기에 계속 보관 중이에요. 끄거나 예시로 돌아가면 바로 지웁니다.',
  memory:'브라우저가 보관을 막아 이 화면에만 있어요. 새로고침하면 사라집니다.',
};
const footText={
  device:'기록은 이 기기에만 보관하고 서버로 보내지 않습니다',
  memory:'기록은 이 화면에만 두고 서버로 보내지 않습니다',
};

// 이 화면이 읽지 않는 파일이면 무엇이고 어디에 넣어야 하는지 알려 준다.
export function wrongFileHint(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return '결과 파일 형식이 아니에요. 터미널에서 만든 '+resultFile+'을 골라 주세요.';
  if(raw.kind==='krx-agent-review-plan')return '검토 계획 파일이에요. 위 메뉴의 엔진 화면에서 불러와 주세요.';
  if(raw.kind==='market-desk-office-replay')return '3D 사무실 관측 기록이에요. 위 메뉴의 엔진 화면에서 불러와 주세요.';
  if(Array.isArray(raw.rounds)&&!Array.isArray(raw.rows))return '감사 파일이에요. 위 메뉴의 엔진 화면에서 불러와 주세요.';
  if(raw.kind==='krx-auto-health'||raw.kind==='krx-auto-dispatch')return '자동 점검 상태 파일이라 보유 기록이 없어요. '+resultFile+'을 골라 주세요.';
  if(raw.fillPriceBasis&&Array.isArray(raw.fills))return '상세항목에서 내보낸 체결 기록이에요. 다시 불러올 때는 '+resultFile+'을 골라 주세요.';
  return '';
}
const korean=message=>typeof message==='string'&&message.length<120&&/[가-힣]/.test(message)?message:'';

// claim(raw): 이 화면만 따로 읽는 파일(엔진 화면의 검토 계획 등)이면 true를 돌려 결과 파일 검사를 건너뛴다.
export function startShell(doc,win,render,{claim=null,clock=Date.now,forecastRefresh=false}={}){
  const $=id=>doc.getElementById(id);
  const input=$('site-file'),reset=$('site-reset'),chip=$('site-chip'),note=$('site-note');
  const keep=$('site-keep'),keepInput=$('site-keep-input'),foot=$('site-keep-note'),footDefault=foot?.textContent;
  const tab=(()=>{try{return win.sessionStorage;}catch{return null;}})();
  const device=(()=>{try{return win.localStorage;}catch{return null;}})();
  const storage=recordStore(tab,device);
  let turn=0,shownDay='',shownClose='',shownCalendar,shownNow=-Infinity,refreshAt=null,closeTimer=null;
  function say(text,tone='info'){note.textContent=text;note.dataset.tone=tone;note.hidden=!text;}
  // flash: 방금 한 일의 결과(보관 실패 등). 기록 상태 안내 앞에 한 번만 붙는다.
  function show(flash=''){
    const now=clock(),{view,source,dropped}=currentView(storage,{now});
    const place=source==='file'?storage.place():null,age=source==='file'?recordAge(view,now):null;
    shownNow=now;shownDay=kst(new Date(now).toISOString(),{time:false,now});shownCalendar=view.valuationCalendar;shownClose=lastKrxSession(now,shownCalendar);
    if(closeTimer!==null)win.clearTimeout?.(closeTimer);closeTimer=null;
    // Refresh not only at exchange close but at the exact age/future evidence
    // boundary. A valid imported mark remains visible, dated rather than "now".
    const midnight=(Math.floor((now+9*3600000)/86400000)+1)*86400000-9*3600000;
    const ageAt=view.valued&&!view.historical?Date.parse(view.valuationAt)+30*60*1000:null;
    const forecastAt=forecastRefresh&&view.valued&&!view.valuationGap?firstForecastMark(view.history,shownCalendar):null;
    const candidates=[nextKrxSessionClose(now,shownCalendar),midnight,ageAt,view.nextEvidenceAt,forecastAt].filter(at=>Number.isFinite(at)&&at>now);
    refreshAt=source==='file'&&candidates.length?Math.min(...candidates):Number.isFinite(forecastAt)&&forecastAt>now?forecastAt:null;
    if(refreshAt!==null&&typeof win.setTimeout==='function')closeTimer=win.setTimeout(()=>{closeTimer=null;show();},refreshAt-now+100);
    if(dropped&&!flash)flash=storage.warning()?'읽을 수 없는 저장본을 화면에서 숨겼어요.': '저장해 둔 기록을 읽을 수 없어 지웠어요. '+resultFile+'을 다시 불러와 주세요.';
    chip.dataset.source=source;
    chip.textContent=source==='demo'?'예시 데이터':(view.demo?'예시 파일 · ':'내 기록 · ')+kst(view.checkedAt,{now});
    reset.hidden=source==='demo'&&!storage.warning();
    if(keep){keep.hidden=source==='demo'||!storage.canKeep;keepInput.checked=place==='device';}
    if(foot)foot.textContent=place&&footText[place]?footText[place]+(foot.dataset.also?' · '+foot.dataset.also:''):footDefault;
    let text,tone='info';
    if(source==='demo'){text='지금 보이는 계좌와 종목 숫자는 화면 확인용 예시예요. 실제 계좌가 아닙니다. 터미널에서 만든 결과 파일(market-desk-result.json)을 불러오면 내 모의 운용 기록으로 바뀝니다.';tone='demo';}
    else{
      const lines=[];
      if(view.demo){lines.push('예시 결과 파일입니다. 실제 사용자 계좌 기록이 아닙니다.');tone='demo';}
      if(view.capital===null){lines.push('이 결과 파일에는 모의 계좌 기록이 없어 평가액과 수익이 비어 있어요.');tone='error';}
      else if(Date.parse(view.checkedAt)>now){lines.push('파일의 점검 시각('+kst(view.checkedAt,{now})+' KST)이 지금보다 뒤예요. 이 기기의 날짜와 시각을 확인해 주세요.');tone='error';}
      else if(view.openingUnverified){lines.push('초기 편입 체결이 확인되지 않아 평가액과 수익을 계산하지 않았어요.');tone='error';}
      else if(!view.valued){lines.push('공통 평가 시점이 맞지 않아 평가액과 수익은 비워 뒀어요. 보유 수량과 체결 기록은 그대로 보여 드립니다.');tone='error';}
      else if(view.historical)lines.push('마지막 평가 '+kst(view.valuationAt,{now})+' KST 기준이에요.');
      if(view.actionBasisHalted){lines.push('보유 종목의 기업행사가 확인되어 기존 수량의 가격 기준과 이후 가격을 비교하지 않습니다. 이후 평가와 한도 판정을 보류합니다.');tone='error';}
      if(view.actionBasisGap){lines.push('보유 종목의 기업행사 여부가 누락되어 가격 기준의 연속성을 확인하지 못했습니다. 이후 평가와 한도 판정을 보류합니다.');tone='error';}
      if(view.fileFuture)lines.push('미래 시각이 포함된 파일입니다. 모의 체결 원장은 그대로 표시하되 아직 관측할 수 없는 평가와 예측은 표시하지 않습니다.');
      if(view.valuationCalendar)lines.push('파일에 입력된 거래일과 거래시간을 기준으로 계산합니다. 거래소 별도 확인은 하지 않았습니다.');
      if(view.fillsAfterMark)lines.push('그 뒤 체결 '+view.fillsAfterMark+'건은 아직 평가액에 들어 있지 않아요.');
      if(age?.stale){
        lines.push(age.future?'평가 시각이 현재보다 뒤입니다. 날짜와 시각을 확인해 주세요.':age.invalidMark?'평가 시각이 확인된 한국 정규장 범위와 맞지 않습니다. 새 평가 기록을 확인해 주세요.':age.missingClose?'마지막 완료 거래일의 마감 평가 미확인 상태입니다. 새 결과 파일을 불러와 주세요.':age.days+'일 전 기록이고 그 뒤로 거래일이 '+age.sessions+'일 지났어요. 새 결과 파일을 불러와 주세요.');
        if(tone==='info')tone='stale';
      }
      lines.push(placeText[place]);text=lines.join(' ');
    }
    const storageWarning=storage.warning();if(storageWarning){text=storageWarning+' '+text;tone='error';}
    if(flash){text=flash+' '+text;tone='error';}
    say(text,tone);
    render(view,source,storage);
  }
  async function take(file){
    if(!file)return;
    const mine=++turn;
    if(file.size>maxBytes)return say('파일이 '+(file.size/1024/1024).toFixed(1)+'MB예요. 4MB 이하의 '+resultFile+'을 골라 주세요.','error');
    if(file.size===0)return say('빈 파일이에요. 터미널에서 결과 파일을 다시 만든 뒤 골라 주세요.','error');
    let text,raw;
    try{text=await readJsonText(file);}catch{if(mine===turn)say('파일을 읽지 못했어요. 파일이 그 자리에 있는지 보고 다시 골라 주세요.','error');return;}
    // 읽는 사이에 다른 파일을 고르거나 예시로 돌아갔으면 늦게 끝난 이 파일은 버린다.
    if(mine!==turn)return;
    try{raw=JSON.parse(text);}catch{return say('JSON 파일이 아니에요. 터미널에서 만든 '+resultFile+'을 골라 주세요.','error');}
    if(claim){const taken=claim(raw,storage);if(taken){if(typeof taken==='string')say(taken,'error');return;}}
    const hint=wrongFileHint(raw);if(hint)return say(hint,'error');
    try{readSiteFile(raw,{now:clock()});}catch(error){return say(korean(error?.message)||'한국장 결과 파일의 형식과 점검 시각을 확인해 주세요.','error');}
    const before=storage.place(),saved=save(storage,raw);
    show(!saved?'새 파일을 화면에 보존하지 못했어요. 다시 불러와 주세요.':before==='device'&&storage.place()!=='device'?'이 기기에 보관할 자리가 모자라 계속 보관을 껐어요.':'');
  }
  // 고르자마자 비워야 같은 파일을 다시 골라도 change가 온다.
  input.addEventListener('change',()=>{const file=input.files?.[0];input.value='';return take(file);});
  reset.addEventListener('click',()=>{turn++;const done=forget(storage);show(done?'':'보관 기록을 모두 지우지 못했어요. 브라우저 설정을 확인해 주세요.');});
  keepInput?.addEventListener('change',()=>{
    const on=keepInput.checked,done=storage.keep(on);
    show(done?'':on?'브라우저가 막아서 이 기기에 보관하지 못했어요.':'이 기기에서 지우지 못했어요. 브라우저 설정에서 사이트 데이터를 지워 주세요.');
  });
  doc.addEventListener('dragover',e=>{if([...e.dataTransfer?.types||[]].includes('Files')){e.preventDefault();doc.body.dataset.drop='on';}});
  doc.addEventListener('dragleave',e=>{if(!e.relatedTarget)delete doc.body.dataset.drop;});
  doc.addEventListener('drop',e=>{
    delete doc.body.dataset.drop;
    const files=e.dataTransfer?.files;
    if(![...e.dataTransfer?.types||[]].includes('Files')&&!files?.length)return;
    e.preventDefault();
    if(files?.length>1){turn++;return say('파일은 하나씩 놓아 주세요.','error');}
    return take(files?.[0]);
  });
  // 다른 탭에서 기기 보관을 켜거나 끄거나 새 파일을 넣으면 따라간다.
  win.addEventListener('storage',e=>{if(!e||e.key==null||e.key===storageKey)show();});
  // 뒤로 가기로 되살아난 화면은 옛 숫자를 들고 있고, 밤새 열어 둔 화면은 '며칠 전'이 틀려진다.
  win.addEventListener('pageshow',e=>{if(e?.persisted)show();});
  doc.addEventListener('visibilitychange',()=>{const now=clock();if(!doc.hidden&&(now<shownNow||refreshAt!==null&&now>=refreshAt||kst(new Date(now).toISOString(),{time:false,now})!==shownDay||lastKrxSession(now,shownCalendar)!==shownClose))show();});
  // 좁은 화면에서는 메뉴 줄만 위에 붙어 있게, 그 위 줄들의 높이만큼 끌어올린다(site.css).
  const head=doc.querySelector?.('.site-head'),nav=head?.querySelector('.site-nav');
  const fit=()=>head.style.setProperty('--s-head-hide',-nav.offsetTop+'px');
  if(nav){win.addEventListener('resize',fit);if(win.ResizeObserver)new win.ResizeObserver(fit).observe(head);}
  show();
  if(nav)fit();
  return {refresh:()=>show(),storage};
}

export function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
