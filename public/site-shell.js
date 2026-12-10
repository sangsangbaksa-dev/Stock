// 대시보드·상세항목 공통: 기록 출처 표시, 결과 파일 불러오기, 예시로 되돌리기, 파일 끌어다 놓기.
import {currentView,forget,kst,readSiteFile,save} from './site-data.js';

const maxBytes=4*1024*1024;

// claim(raw): 이 화면만 따로 읽는 파일(엔진 화면의 검토 계획 등)이면 true를 돌려 결과 파일 검사를 건너뛴다.
export function startShell(doc,win,render,{claim=null}={}){
  const $=id=>doc.getElementById(id);
  const input=$('site-file'),reset=$('site-reset'),chip=$('site-chip'),note=$('site-note');
  const storage=(()=>{try{return win.sessionStorage;}catch{return null;}})();
  function say(text,tone='info'){note.textContent=text;note.dataset.tone=tone;note.hidden=!text;}
  function show(){
    const {view,source}=currentView(storage);
    chip.dataset.source=source;
    chip.textContent=source==='demo'?'예시 데이터':'내 기록 · '+kst(view.checkedAt);
    reset.hidden=source==='demo';
    if(source==='demo')say('지금 보이는 숫자는 화면 확인용 예시예요. 실제 시세나 계좌가 아닙니다. 터미널에서 만든 결과 파일(market-desk-result.json)을 불러오면 내 모의 운용 기록으로 바뀝니다.','demo');
    else if(view.openingUnverified)say('초기 편입 체결이 확인되지 않아 평가액과 수익을 계산하지 않았어요.','error');
    else if(!view.valued)say('공통 평가 시점이 맞지 않아 평가액과 수익은 비워 뒀어요. 보유 수량과 체결 기록은 그대로 보여 드립니다.','error');
    else if(view.historical)say('마지막 평가 '+kst(view.valuationAt)+' KST 기준이에요. 이 탭에만 보관되고 탭을 닫으면 사라집니다.');
    else say('');
    render(view,source,storage);
  }
  async function take(file){
    if(!file)return;
    if(file.size>maxBytes)return say('4MB 이하의 결과 파일을 골라 주세요.','error');
    let raw;
    try{raw=JSON.parse(await file.text());}catch{return say('JSON 파일이 아니거나 읽을 수 없어요.','error');}
    if(claim){const taken=claim(raw,storage);if(taken){if(typeof taken==='string')say(taken,'error');return;}}
    try{readSiteFile(raw);}catch(error){return say(error?.message?.length<120?error.message:'한국장 결과 파일의 형식과 점검 시각을 확인해 주세요.','error');}
    if(!save(storage,raw))say('브라우저가 탭 보관을 막아서 이 화면에서만 보여 드려요.','error');
    show();
  }
  input.addEventListener('change',async()=>{await take(input.files?.[0]);input.value='';});
  reset.addEventListener('click',()=>{forget(storage);show();});
  doc.addEventListener('dragover',e=>{if([...e.dataTransfer?.types||[]].includes('Files')){e.preventDefault();doc.body.dataset.drop='on';}});
  doc.addEventListener('dragleave',e=>{if(!e.relatedTarget)delete doc.body.dataset.drop;});
  doc.addEventListener('drop',e=>{if(!e.dataTransfer?.files?.length)return;e.preventDefault();delete doc.body.dataset.drop;take(e.dataTransfer.files[0]);});
  win.addEventListener('storage',show);
  show();
  return {refresh:show,storage};
}

export function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
