# Stock Desk 앱 — 모듈 계약

Windows 데스크톱 앱(Edge 앱 창 + 로컬 Node 서버, 127.0.0.1:31847). 의존성 추가 없음
(`@simplewebauthn/server`만 기존 것 사용). Node 24+ (ESM). 화면 글은 한국어.

[판단 회로와 승인 경계](../docs/desk-agent-circuit.md) · [수리 범위](../docs/desk-repair.md) · [비용 후 검증 방법](../docs/desk-edge-study.md) · [국내 주식 비교 결과](../docs/desk-edge-results.md)

## 파일과 담당

| 파일 | 담당 |
|---|---|
| `desk-app/lib/kis.js`, `desk-app/lib/kis-fake.js`, `test/desk-app-kis.test.js` | A (KIS 연결) |
| `desk-app/lib/engine.js`, `risk.js`, `astra.js`, `paper.js`, `store.js`, `export.js`, `test/desk-app-engine.test.js` | B (엔진) |
| `desk-app/web/*` | C (화면) |
| `desk-app/server.mjs`, 실행기, 통합 | 총괄 |

기존 파일은 읽고 import만 한다. 수정하지 않는다. 쓸 수 있는 기존 코드:
`lib/kis-live-cash.js`(submitCash), `lib/kis-cash-fills.js`, `lib/stock-desk-auth.js`(approvals, origin),
`lib/stock-desk-broker.js`(경로·TR 허용 목록의 본보기), `lib/krx-broker.js`(kisBalanceConfig),
`lib/krx-universe.js`(fetchUniverse, seoulDay), `lib/krx-market-calendar.js`,
`lib/krx-kis-order-risk.js`(validOrderLimits), `lib/stock-astra-review.js`, `scripts/stock-paper.mjs`.

## 절대 규칙

1. 실계좌 전송은 `sendApproved`에서만 발생한다. 수동 주문은 패스키로 단건 또는 해당 회차 조건을 검증한다.
   당일 자동주문은 사용자가 별도 패스키로 계좌·거래일·모델·한도·15분 간격에 동의한 후 시작한 정기 회차만 가능하다.
   권한은 메모리에만 두며 매 회차 고정한 목록을 한 번만 소비한다. 등록·로컬 프로그램 연결만으로 전송할 수 없다.
   브라우저에 자동 전송 API를 노출하지 않는다. 수동·자동 회차 모두 같은 순차 전송 및 위험 검사를 적용한다.
2. POST는 어떤 오류에도 재전송하지 않는다. 결과가 불분명하면 `unconfirmed`로 잠근다.
3. 키·토큰·계좌번호 원문은 로그, 오류 메시지, 화면, 내보내기 파일에 나오지 않는다. 계좌는 `****1234-01`.
4. 시세 지연·휴장·거래정지·VI·한도 초과·긴급정지 상태에서는 주문을 막는다.
5. 개발과 테스트는 가짜 응답만 쓴다. `~/.market-desk-private`의 파일을 열지 않고, KIS 서버에
   접속하지 않고, 예약 작업을 바꾸지 않고, git commit/stash/checkout/pull을 하지 않는다.

## A. KIS 클라이언트

```js
export function createKisClient({config, fetcher=fetch, WebSocketImpl=globalThis.WebSocket,
  clock=()=>new Date(), pause, tokenCache /* 파일 경로, 선택 */}) -> client
```
`config`는 `kisBalanceConfig(..., {allowReal:true})` 결과(`{mode:'real',appKey,appSecret,account,product}`).

| 멤버 | 반환 |
|---|---|
| `account` | `{cano, product}` |
| `request({method,path,tr,params})` | 응답 본문 + `tr_cont`. `submitCash`, `reconcile`과 호환. 외부에서 호출 가능한 POST는 `order-cash`만, 재시도 없음 |
| `quote(symbol)` | `{symbol,price,change,changeRate,open,high,low,volume,sector,halted,vi,at}` |
| `dailyBars(symbol,n=60)` | `[{date:'YYYY-MM-DD',open,high,low,close,volume}]` 오름차순 |
| `balance()` | `{at,depositKrw,d2DepositKrw,totalAssetKrw,stockValueKrw,purchaseKrw,evalPnlKrw,prevTotalAssetKrw,holdings:[{symbol,name,shares,sellable,avgPrice,price,value,pnl,pnlRate}]}` |
| `buyable(symbol,price)` | `{amountKrw, shares}` (미수 없는 금액·수량) |
| `orders({from,to})` | 계좌의 모든 주문(연속조회 처리). `[{day,orderNo,originalNo,time,symbol,name,side,shares,price,filled,filledAmount,remaining,cancelled,rejected,status}]`, `status`: `open`/`partial`/`filled`/`cancelled`/`partial-cancelled`/`rejected` |
| `realizedPnl({from,to})` | `{realizedKrw, feeTaxKrw}` · 수수료 포함 실현손익. 비용 합계는 별도 차감하지 않음 |
| `isTradingDay(day)` | `true`/`false` (휴장일 조회), 실패 시 throw |
| `stream(symbols,{onTick,onStatus})` | `{update(symbols), renew(), close()}`. 실시간 체결가 WebSocket. `onTick({symbol,price,change,changeRate,volume,tradeDay,tradeTime,at,halted})`, `onStatus('open'|'closed'|'error')`. 끊기면 지연을 늘려 재연결, PINGPONG 처리. `renew()`는 열린 연결의 기존 종목만 재구독하며 반환값은 요청 성공 여부다. 새 정상 체결로 복구를 별도 확인한다. |

`kis-fake.js`: `createFakeKis({clock, scenario})` — 같은 모양. 12종목, 가짜 계좌, 시간에 따라 움직이는
가격, 주문 POST를 받으면 접수 → 부분체결 → 체결로 진행. 호출한 POST 수를 `fake.posts`로 센다.

## B. 엔진

```js
export async function createEngine({root, folder, kis, astra, approvals, universe, clock=()=>new Date(),
  emit=()=>{}, desktopDir, mask, demo=false}) -> {start(), close(), snapshot(), action(name,payload)}
```
- `root`: 앱 전용 상태 폴더(쓰기 가능). `folder`: `.market-desk/kr`(달력, `KIS.STOP`).
- `kis`: A의 client. `astra`: `async (rows,{signal}) => [{action:'buy'|'sell'|'hold', reason}]`. 기본 `requestAstraDraft`는 실제 모델의 응답 ID와 순서를 확인한다. 엔진은 주입한 응답에도 방향·자격과 `decisionCircuit`의 세 검토를 동일하게 적용한다. 단독 `astraReview` 호출은 이미 검토한 결과를 돌려준다.
- `approvals`: `lib/stock-desk-auth.js`의 `approvals()`. `universe`: `async () => [{symbol,name,market}]` (시총 상위 150, 매 회차 현재가·일봉 재조회, 최대 40개 판단). 실보유·미체결·모의보유를 먼저 포함한다. 여유가 있으면 20일 거래대금 상위와 15분마다 순환하는 최대 12개를 합친다. 시세 누락과 보유 변동에 따라 실제 평가 수는 달라진다.
- `derivativeRisk`: 실전 장중에만 한국투자증권의 코스피200 정규 선물 최근월과 최근 월물의 현물 근접 행사가 콜·풋을 조회한다. 개별 주문은 국내 현물 주식만 허용한다. 같은 만기·행사가인 콜과 풋 양쪽의 체결과 내재변동성을 검증할 수 없으면 옵션은 생략한다. 조회 기준 5분 이상, 만기 당일 및 한국 시간 09:05 이전·15:20 이후에는 해당 값을 판단에서 제외한다. 시세 제공 지연 가능성이 있으며 거래소 체결 시각을 보증하지 않는다. 원본 가격은 코스피 차트에 별도 표시하고, 모델은 선물 등락·현선물 차이·콜풋 내재변동성의 정수 bp만 참고한다.
- `emit()`: 상태가 바뀔 때마다 호출. 서버가 `snapshot()`을 화면에 보낸다.
- 거부는 `throw Object.assign(Error(한국어 설명),{code})`.

### action

| name | payload | 결과 |
|---|---|---|
| `refresh` | | 계좌·주문·시세 동기화 |
| `analyze` | | Astra 판단 실행(장 밖에서는 `reference:true`, 주문 불가) |
| `intraday` | `{symbol}` | 감시 종목의 분봉과 장중 보조 지표 조회 |
| `research` | `{symbol}` | 선택 종목의 `study`와 감시 첫 12종목 이내의 `portfolioStudy` 등 반환. 포트폴리오 비교는 기존 400일 일봉을 별도 스레드에서 처리하고 61일 준비 후 252일을 비교한다. `status`는 `ok`, `insufficient`, `unavailable` 중 하나다. 주문·분석에 입력하지 않는다. |
| `sync` | | 주문 상태 동기화 |
| `daily.options` | `{day?: "YYYY-MM-DD", intraday?: boolean}` | 빈 입력은 당일 승인. 20시부터 자정 전까지 다음 날 날짜를 명시하면 그 하루만 사전 승인. 단타는 명시적 true일 때만 허용 |
| `daily.verify` | `{id,response}` | 본인 인증과 조건 재확인 후 메모리에만 허용 기록 |
| 내부 타이머 전용 | 브라우저 액션 없음 | 당일 앱이 낸 5분 초과 SOR 지정가의 미체결 잔량만 취소. 원장 및 취소 가능 목록 일치·전송 의도 저장 필수. 신규 주문과 11초 간격 공유, 정정 및 재전송 금지 |
| `daily.cancel` | `{id?}` | 인증 요청 취소 또는 당일 권한·사전 예약 종료. 접수 건은 유지 |
| `auto` | `{paper?,prepare?,intervalMin?}` | 자동 운용 설정 저장 |
| `enroll.options` / `enroll.verify` | `{response}` | 패스키 등록(등록 때 실계좌 조회 성공해야 함) |
| `batch.options` | `{batch}` | 이번 회차의 표시 목록과 대조 후 패스키 인증 시작 |
| `batch.cancel` | `{batchId}` | 전송 전 인증 폐기 |
| `go` | `{batchId,response}` | 패스키 최종 승인 후 해당 목록만 SOR 지정가 순차 전송. 30초 내 원장 확인 및 11초 간격 후 다른 종목만 진행. 미체결 매수 잔량은 비용과 함께 예약한다. 중단 시 자동 재전송 없음 |
| `approve.options` | `{id}` | WebAuthn 인증 옵션 |
| `approve.verify` | `{id,response}` | `{ticket, expiresAt, terms}` (30초) |
| `approve.cancel` | | 승인 폐기 |
| `go` | `{id,ticket}` | `{orderNo}` 한 건 전송 |
| `stop` | `{reason?}` | 긴급 정지(인증 불필요) |
| `resume.options` / `resume.verify` | `{response}` | 정지 해제(패스키 필요) |
| `unlock.options` / `unlock.verify` | `{id,response}` | `unconfirmed` 주문을 증권사에서 직접 확인한 뒤 잠금 해제(패스키 필요, 재전송 없음) |

### 다음 날 하루 사전 승인

한국 시각 20시부터 자정 전까지 화면의 `daily.next.day`에 표시된 다음 날을 지정한다.
승인 프로그램 연결과 조회한 계좌를 확인한 후, 날짜·계좌·패스키·모델·한도에 연결된 본인 인증을 받는다.
`daily.next.reserved`는 서버 메모리의 예약 상태이며 이때 `daily.active`와 `daily.ready`는 모두 거짓이다.
예약 중에는 창을 닫아도 서버의 자동 유휴 종료를 보류한다. 서버 재시작, 정지, 예약 취소,
주문서 준비 해제 또는 간격 변경 시 예약은 사라진다.

당일 07:30부터 08:00 직전까지 거래일 재조회, 새 계좌 조회, 승인 프로그램 연결, 기존 안전 조건을
확인한 경우에만 활성화한다. 확인이 늦으면 예약은 만료된다. 다시 승인하려면 당일 절차를 따른다.
활성화 후 시작한 새 정기 회차만 대상이며 20시에 종료한다. 다른 날로 이월하지 않는다.

### 당일 매도 선택과 매수 심사

새 서버의 `daily.intradayDefault`는 true다. 당일·다음 날 승인 화면에서 단타를 미리 선택한다.
인증 전에 해제할 수 있으며 요청에 `intraday: true`가 없으면 당일 매도를 허용하지 않는다.
해당 날짜의 패스키 검증 조건에 선택을 포함한다. 예약 상태는 `daily.next.intraday`, 활성 상태는
`daily.intraday`에서 확인한다. 변경하려면 취소한 뒤 다시 인증한다. 기존 승인은 확대하지 않는다.

당일 매수 체결이 있는 종목은 증권사 원장에서 당일 매수 체결량에서 매도 체결량을 뺀 수량,
잔고의 매도 가능 수량, 기존 주문 금액 한도 중 가장 작은 범위만 매도할 수 있다.
불명·중복·미체결 원장, 승인 교체나 만료, 당일 매도 후 재매수는 차단한다.
종가 강제 청산은 없다. 이 선택은 실전 주문서에만 적용되며 모의 장부의 기존 규칙은 유지한다.

보유 목표는 5시간~2주다. 체결 확인 시점을 보유 수량과 연결할 수 있는 경우에만 보유 구간을
판단 자료로 준다. 5시간 전에도 매도를 검토하고, 2주가 넘으면 계속 보유할 이유를 재검토한다.
보유 기간만으로 주문을 막거나 강제 청산하지 않는다.

### 고점 대비 매도와 손실 한도

`limits.peakExitPolicy`가 `observed-peak-v2`이면 보유 기간에 관측한 평단 대비 최고 수익률과
현재 수익률을 비교한다. 과거에 놓친 장중 고점은 추정하지 않는다. 재진입, 평단 변경 또는
보유 수량 증가 시 고점을 새로 기록하고 같은 보유분의 일부 매도 후에는 기존 고점을 보존한다.

- 손절 검토는 현재 −3% 이하이면서 고점 대비 4%p 이상 하락했거나, 고점이 +5% 이상인 뒤 손실로 바뀐 경우다.
- 익절 검토는 고점 +5% 이상, 현재 +0.6% 초과, 하락 폭 2.5%p 이상, 고점 수익의 35% 이상 반납을 모두 만족해야 한다.
- 모델과 검토 결과가 모두 관망일 때만 추가로 제안한다. 자료 부족으로 보류됐거나 참고 회차면 전송하지 않는다.
  실제 전송 직전 같은 보유분과 시세, 조건, 매도 가능 수량 및 승인 범위를 다시 검사한다.
  일봉 비교 결과와 적용 범위는 [매도 검증 기록](../docs/desk-exit-results.md)에 있다.

일일 30만 원, 주간 50만 원, 누적 100만 원에 이르면 새 매수를 중단한다. 당일 기존 10만 원
기준으로 멈춘 기록만 당일 패스키 재인증과 최신 잔고·손익 확인 후 30만 원 미만일 때 재평가한다.
새 한도에 한 번이라도 닿은 기록과 주간·누적 중단 기록은 이 절차로 풀리지 않는다.
매도와 미체결 잔량 확인은 계속한다.

### 매수 검토

매수 여부는 Astra가 다일 추세·거래량·변동성·분봉·뉴스 집계·비용을 함께 보고 정한다. 이 신호들은
화면에 주의로 남고 주문을 막지 않는다. 필요한 일봉이나 분봉이 없을 때, 당일 반대 방향 거래일 때,
Astra 판단 뒤 새 중대 위험 제목이 나왔을 때는 주문서와 전송 전 검사에서 보류한다.
AI 실행기가 잔여 10% 이하 문구를 반환하면 30분, 한도 소진 오류를 반환하면 60분간 추가 판단을
쉬고 기존 판단은 재사용하지 않는다. 이때도 계좌·시세·체결 확인과 정지 기능은 유지한다.
실행기가 잔여량을 제공하지 않는 경우 이를 추정하지 않는다.

### 이상 감시와 의사 에이전트

서버가 작업 전후에 주문 결과, 잔량 취소 지연, 저장, 보유 수량, 자정 총자산, 인증,
계좌·시세·승인 프로그램 연결, 분석 지연·실패, 매도 검토 누락을 점검한다.
실시간 시세 구독과 개별 시세 조회를 구분한다. 조회가 정상이어도 구독이 끊기면 경고한다.
실시간 연결이 다시 열려도 유효한 체결 수신 전에는 복구를 확정하지 않는다.
계좌 지연은 15초, 시세·승인 프로그램 끊김은 30초간 지속될 때 진단한다.
진단기는 사건 코드만 받아 원인 후보와 확인 방법을 반환한다. 원문·계좌·시세를 외부에 보내지 않는다.
같은 사건은 한 번만 보고하고 60초간 정상 관측 후 해제한다. 관측 중단은 복구로 보지 않는다.
진단기가 직접 승인·주문·재전송·인증 갱신을 하지 않는다. 감시 상태는 실행 중인 서버에만 남는다.

### snapshot

```jsonc
{
 "mode":"live|demo","now":ISO,
 "account":{"mask":"****1234-01","enrolled":true},
 "market":{"day":"2026-12-28","phase":"pre|open|closing|closed|holiday","label":"장 시작 전","nextOpen":ISO|null},
 "connection":{"quotes":"stream|poll|stale|off","lastTickAt":ISO|null,"accountAt":ISO|null,"error":string|null},
 "watchDay":date|null,"watchCount":number, // watch의 앞 watchCount개만 당일 감시 목록이다. 그 뒤는 별도 보유분
 "stop":{"active":false,"reason":null,"at":null},
 "limits":{"capitalKrw":10000000,"perStockKrw":1000000,"singleShareKrw":1200000,"perSectorKrw":2500000,
   "daily":{"limitKrw":300000,"lossKrw":number|null,"stopped":false},"weekly":{…500000},"cumulative":{…1000000},
   "investedKrw":number|null,"sectors":[{"name","valueKrw"}]},
 "portfolio":null|{"totalAssetKrw","depositKrw","orderableKrw","stockValueKrw","evalPnlKrw","evalPnlRate",
   "realizedTodayKrw","holdings":[{symbol,name,sector,shares,sellable,avgPrice,price,valueKrw,pnlKrw,pnlRate}]},
 "equity":[{"at":ISO,"totalKrw":number}],
 "watch":[{symbol,name,market,sector,price,change,changeRate,at,
   bars:[{date,open,high,low,close,volume}],judgement:{action,reason,at}|null}],
 "analysis":{"running":false,"at":ISO|null,"model":"gpt-6.3-astra","error":null,"reference":false},
 "diagnostics":{"checkedAt":ISO|null,"failed":boolean,"unavailable":boolean,
   "review":{day,at,held,checked,buy,sell,hold,peak}|null,
   "active":[{code,level:"warn|urgent",title,reason,advice,at,confirming}],
   "lastResolved":{code,title,at}|null},
 "circuit":{"state":"idle|running|ok|error","at":ISO|null,"paper":false,"reference":false,
   "rows":[{symbol,name,modelAction,modelReason,action,reason,costBps,trend5,trend20,vol20Bps,
     checks:[{key:"evidence|cost|risk",label,state:"pass|hold|warn|skip",detail}]}]},
 "forward":{"since":date|null,"through":date|null,"pending":number,"missing":number,"costBps":60,
   "groups":{all,passed,deferred,costWatch},
   "effect":{days,changedDays,improvedDays,worseDays,excludedDays,rawMeanBps,reviewedMeanBps,gapBps}},
 "repair":{"state":"idle|healthy|waiting|repairing|verifying|recovered|blocked|manual",
   "code":string,"detail":string,"attempts":number,"maxAttempts":3,
   "checkedAt":ISO|null,"nextAt":ISO|null,"lastAttemptAt":ISO|null,"recoveredAt":ISO|null},
 "proposals":[{id,symbol,name,side:"buy|sell",shares,limitPrice,amountKrw,feeKrw,price,reason,
   createdAt,expiresAt,status:"ready|blocked|used|expired",blocks:[string],
   review:{support,counter,history,costWarning,breakEven:{price,moveBps,flatLossKrw}|null,
     downside:[{dropBps,price,lossKrw}]|null}|null}],
 "orders":[{id,day,time,symbol,name,side,shares,price,orderNo,
   status:"sending|unconfirmed|accepted|open|partial|filled|cancelled|partial-cancelled|rejected",
   filled,filledAmount,source:"app|external",updatedAt}],
 "judgements":[{at,symbol,name,action,reason,price,reference}],   // 최신 먼저, 최대 200
 "events":[{at,stage,level:"info|ok|warn|block",message}],        // 최신 먼저, 최대 100
 "pipeline":[{key,label,state:"idle|running|ok|waiting|blocked",detail,at}],
   // key 순서: quotes, analysis, risk, approval, order, fill
 "auto":{"paper":false,"prepare":false,"intervalMin":15,"nextAt":ISO|null},
 "paper":{"equityKrw","cashKrw","returnRate",   // returnRate 는 비율(0.01 = 1%). changeRate·pnlRate·evalPnlRate 는 % 단위
   "error":string|null,"unavailable":boolean, // 읽기 실패 시 원본 유지·잔고 숨김. 저장 실패 시 마지막으로 저장된 보유분 유지
   "costs":{buyBps:20,sellBps:40,slippageBps:10},
   "liquidation":{equityKrw,pnlKrw,returnRate,exitCostKrw}|null, // 현재 평가가에 보유분별 매도 비용을 반영한 가정
   "holdings":[{symbol,name,shares,avgPrice,price,pnlKrw}],"fills":[{at,symbol,name,side,shares,price,feeKrw,slippageKrw}],
   "equity":[{at,totalKrw}]}
}
```

## 서버 ↔ 화면 (총괄 구현)

- `GET /` → `web/index.html`, `GET /<파일>` → `web/` 안의 정적 파일.
- 첫 접속: 주소 `#<1회용 nonce>`. 화면은 `POST /api/session` `{nonce}` 로 HttpOnly 쿠키를 받고
  주소에서 nonce를 지운다. 새로 고침하면 쿠키만으로 동작.
- `POST /api` `{action,payload}` → `{ok:true,result}` 또는 `{ok:false,error:{code,message}}` (HTTP 200/409/401).
  헤더 `Content-Type: application/json`, `X-Desk: 1`.
- `GET /api/events` → SSE. `data:`에 snapshot JSON 전체. 연결 직후 1회, 이후 변경 및 5초 주기. 지연된 창은 최신 상태만 보낸다. 화면의 연결 복구는 이 조회만 재시도한다.
- CSP: `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self';
  img-src 'self' data:; manifest-src 'self'` — 인라인 `<script>`, 인라인 `on*=` 속성, 외부 자원 금지.
