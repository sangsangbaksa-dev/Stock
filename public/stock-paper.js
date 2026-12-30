const panel=document.getElementById('stock-paper');
function add(parent,tag,label){
  const n=document.createElement(tag);n.textContent=label;parent.append(n);return n;
}
const kst=at=>new Date(at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
async function refresh(){
  if(!panel||document.hidden)return;
  try{
    const response=await fetch('/api/stock-paper',{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(data.kind!=='stock-paper')throw Error();
    const view=document.createDocumentFragment();
    add(view,'strong','Stock 모의매매 · KIS 시세');
    if(data.status==='waiting'){
      add(view,'p','첫 판단 대기 · 12월 28일 09:42부터 30분마다 확인합니다. 다음 조회에서도 같은 신호가 유지될 때 모의 체결합니다.');
    }else{
      add(view,'h3',(data.returnBps/100).toFixed(2)+'%  ·  보유 '+data.positions.length+'종목  ·  체결 대기 '+data.pending+'건');
      add(view,'p','마지막 판단 '+kst(data.at)+' KST'+(Date.now()-Date.parse(data.at)>40*60000?' · 이전 기록':''));
      if(data.positions.length)add(view,'p',data.positions.map(r=>r.name+' '+r.shares+'주').join('   /   '));
      const details=add(view,'details','');
      add(details,'summary','최근 모의 체결 '+data.fills.length+'건');
      for(const f of data.fills)add(details,'p',kst(f.at)+' · '+f.symbol+' · '+(f.side==='buy'?'매수':'매도')+' '+f.shares+'주');
    }
    add(view,'small','가상 원금 5천만 원 · 시가총액 상위 후보 12종목 · 최대 10종목 · 편도 비용 0.1% 가정 · 실계좌와 별도');
    panel.replaceChildren(view);
  }catch{panel.textContent='모의매매 기록을 불러오지 못했습니다. 잠시 후 자동으로 다시 확인합니다.';}
}
refresh();
setInterval(refresh,120000);
document.addEventListener('visibilitychange',refresh);
