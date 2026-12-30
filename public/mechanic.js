// 화면 수리기사. 모든 화면의 첫 스크립트로, 다른 파일이 깨져도 이 파일만으로 움직여야 한다.
// 불러오기 실패는 탭마다 한 번만 스스로 다시 연다. 기록·보관함은 읽지도 지우지도 않고, 밖으로 아무것도 보내지 않는다.
(function(){
  'use strict';
  var KEY='market-desk:mechanic',limit=5,faults=[],bar=null,text=null;
  function store(){try{return window.sessionStorage;}catch(e){return null;}}
  function retried(){
    var box=store();if(!box)return true;           // 기억할 곳이 없으면 자동으로 다시 열지 않는다.
    try{return box.getItem(KEY)===location.pathname;}catch(e){return true;}
  }
  function markRetry(){
    try{store().setItem(KEY,location.pathname);return store().getItem(KEY)===location.pathname;}catch(e){return false;}
  }
  function clean(value){return String(value==null?'':value).replace(/[?#][^\s:)]*/g,'').replace(/\s+/g,' ').slice(0,160);}
  function own(url){try{return new URL(url,location.href).origin===location.origin;}catch(e){return false;}}
  function name(url){try{return new URL(url,location.href).pathname;}catch(e){return '';}}
  function button(label,run){
    var b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=run;
    b.style.cssText='font:inherit;min-height:44px;padding:0 14px;border:1px solid #8a5a00;border-radius:8px;background:#fff;color:#3d2800;cursor:pointer';
    return b;
  }
  function report(){
    return ['Market Desk 고장 기록',new Date().toISOString(),'화면 '+location.pathname]
      .concat(faults.map(function(f){return '- '+f.kind+' · '+f.where+(f.detail?' · '+f.detail:'');})).join('\n');
  }
  function show(){
    if(!document.body){document.addEventListener('DOMContentLoaded',show,{once:true});return;}
    if(!bar){
      bar=document.createElement('div');bar.id='desk-mechanic';bar.setAttribute('role','alert');
      bar.style.cssText='position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483000;box-sizing:border-box;max-width:720px;margin:0 auto;padding:12px 14px;display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;border:1px solid #d9a441;border-radius:12px;background:#fff6e0;color:#3d2800;font:15px/1.5 system-ui,sans-serif';
      text=document.createElement('span');text.style.cssText='flex:1 1 240px';
      var copy=button('증상 복사',function(){
        var done=function(ok){copy.textContent=ok?'복사했어요':'복사 실패';};
        if(navigator.clipboard)navigator.clipboard.writeText(report()).then(function(){done(true);},function(){done(false);});else done(false);
      });
      bar.append(text,button('다시 열기',function(){location.reload();}),copy,button('닫기',function(){bar.remove();bar=null;}));
      document.body.append(bar);
    }
    text.textContent=faults[faults.length-1].kind==='불러오기 실패'
      ?'화면 파일을 불러오지 못했어요. 저장된 기록은 그대로입니다.'
      :'화면 일부가 멈췄어요. 보이는 값이 최신이 아닐 수 있습니다.';
  }
  function fault(kind,where,detail){
    where=clean(where)||'알 수 없음';detail=clean(detail);
    for(var i=0;i<faults.length;i++)if(faults[i].kind===kind&&faults[i].where===where&&faults[i].detail===detail)return;
    if(faults.length>=limit)return;
    faults.push({kind:kind,where:where,detail:detail});
    if(kind==='불러오기 실패'&&navigator.onLine!==false&&!retried()&&markRetry()){location.reload();return;}
    show();
  }
  window.addEventListener('error',function(event){
    var node=event.target;
    if(node&&node!==window){
      var url=node.tagName==='SCRIPT'?node.src:node.tagName==='LINK'&&/stylesheet/.test(node.rel)?node.href:'';
      if(url&&own(url))fault('불러오기 실패',name(url));
      return;
    }
    // 브라우저 확장 프로그램 오류와 무해한 크기 관찰 경고는 앱 고장이 아니다.
    if(!event.filename||!own(event.filename)||/ResizeObserver loop/.test(event.message||''))return;
    fault('실행 오류',name(event.filename)+':'+(event.lineno||0),event.message);
  },true);
  window.addEventListener('unhandledrejection',function(event){
    var why=event.reason;
    // 취소·통신 실패는 각 화면이 따로 안내한다. 코드 고장만 다룬다.
    if(!(why instanceof ReferenceError||why instanceof SyntaxError||why instanceof RangeError||
      (why instanceof TypeError&&!/fetch|network|load failed/i.test(why.message))))return;
    fault('실행 오류','비동기 작업',why.name+': '+why.message);
  });
  // 30초 동안 멀쩡하면 다음 고장 때 다시 한 번 자동으로 열 수 있다.
  window.addEventListener('load',function(){setTimeout(function(){
    if(!faults.length)try{store().removeItem(KEY);}catch(e){}
  },30000);});
})();
