// 급변이 없는 합성 완료 일봉. 실제 시세가 아니다.
export function quietDailyBars(count=26,first='20261020') {
  const start=Date.UTC(+first.slice(0,4),+first.slice(4,6)-1,+first.slice(6,8));
  return Array.from({length:count},(_,i)=>{
    const date=new Date(start+i*86400000).toISOString().slice(0,10).replaceAll('-','');
    const c=10000+(i%2)*50;
    return {date,o:c,h:c+50,l:c-50,c,v:100000};
  });
}
export const quietDaily=(symbol,count=26)=>({symbol,sessions:count,bars:quietDailyBars(count)});
