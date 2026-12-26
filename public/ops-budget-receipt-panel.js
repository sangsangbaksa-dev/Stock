import {krxBudgetReceiptTime,parseKrxObservationBudgetReceipt} from './krx-budget-receipt.js';

const maxBytes=4096, slotMs=30*60000;
const kst={timeZone:'Asia/Seoul'};
const clockTime=new Intl.DateTimeFormat('ko-KR',{...kst,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const stamped=new Intl.DateTimeFormat('ko-KR',{...kst,year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const guards=new Map([
  ['normal','여유 있음'],['reduced','일반 검토 축소'],['urgent-only','확인된 긴급 검토만'],
  ['rules-only','규칙 관찰만'],['unknown','로컬 조건 미확인'],
]);
const time=value=>stamped.format(new Date(value))+' KST';
const count=value=>'일반 '+value.ordinary+'건 · 긴급 '+value.urgent+'건';

export function createKrxBudgetReceiptPanel(doc,{clock=Date.now}={}) {
  const el=(tag,value='',cls='')=>{
    const node=doc.createElement(tag);
    if(value)node.textContent=value;
    if(cls)node.className=cls;
    return node;
  };
  const panel=el('section','','usage-panel ops-health');
  panel.setAttribute('aria-labelledby','ops-budget-evidence-title');
  const title=el('h2','불러온 검토권 기록');
  title.id='ops-budget-evidence-title';
  const hint=el('p','검토권 확인용 JSON만 엽니다. 이 탭에만 표시하며 실제 호출·응답 횟수나 현재 PC 상태가 아닙니다.');
  hint.id='ops-budget-evidence-hint';
  const actions=el('div','','ops-health-actions');
  const label=el('label','검토권 파일 선택','ops-health-label');
  label.htmlFor='ops-budget-evidence-file';
  const input=el('input');
  input.id='ops-budget-evidence-file';
  input.type='file';
  input.accept='.json,application/json';
  input.setAttribute('aria-describedby',hint.id);
  const reset=el('button','기록 지우기');
  reset.type='button';
  reset.hidden=true;
  actions.append(label,input,reset);
  const feedback=el('p','아직 불러온 검토권 기록이 없습니다.');
  feedback.setAttribute('role','status');
  const list=el('ul');
  list.hidden=true;
  list.setAttribute('aria-label','파일에 기록된 검토권 범위');
  panel.append(title,hint,actions,feedback,list);

  let revision=0,chosen=null;
  function show(receipt) {
    const start=Date.parse(receipt.slotAt);
    const nextDay=krxBudgetReceiptTime(start+slotMs).date;
    const slot=receipt.day+' '+clockTime.format(start)+'–'+(nextDay!==receipt.day?nextDay+' ':'')+clockTime.format(start+slotMs);
    const lines=[
      '터미널에서 읽은 시각: '+time(receipt.readAt),
      '30분 기록 범위: '+slot+' KST',
      '로컬 사용량을 입력한 시각: '+(receipt.usageRecordAt?time(receipt.usageRecordAt):'파일에 기록 없음'),
      '기록 당시 사용량 보호 기준: '+guards.get(receipt.guardState)+' · 실행을 보장하지 않음',
    ];
    if(receipt.counts){
      if(['normal','reduced','urgent-only'].includes(receipt.guardState))lines.push('개별 예약 시각은 파일에 없어 실제 재측정 여부를 독립적으로 확인할 수 없습니다.');
      lines.push('거래일 자동 검토권: '+count(receipt.counts.dayAutomatic),
        '30분 전체 검토권 (자동+수동): '+count(receipt.counts.slotAll),
        '위 30분 기록 중 예약 자동: '+count(receipt.counts.slotAutomatic));
    }else{
      lines.push('자료가 부족해 검토권 수를 알 수 없습니다.');
    }
    list.replaceChildren(...lines.map(line=>el('li',line)));
    list.hidden=false;
    reset.hidden=false;
  }
  async function openFile(file){
    if(!file)return;
    const token=++revision;
    feedback.textContent='검토권 상태 파일을 확인하는 중입니다.';
    try {
      if(file.size>maxBytes){
        feedback.textContent='4KB 이하의 안전한 검토권 상태 파일을 선택하세요.';
        return;
      }
      let raw;
      try { raw=await file.text(); }
      catch {
        if(token===revision)feedback.textContent='선택한 파일을 읽을 수 없습니다.';
        return;
      }
      if(token!==revision)return;
      const now=clock();
      let receipt;
      try {receipt=parseKrxObservationBudgetReceipt(JSON.parse(raw),{now});}
      catch {
        feedback.textContent='안전한 검토권 상태 JSON 형식이 아닙니다.';
        return;
      }
      if(Date.parse(receipt.readAt)>now){
        feedback.textContent='파일 속 터미널 시각이 이 기기보다 앞서 기록을 표시하지 않습니다.';
        return;
      }
      chosen=receipt;
      show(chosen);
      feedback.textContent='이 파일의 기록만 표시합니다. 새로고침하거나 접으면 사라집니다.';
    }finally{
      if(token===revision)input.value='';
    }
  }
  function clear(){
    revision++;
    chosen=null;
    input.value='';
    list.replaceChildren();
    list.hidden=true;
    reset.hidden=true;
    feedback.textContent='이 탭에서 불러온 검토권 기록을 닫았습니다.';
  }
  input.addEventListener('change',()=>openFile(input.files?.[0]));
  reset.addEventListener('click',()=>{clear();input.focus();});
  return {panel,openFile,clear};
}
