import {projectReview} from './astra-review-card.js';

const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function grokReport(source){
  const {at,rows}=projectReview(source);
  const body=rows.map(({symbol,name,side,price,phase})=>
    '<tr><td>'+symbol+'</td><td>'+escape(name)+'</td><td>'+({buy:'매수',sell:'매도',hold:'관망'})[side]+
    '</td><td>'+price.toLocaleString('ko-KR')+'원</td><td>'+({candidate:'후보',simulated:'모의 체결',hold:'관망',blocked:'제한'})[phase]+'</td></tr>').join('');
  return report(at,body);
}
export function report(at,body=''){
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Stock · Astra 리포트</title>
<style>body{background:#101d29;color:#eef5ff;font:16px system-ui;max-width:850px;margin:6vh auto;padding:16px}h1{font-size:28px}p{color:#97e3ca}table{width:100%;text-align:left;border-collapse:collapse}td,th{border-bottom:1px solid #345;padding:14px 5px}</style>
<h1>Stock · Astra 국내 주식</h1><p>읽기 전용 · 모의 판단 · ${at?new Date(at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST':'첫 장중 판단 대기 중'}</p>
<table><thead><tr><th>코드</th><th>종목</th><th>판단</th><th>기준가</th><th>상태</th></tr></thead><tbody>${body}</tbody></table></html>`;
}
