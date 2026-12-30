// The selected file stays in this tab. No network calls or account persistence.
export function parseHoldings(text,now=Date.now()){
  const data=JSON.parse(text),rows=data.holdings;
  if(data.kind!=='stock-kis-readonly-v1'||!Array.isArray(rows)||rows.length>200||
    new Date(data.asOf).toISOString()!==data.asOf||Date.parse(data.asOf)>now+60000)throw Error();
  const seen=new Set();
  let total=0;
  for(const {symbol,name,price,shares} of rows){
    if(typeof symbol!=='string'||!/^[0-9A-Z]{6}$/.test(symbol)||seen.has(symbol)||
      typeof name!=='string'||!name.trim()||name.length>100||
      ![price,shares].every(n=>Number.isSafeInteger(n)&&n>0))throw Error();
    seen.add(symbol);
    total+=price*shares;
    if(!Number.isSafeInteger(total))throw Error();
  }
  return {rows,total,asOf:data.asOf};
}
if(typeof document!=='undefined'){
  const get=id=>document.getElementById('kis-'+id),view=get('view'),info=get('info'),picker=get('picker');
  const label=info.textContent,won=n=>n.toLocaleString('ko-KR')+'원';
  let timer,generation=0;
  function clear(){
    generation++;clearInterval(timer);view.replaceChildren();info.textContent=label;get('clear').hidden=true;
  }
  function add(parent,tag,text=''){
    const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;
  }
  async function read(source,watch,id){
    try{
      const file=watch?await source.getFile():source;
      if(!file||file.size>262144)throw Error();
      const {rows,total,asOf}=parseHoldings(await file.text());
      if(generation!==id)return;
      const date=new Date(asOf).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
      info.textContent='KIS 잔고 조회 시점 '+date+' KST · '+(watch?'파일 갱신 감지 중':'다시 열어 갱신')+
        (Date.now()-Date.parse(asOf)>600000?' · 10분 이상 지난 자료':'');
      view.replaceChildren();get('clear').hidden=false;
      add(view,'h3',rows.length?'보유 주식 평가액 '+won(total)+' · '+rows.length+'종목':'조회 시점에 보유 주식이 없습니다.');
      if(!rows.length)return;
      const table=add(view,'table'),header=add(add(table,'thead'),'tr'),body=add(table,'tbody');
      for(const col of ['종목','보유 수량','조회 가격','평가액'])add(header,'th',col);
      for(const r of rows){
        const tr=add(body,'tr');
        for(const cell of [r.name+' · '+r.symbol,r.shares.toLocaleString('ko-KR')+'주',won(r.price),won(r.shares*r.price)])add(tr,'td',cell);
      }
    }catch{
      if(id!==generation)return;
      clear();info.textContent='보유 파일을 읽을 수 없습니다. holdings.json을 다시 선택하세요.';
    }
  }
  get('clear').onclick=clear;
  picker.onchange=()=>{const file=picker.files[0];picker.value='';if(file){clear();read(file,false,generation);}};
  get('connect').onclick=async()=>{
    if(!window.showOpenFilePicker)return picker.click();
    try{
      const [handle]=await window.showOpenFilePicker({types:[{description:'보유 주식',accept:{'application/json':['.json']}}]});
      clear();const id=generation;
      timer=setInterval(()=>read(handle,true,id),30000);
      await read(handle,true,id);
    }catch(e){if(e.name!=='AbortError')picker.click();}
  };
  window.addEventListener('pagehide',clear);
}
