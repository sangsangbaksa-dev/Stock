const production='https://stock-market-desk-phi.vercel.app/';
const deskViews=new Set([
  'overview','universe','latest-decision','comparison','portfolio','flow','team','ops',
  'guide','human-guide','commands','account',
]);
const flowAnchors=new Set(['#krx-flow-common','#krx-flow-auto','#krx-flow-rules','#krx-flow-manual']);

export function pagesMoveTarget(href){
  const old=new URL(href);
  const next=new URL(production);
  const path=old.pathname.replace(/^\/stock(?=\/|$)\/?/i,'');
  if(path==='office.html'){
    next.pathname='/office.html';
    const view=old.searchParams.get('view');
    if(['terminal','plan','stack'].includes(view))next.searchParams.set('view',view);
  }else if(path==='research.html'){
    next.pathname='/research.html';
  }else if(path==='market-desk-guide.md'){
    next.pathname='/market-desk-guide.md';
  }else if(path==='guide.html'){
    next.searchParams.set('view','guide');
  }else if(['','index.html','landing.html','desk.html'].includes(path)){
    const view=old.searchParams.get('view');
    const legacy=old.hash==='#performance'?'overview':old.hash.slice(1);
    if(deskViews.has(view))next.searchParams.set('view',view);
    else if(deskViews.has(legacy))next.searchParams.set('view',legacy);
    else if(path==='desk.html')next.searchParams.set('view',flowAnchors.has(old.hash)?'flow':'overview');
    if(next.searchParams.get('view')==='flow'&&flowAnchors.has(old.hash))next.hash=old.hash;
    const anchor=next.searchParams.has('view')?'':old.hash;
    if(anchor==='#member-landing')next.hash=anchor;
  }
  if(next.searchParams.get('view')==='guide'){
    try{
      if(/^guide-section-[\p{Letter}\p{Number}]+(?:-[\p{Letter}\p{Number}]+)*$/u.test(decodeURIComponent(old.hash.slice(1))))next.hash=old.hash;
    }catch{/* malformed fragment: show guide without an anchor */}
  }
  return next.href;
}

if(typeof window!=='undefined')window.location.replace(pagesMoveTarget(window.location.href));
