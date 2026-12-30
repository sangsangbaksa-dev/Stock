// 부분 렌더에 실패하면 이전 회차의 조작을 잠근다. 정지·중지·취소는 계속 쓸 수 있어야 한다.
import {$,hms,isSnapshotTime,moveFocusFrom,ms,setText} from './dom.js';

export function initDisplay(state,modules){
  let failedSnap=null,failedAt=-Infinity,checkTick=false;
  const banner=$('display-error'),sheetNotice=$('sheet-display-error');

  function block(){
    document.body.dataset.displayFault='true';
    banner.hidden=false;
    sheetNotice.hidden=false;
    for(const id of ['candidate-alert','props'])moveFocusFrom($(id),banner);
    for(const id of ['batch-review','daily-start','batch-sign','ask-ok']){
      const control=$(id);
      if(!control)continue;
      moveFocusFrom(control,id==='batch-sign'?sheetNotice:banner);
      control.disabled=true;
    }
    // 확인 전의 대화상자는 닫되 전송 중지 버튼이 있는 회차 창은 닫지 않는다.
    const dialog=$('ask');
    if(dialog?.open)dialog.close('cancel');
    for(const id of ['candidate-alert','nav-count','h-ticker-bar']){
      const node=$(id);
      if(node)node.hidden=true;
    }
    setText($('prop-count'),0);
    setText($('batch-review'),'승인 보류');
    setText($('prop-help'),'화면 표시 오류로 승인을 보류합니다. 새 화면을 확인해 주세요.');
    setText($('daily-state'),'화면 표시 오류 · 승인 상태 확인 필요');
    setText($('daily-note'),'이미 승인한 자동주문은 계속될 수 있습니다. 새 상태를 확인해 주세요.');
    const limits=$('h-status');
    if(limits&&limits.dataset.state!=='over'){
      limits.dataset.state='unknown';
      setText($('h-limit'),'화면 표시 오류 · 현재 손실 한도와 정지 상태를 확인해 주세요.');
    }
  }

  function protect(draw){
    try{draw();return true;}
    catch{
      state.displayFault=true;
      failedSnap=state.snap;
      if(isSnapshotTime(failedSnap?.now))failedAt=Math.max(failedAt,ms(failedSnap.now));
      block();
      return false;
    }
  }

  function drawAll(){
    const snap=state.snap;
    let ok=true;
    for(const m of modules)if(!protect(()=>m.render(snap)))ok=false;
    return protect(()=>setText($('foot-now'),snap?.now?'화면 기준 시각 '+hms(snap.now)+' KST':'—'))&&ok;
  }

  function drawTicks(){
    for(const m of modules)if(m.tick&&!protect(()=>m.tick()))checkTick=true;
  }

  function render(){
    const snap=state.snap;
    const fresh=state.displayFault&&state.link==='online'&&snap!==failedSnap&&isSnapshotTime(snap?.now)&&ms(snap.now)>failedAt;
    if(drawAll()&&fresh&&snap===state.snap){
      // 승인 보류 상태에서 모든 화면을 먼저 그린 뒤 정상 조건으로 다시 검증한다.
      state.displayFault=false;
      if(drawAll()&&checkTick)drawTicks();
    }
    if(state.displayFault){block();return;}
    failedSnap=null;failedAt=-Infinity;checkTick=false;
    delete document.body.dataset.displayFault;
    moveFocusFrom(banner,$('site-main'));
    banner.hidden=true;
    sheetNotice.hidden=true;
  }

  function tick(){
    drawTicks();
    if(state.displayFault)block();
  }
  return {render,tick,protect};
}
