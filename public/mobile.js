// 작은 화면에서 가로 스크롤 메뉴의 현재 탭이 화면 밖에 숨지 않게 한다.
const navs=document.querySelectorAll('.desk-nav,.desk-subnav,.desk-section-nav,.product-nav,.ag-nav');
const reveal=nav=>{
  const current=nav.querySelector('[aria-current]');
  if(!current||nav.scrollWidth<=nav.clientWidth)return;
  const left=current.offsetLeft-nav.offsetLeft-16;
  nav.scrollTo({left:Math.max(0,left),behavior:'auto'});
};
for(const nav of navs){
  reveal(nav);
  new MutationObserver(()=>reveal(nav)).observe(nav,{subtree:true,attributes:true,attributeFilter:['aria-current','hidden']});
}
