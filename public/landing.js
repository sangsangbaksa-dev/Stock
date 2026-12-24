// Old dashboard links used root hashes (/#flow). Keep those bookmarks working if
// the bare root is served this landing page, without routing arbitrary fragments.
const legacySections=new Map([
  ['overview','overview'],['performance','overview'],['universe','universe'],['latest-decision','latest-decision'],
  ['comparison','comparison'],['portfolio','portfolio'],['flow','flow'],['team','team'],['ops','ops'],['guide','guide'],['human-guide','human-guide'],['commands','commands'],['account','account'],
  // 소개 화면이 첫 주소였을 때의 로그인 책갈피(/#member-landing). 지금 첫 주소는 대시보드라 계정 화면으로 보낸다.
  ['member-landing','account'],
]);

export function legacyLandingTarget(href){
  const url=new URL(href);
  if(url.pathname!=='/' || url.searchParams.has('view')) return null;
  const view=legacySections.get(url.hash.slice(1));
  if(!view) return null;
  url.hash='';
  url.searchParams.set('view',view);
  return url.href;
}

if(typeof window!=='undefined'){
  const target=legacyLandingTarget(window.location.href);
  if(target) window.location.replace(target);
}
