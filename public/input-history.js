const el=id=>document.getElementById('history-'+id);
const endpoint='/api/input-history', form=el('form'),textarea=el('body'),list=el('list'),
  status=el('status'),save=el('save'),more=el('more'),refresh=el('refresh');
const fmt=new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Seoul'});
let before=null,busy=false,enabled=false,rows=[],retry=null;
const message=text=>{status.textContent=text;};
function controls(){
  save.disabled=busy||!enabled;refresh.disabled=busy;more.disabled=busy;more.hidden=!before;
  for(const b of list.querySelectorAll('button'))b.disabled=busy;
}
async function api(method='GET',value,query=''){
  const r=await fetch(endpoint+query,{method,cache:'no-store',credentials:'same-origin',redirect:'error',
    ...(value?{headers:{'Content-Type':'application/json'},body:JSON.stringify(value)}:{})});
  if(!r.ok)throw Error(r.status===503?'offline':'request');
  return await r.json();
}
function draw(){
  list.replaceChildren();
  for(const row of rows){
    const li=document.createElement('li'),stamp=document.createElement('time'),body=document.createElement('pre'),
      del=document.createElement('button');
    stamp.dateTime=row.createdAt;stamp.textContent=fmt.format(new Date(row.createdAt));
    body.textContent=row.body;
    del.textContent='이 글 삭제';del.type='button';
    del.addEventListener('click',()=>{
      if(busy||!confirm('이 글을 모든 기기 기록에서 삭제할까요?'))return;
      void work(async()=>{
        await api('DELETE',{id:row.id});
        rows=rows.filter(x=>x.id!==row.id);draw();message('공유 기록에서 삭제했습니다.');
      });
    });
    li.append(stamp,body,del);list.append(li);
  }
}
async function work(job){
  if(busy)return;
  busy=true;controls();
  try{await job();}catch(error){
    if(error.message==='offline')enabled=false;
    message(error.message==='offline'?'아직 서버 저장소가 연결되지 않았습니다. 입력은 저장되지 않았습니다.':'기록에 접근하지 못했습니다. 입력은 그대로 남겨 두었습니다.');
  }finally{busy=false;controls();}
}
async function load(older=false){
  await work(async()=>{
    const response=await api('GET',null,older&&before?'?before='+encodeURIComponent(before):'');
    if(!Array.isArray(response.records))throw Error('request');
    rows=older?[...new Map([...rows,...response.records].map(r=>[r.id,r])).values()]:response.records;
    before=response.before;enabled=true;draw();
    message(rows.length?'최신 저장소와 연결됐습니다.':'저장한 글이 없습니다.');
  });
}
form.addEventListener('submit',ev=>{
  ev.preventDefault();const body=textarea.value;
  if(busy||!enabled||!body.trim()||body.length>16000)return;
  void work(async()=>{
    if(retry?.body!==body)retry={body,requestId:crypto.randomUUID()};
    const {record}=await api('POST',retry);retry=null;
    if(textarea.value===body)textarea.value='';
    rows=[record,...rows.filter(r=>r.id!==record.id)];draw();message('모든 기기에 저장했습니다.');
  });
});
refresh.addEventListener('click',()=>void load());
more.addEventListener('click',()=>void load(true));
window.addEventListener('focus',()=>void load());
void load();
