// Native details still works without scripts; enhance dismissal and focus only.
export function startDeskMenu(doc,win){
  const menu=doc.querySelector('.desk-more'),trigger=menu?.querySelector('summary');
  if(!trigger)return;
  const close=()=>{menu.open=false;};
  doc.addEventListener('keydown',event=>{
    if(!menu.open||event.key!=='Escape'||event.defaultPrevented||!menu.contains(event.target))return;
    close();event.preventDefault();trigger.focus({preventScroll:true});
  });
  doc.addEventListener('click',event=>{
    if(menu.open&&!menu.contains(event.target))close();
  });
  doc.addEventListener('focusin',event=>{
    if(menu.open&&!menu.contains(event.target))close();
  });
  win.addEventListener('pagehide',close);
  win.addEventListener('popstate',close);
}
if(typeof document!=='undefined'&&typeof window!=='undefined')startDeskMenu(document,window);
