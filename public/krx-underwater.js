// 자산 추이 아래에 붙는 '물속 구간(underwater)' 계산.
// 각 평가 시점이 그때까지의 최고 평가액보다 몇 % 아래에 있는지를 이어 붙인다.
// 화면용 집계일 뿐이라 비중이나 매매 판단에는 쓰지 않는다. 헤드라인의 '최대 낙폭'은
// 전체 기록 기준이고, 여기 숫자는 차트에서 고른 기간 안에서만 다시 센 값이다.

const valid=point=>point&&Number.isFinite(Date.parse(point.t))&&Number.isFinite(point.value)&&point.value>0;

export function underwater(points) {
  const list=Array.isArray(points)?points:[];
  const kept=list.filter(valid);
  if (kept.length<2) return null;
  let peak=kept[0].value, peakAt=kept[0].t;
  let worst={ddPct:0,at:null,peakAt:null,recoveredAt:null};
  let run=null, longest=null;
  const series=kept.map(point=>{
    if (point.value>=peak) {
      if (run) { run.recoveredAt=point.t; if (!longest||run.marks>longest.marks) longest=run; run=null; }
      if (worst.at&&!worst.recoveredAt&&worst.peakAt===peakAt) worst.recoveredAt=point.t;
      peak=point.value; peakAt=point.t;
      return {t:point.t,ddPct:0};
    }
    const ddPct=(point.value/peak-1)*100;
    if (!run) run={from:peakAt,to:point.t,marks:0,recoveredAt:null};
    run.marks+=1; run.to=point.t;
    if (ddPct<worst.ddPct) worst={ddPct,at:point.t,peakAt,recoveredAt:null};
    return {t:point.t,ddPct};
  });
  if (run&&(!longest||run.marks>longest.marks)) longest=run;
  const below=series.filter(point=>point.ddPct<0).length;
  const last=series.at(-1);
  return {
    series,
    skipped:list.length-kept.length,
    current:{ddPct:last.ddPct,peakAt,underwater:last.ddPct<0},
    worst:worst.at?worst:null,
    longest,
    belowShare:below/series.length,
  };
}

const fmt=value=>(Math.round(value*100)/100).toFixed(2).replace(/\.?0+$/,'')||'0';

// 차트 아래 한 줄 설명. 날짜 포맷은 화면 쪽에서 넘긴다.
export function underwaterSentence(view,dateText) {
  if (!view) return '평가 기록이 두 번 이상 쌓이면 고점 대비 위치를 보여 드려요.';
  const parts=[];
  const shown=pct=>fmt(-pct)!=='0'; // 0.005%보다 작은 차이는 '0%'로 적지 않는다
  parts.push(!view.current.underwater?'지금이 이 기간 최고 평가액':shown(view.current.ddPct)?'지금 고점보다 '+fmt(-view.current.ddPct)+'% 아래':'지금 고점과 거의 같음');
  if (view.worst&&shown(view.worst.ddPct)) parts.push('가장 깊었던 때 '+dateText(view.worst.at)+' −'+fmt(-view.worst.ddPct)+'%'+
    (view.worst.recoveredAt?' (회복 '+dateText(view.worst.recoveredAt)+')':' (미회복)'));
  else if (!view.worst) parts.push('기간 안에 고점 아래로 내려간 적 없음');
  if (view.longest&&view.longest.marks>1) parts.push('가장 긴 물속 구간 평가 '+view.longest.marks+'회'+(view.longest.recoveredAt?'':' · 진행 중'));
  if (view.skipped) parts.push('값이 비어 뺀 기록 '+view.skipped+'건');
  return parts.join(' · ');
}
