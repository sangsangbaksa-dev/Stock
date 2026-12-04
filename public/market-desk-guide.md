# Market Desk | 한국장 Claude Code 운영 지침

*코스피·코스닥·코넥스 | Claude Code 터미널 | 원화 모의 운용*

[Google Docs 원문](https://docs.google.com/document/d/1_YvzhM7K86t-LXQwRNZfph1TwXfjoAG0XGRd85a_QO0/edit) · 아래 본문은 원문이며, 새 기능은 끝의 ‘업데이트’에 따로 정리했습니다.

## 사용 방법

Stock 저장소의 최신 main을 실행 기준으로 삼는다. 테스트를 통과한 자동 개선 결과는 GitHub 프리뷰 브랜치에서 확인한다.

터미널에서 Stock을 열고 npm run kr:check로 공개 시세를 점검한다. 개인 Windows에서 로컬 자동 관찰을 켰다면 npm run kr:auto가 같은 점검을 한 뒤 조건을 충족한 슬롯만 Claude Code에 보낸다. 구독 사용률과 설정 방법은 4부에 있다.

Claude Code의 프로젝트 서브에이전트는 .claude/agents/에서 역할별 모델과 노력 수준을 지정할 수 있다. 세션에서 실제 적용한 모델을 기록한다. 별도 에이전트 실행을 확인한 경우에만 독립 배심투표로 기록한다.

[Claude Code 서브에이전트 설정](https://code.claude.com/docs/en/sub-agents)

[Claude 모델 및 노력 수준 설정](https://support.claude.com/en/articles/8664678-change-the-model-effort-and-thinking-settings)

KRX 정규장을 KST 09:00–11:00, 11:00–13:00, 13:00–15:00, 15:00–15:30 네 구간으로 나누며, 시세는 첫 완결 봉부터 30분마다 점검한다. 정상일 일반 검토는 09:30, 11:00, 13:00, 15:00 각 구간 한 번이다. 특수 개폐장에서는 실제 개장 기준 2시간씩 나누고 마감 이후 호출하지 않는다.

[Claude Code 운영 문서](https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork)

## 1부 | CLAUDE.md와 함께 적용할 운영 기준

### Market Desk 운영 지침

월 15만 원 Claude 구독에 로그인한 터미널에서 한국 주식을 분석한다. 종목코드는 005930, 0061P0처럼 앞자리 0과 영문을 보존한 6자리 문자열로, 가격과 손익은 원화로 기록한다.

#### 포트폴리오와 최종 권한

후보 모집단은 한국투자증권 마스터의 코스피·코스닥·코넥스 전체 상장주다. ETF·ETN·수익증권·신주인수권은 제외하고, 거래정지·관리·자료 누락 종목을 거른다. 장중에는 보유종목, 유동성 상위 신규 7개, 세 시장별 순환 신규 후보 최대 1개씩을 조회한다. 전체 모집단을 선별하는 것과 전 종목 실시간 상세 감시는 다르다.

모의 포트폴리오는 약 10종목을 목표로 한다. 참고 바스켓은 최신 시세·완료 일봉과 KRX KIND 업종(또는 명시적 사용자 분류)이 있는 종목 중 최대 10개를 각 8%로 담고, 같은 업종은 최대 3개다. 가상 원금 5,000만 원의 8%인 400만 원이 최근 완료 일봉 20개의 종가×거래량 중앙값의 1%를 넘으면 바스켓에서만 제외한다. 전체 후보군과 장중 조회 범위는 바꾸지 않는다. 이 기준은 체결 가능성을 보장하지 않는다. 업종·시세·유동성 조건을 만족하는 종목이 부족하면 현금으로 남긴다. 자동 관찰이 실제 보유를 바꾸지는 않는다.

최종 모의안은 보유 최대 10종목, 종목당 최대 30%, 업종별 최대 30%, 현금 최소 20%이며 현금을 포함해 합계 100%다. 비교 원장은 원화와 정수 주를 사용한다. 국내 주문 연동 요건은 4부에 있다.

일반·긴급 모의 비중 변경에는 모두 tradeCase가 필요하다. horizonSessions는 1~20 거래일, grossEdgeBps는 유지 대비 거래 원금 기준 예상 이점, roundTripCostBps는 점검 때 고정한 왕복 비용, basis는 자료·시각·산식이다. 비용은 종목별 또는 기본값으로 .market-desk/kr/costs.json에 정수 1~1,000bp를 설정한다. 승인 조건은 예상 이점 ≥ 고정 비용 + max(10bp, 비용의 25%를 올림한 값)이다. 숫자를 뒷받침할 자료가 없으면 유지한다. 긴급은 배심을 생략하더라도 비용 요건과 독립 위험 검토를 생략하지 않는다. 안전 여유는 수익성이 검증됐다는 뜻이 아니다.

#### 역할, 권한, 노력 수준

시세 무결성과 최신 봉은 먼저 코드로 확인한다. 확인 실패·시세 누락·비용 미설정은 모델 검토 후보에서 제외한다.

토론 선별은 일반 수동 회차에서 debate-triage 에이전트(Opus, Low)를 1회 실행한다. 전부 유지면 다른 모델을 부르지 않는다.

일반 수동 회차는 검토권에 따라 최대 2종목까지 토론한다. 배심은 최대 3개의 별도 세션으로 실행하며 각자에게 같은 자료를 주되 다른 배심의 표는 주지 않는다.

최종 Fable은 비중을 변경할 근거가 남은 경우에만 1회 실행한다. 같은 방향의 독립 배심 2표와 비용 기준을 충족하지 못하면 유지한다.

이 구독 절약 모드에서는 별도 Opus 보고, 전략 분석, 심리 분석 호출을 생략한다. 정리에는 원장과 kr:audit 결과를 사용한다.

#### 한 회차 실행 순서

1. 시세는 30분마다 확인하고, 자동 Claude 프롬프트는 슬롯당 1회다. 일반 Sonnet은 네 구간에서 최대 4회, 긴급 Opus는 하루 최대 2회다. 사용량 보호 규칙이 먼저 적용되어 실제 횟수는 더 적을 수 있다.

2. 전체 상장주 목록에서 규칙으로 후보를 찾되 지정받은 최대 6종목만 일반 자동 관찰에 전달한다. 자동 결과는 관찰 메모이며 비중 변경도, 독립 배심도 아니다. 수동으로 비중을 검토할 때만 별도 세션과 최대 2종목 토론 규칙을 적용한다.

3. 사용량이 빠듯하면 일반 자동 관찰은 1종목으로 줄인다. 여유가 더 줄면 확인된 급변·뉴스의 긴급 신호 1종목만 짧게 검토한다. 긴급도 사용량 상한을 건너뛸 수 없다. 자동 관찰은 비중을 변경하지 않는다.

4. 모두 유지면 후속 호출 없이 끝낸다. 부가 전략·심리·보고 모델은 부르지 않고, 거래일 마감에 로컬 원장과 kr:audit를 본다.

최종 Fable이 검토 종목의 모의 목표 비중과 현금을 정한다. kr:validate는 점검과 해당 시세가 실제 기록 시점 기준 30분 미만일 때만 새 판정을 기록한다. 원래 시점에 기록된 판정은 그대로 다시 확인할 수 있지만 소급 수정하지 않는다. 오래 걸렸거나 근거가 부족하면 새 점검을 하거나 유지한다.

자동 실행에서는 별도 보고 모델을 부르지 않는다. 전체 상장 목록 수, 장중 조회 수, 최신 봉 확인 수를 구분한다. 자료가 부족한 종목을 채워 넣거나 전 종목 실시간 감시로 표시하지 않는다.

거래일 마감 기준(made by human)

모의 보유는 최대 10종목이며, 투자 근거가 부족하면 현금을 남긴다.

거래일 전체에서 주간 한도의 4.5%를 보호 목표로 삼는다. 20분 이내 실제 /usage를 기록하고, 직전 Claude 검토 완료 뒤 다시 갱신한다. 로컬 점검은 주간 사용률 증가와 이미 잡은 검토분을 함께 반영하며 반올림 여유 1%p를 남긴다. 예상 사용량이 상한에 닿으면 긴급도 중지하고 규칙으로만 관찰한다. Claude 앱·터미널 등이 같은 구독 한도를 공유하며, 정확한 요청별 사용량이나 계정 전체 상한을 프로그램이 보장할 수는 없다.

그날 실패한 판단, 빠진 자료와 개선할 점을 근거와 함께 마감 보고에 적는다.

대기업에만 투자하지 말고, 중소기업에도 투자할 것

## 2부 | Claude Code 터미널에 붙여 넣을 프롬프트

### 첫 실행

Stock의 CLAUDE.md와 이 문서의 한국장 기준을 읽어줘. 검증된 국내 시세·뉴스·보유 목록부터 확인하고 KRX 거래일과 KST로 판단해. 국내 데이터 또는 계좌 연동이 없으면 관찰이나 모의 분석까지만 진행해.

Claude 구독 로그인과 실제 사용률을 확인해. 추가 사용량 결제나 API 키로 전환하지 마. claimed가 없으면 모델 실행 없이 보류해. 별도 세션에서 실제로 실행하지 않은 배심 표는 만들지 마.

검토권에 나온 종목만 다뤄. 일반 회차는 최대 6종목에서 토론 후보 최대 2종목, 긴급은 최대 1종목이야. 수동 일반 회차의 토론 선별은 debate-triage 에이전트(Opus, Low)로 1회 진행해. 바꿀 판단이 없으면 모두 유지로 두고 후속 호출 없이 끝내.

국내 종목코드와 원화가 보존되는 결과 JSON에 당시 근거와 무효화 조건을 적어. 일반·긴급 모두 점검에 고정된 비용과 안전 여유를 충족해야 해. 오래된 점검이나 시세로는 새 판정을 기록하지 마. npm run kr:validate로 검증하고 대시보드에 불러올 파일을 알려줘.

### 다음 회차

CLAUDE.md와 이번 점검 파일을 읽고 2부의 첫 실행과 같은 기준으로 처리해. 전략과 심리는 오늘 이미 실행했으면 생략해. 이전 모의 판단에서 실제로 확인된 결과와 이번 판단을 구분해 로컬에 기록해.

[Stock 저장소](https://github.com/sangsangbaksa-dev/Stock)

## 3부 | 대시보드에 게시할 판단과 비교 기록

### 대시보드에 표시할 판단 기록

최근 정상 분석 시각과 이번 데이터 확인 실패를 구분한다. 예약 실행을 확인할 수 없으면 nextAt은 null로 둔다. 가장 최근에 바꾼 종목의 이전 비중, 목표 비중, 변경 이유를 먼저 표시한다.

종목마다 기존 비중 → 목표 비중, 판단 이유, 판단을 뒤집을 관측 조건을 한 줄씩 준비한다. 자세한 뉴스 출처와 찬반 논거는 펼쳐볼 수 있는 항목으로 전달한다. 근거가 없으면 비워 둔다.

긴급 직행은 뉴스 최초 발표 시각과 마지막 확인 시세를 각각 기록한다. 해당 뉴스보다 뒤의 시세가 확인될 때까지 기존 비중을 유지한다. 가격 급변 자체가 직행 근거인 경우에는 가격 근거라고 명시한다.

일반 비중 변경에는 같은 방향의 독립 표 2개가 필요하다. 증거·위험·반론 중 실제 별도 세션에서 실행한 역할만 넣고 각 표의 origins에는 해당 종목의 priceEvidenceIds 값 하나를 넣는다. 동일 시세는 여러 표가 인용해도 근거 1개다. 이 ID는 점검 자료를 가리킬 뿐 배심 세션의 독립성을 자동 증명하지 않는다.

거래량은 같은 거래소·공급자에서 해당 종목의 이전 거래일 같은 KST 30분봉 중앙값과 비교한다. 최소 3일이 없으면 비교를 보류한다. 시세·뉴스는 공개 전에 데이터 이용 조건을 확인한다.

대시보드의 고정 10종목 비교와 별도로 npm run kr:replay에서 당시 저장한 바스켓을 재현한다. 관찰 이후 시가·당시 체결량만 쓰고, 최초 바스켓을 계속 보유한 경우와 비교한다. 수수료·매도세·슬리피지·정수 주·부분 체결을 반영하며, 누락 시 미체결로 남긴다. 기본과 더 불리한 체결 조건을 함께 계산한다. 전체 구간에 충분한 실제 자료가 없으면 수익 우위를 주장하지 않는다.

Claude Code의 /status에서 구독 로그인, /usage에서 세션·주간·Fable 주간 사용량을 확인한다. npm run kr:usage -- 세션사용률 주간사용률 Fable주간사용률에 실제 숫자만 넣고 분석 후 갱신한다. 관측 전이나 리셋 사이 사용량은 일일 증가분에 포함되지 않을 수 있다. 추가 사용량 결제는 끈다.

[Claude 구독에서 사용량 확인하기](https://support.claude.com/en/articles/9797557-usage-limit-best-practices)

### 결과 내보내기 프롬프트

full 또는 urgent 회차에서 검토한 내용만 점검 파일의 draft에 반영해 market-desk-result.json으로 저장한다. npm run kr:validate -- market-desk-result.json 점검파일.json을 통과한 뒤 대시보드의 ‘Claude 결과 불러오기’로 연다. 결과는 그 브라우저에 저장된다.

version=1, market=KRX, reviewPolicy=4, state=complete 또는 error, checkedAt=시간대 포함 ISO 8601, coverage={listed,requested,fresh,markets}, rows=원본 점검 파일의 모든 보유·신규 후보(최대 20개). reviewPolicy와 coverage는 원본 값을 유지한다. markets는 코스피·코스닥·코넥스별 상장·조회·최신 봉·필수 자료 완료·업종 확인 수다. 종목의 listingMarket과 sectorSource를 바꾸지 않는다. 예전 v3 변경안은 새 점검으로 재검증한다.

선택 항목은 nextAt(확정된 예약이 없으면 null), lastSuccessAt, lastChange, usage, comparison이다. 모든 시각에는 Z 또는 +09:00처럼 시간대를 붙인다. lastChange는 symbol, currentBps, targetBps, at, note를 갖는다.

rows[] = {symbol, name, sector, route, currentBps, targetBps, reason, invalidate, quoteAt, newsAt, trigger, sources, arguments, votes, volume, tradeCase}. 유지할 때는 targetBps를 생략한다. 바꿀 때만 tradeCase에 horizonSessions, grossEdgeBps, roundTripCostBps, basis를 기록한다.

route는 debate·urgent·skip 중 하나다. 비중은 정수 bp로 쓴다(8%=800). 시세나 발표 시각을 모르면 null을 넣는다. 뉴스 없이 급변으로 직행했다면 trigger에 price를 넣는다. sources는 {label,url,at}, arguments는 {side,note}, votes는 {voter,action,origins} 배열이다. action은 buy·sell·hold 중 하나다. 일반 비중 변경 표의 origins는 그 종목 priceEvidenceIds의 단일 값이다. 뉴스는 sources에 실제 출처로 기록한다. volume은 {scope,slot,samples,percent}이며 slot은 한국 시간(KST) HH:MM, samples는 비교 거래일 수다.

usage = {sessionPct, weeklyPct, fableWeeklyPct, checkedAt}

사용자가 확인한 경우에만 숫자 퍼센트(0~100)와 확인 시각을 넣는다. 미확인은 null로 둔다.

comparison = {symbols, frames, initialKrw, feeBps, slippageBps, sellTaxBps}. 공통 10종목과 원화 가상 원금을 지정하고, 편도 수수료·슬리피지 및 종목코드별 매도세율을 bp로 입력한다.

각 frame에는 시작 시각 at, 10종목의 시가 맵 open과 종가 맵 close를 넣는다. 가격은 양수이며 프레임은 겹치지 않게 시간순으로 정렬한다. 실제 AI 판단을 기록했으면 decidedAt과 ai를 붙인다. 토론 생략 전략을 별도로 실행한 경우에만 isolated:true와 noDebate를 추가한다. ai와 noDebate는 10종목 목표 bp 맵이며 실제 유지 판정은 null이다. 독립 판단을 실행하지 않은 회차에는 noDebate 키를 생략한다. 이때도 AI와 동일비중 보유의 순수익률은 비교할 수 있다.

[결과를 확인할 Market Desk](https://stock-market-desk-phi.vercel.app/)

## 4부 | 터미널 명령과 자동화 설정

### 시작

Node.js 24와 Claude Code가 설치된 환경에서 실행한다. 처음 한 번 저장소를 내려받고, 이후에는 git pull --ff-only로 최신 main을 가져온다.

```powershell
git clone https://github.com/sangsangbaksa-dev/Stock.git
cd Stock
npm run kr:universe
npm run kr:check
claude
```

### 시세 점검과 모델 실행

npm run kr:universe는 한국투자증권의 세 시장 종목 수와 목록을 확인한다. npm run kr:sectors는 KRX KIND에서 업종을 불러온다. kr:check는 이를 자동 대조하고 코스피·코스닥·코넥스의 후보별 30분봉·완료 일봉·최근 기사 목록을 확인한다. 사용자 업종 예외는 .market-desk/kr/sectors.json, 현재 모의 비중은 positions.json에 적는다. 업종 누락은 임의 보완하지 않는다. 당시 바스켓이 있으면 점검 JSON의 paperReplaySnapshot을 보존한다.

시세만 예약할 때는 Stock 폴더에서 node scripts/krx-check.mjs check를 매시 02분·32분에 실행한다. Windows 개인 PC 자동 관찰은 .env에 KRX_AUTO_ENABLED=true, MARKET_DESK_CLAUDE에 claude.exe의 실제 전체 경로를 지정하고, 같은 사용자의 Claude 구독으로 로그인한다. 같은 시간에 Node.js를 --env-file-if-exists=.env scripts/krx-auto.mjs 인수로 등록하면 된다. 실행을 중복 등록하지 않는다. 추가 사용량 결제는 끄며 API로 전환하지 않는다.

일반은 npm run kr:claim -- full 점검파일.json, 긴급은 npm run kr:claim -- urgent 점검파일.json을 실행한다. claimed일 때만 반환된 symbols를 모델에 보낸다.

하루 실제 자동 프롬프트는 일반 최대 4회, 긴급 최대 2회이며 같은 슬롯에 중복 실행하지 않는다. 오류나 사용량에 걸리면 모델 대신 규칙 관찰 파일을 남긴다. .watch.json은 Claude 자동 관찰 결과로서, 분리 검증을 거친 비중 변경과는 다르다.

kr:validate는 이 점검의 검토권 없는 변경이나 범위를 넘긴 종목·토론을 거부한다. 시세 점검 자체는 별도 비용 모델을 부르지 않는다.

### 국내 증권사 주문 연동

현재 국내 경로는 조회와 모의 분석까지 지원한다. 실계좌에서 사용하려면 국내 증권사 주문·취소·체결 조회를 별도로 구현하고 각 시장에서 검증해야 한다. 기존 Alpaca 실행기는 미국장 전용이다.

먼저 국내 모의 계좌에서 주문·정정·취소와 체결 조회를 검증한다. 어느 시장이든 최근 체결이 없거나 매수·매도 호가 중 하나라도 비어 있으면 보류한다. 오래된 체결가로 주문 가격을 만들지 않는다.

계좌 보유량과 현금, 종목별·업종별 비중, 주문 중복 여부를 확인한다.

국내 증권사 키는 로컬 환경에만 보관한다.

이 문서는 모의 분석까지만 다룬다. 국내 실계좌 자동 주문은 이 버전에 구현되거나 활성화되지 않았다. 공개 대시보드에는 계좌 정보와 키를 올리지 않는다.

### 선택 기능 | GitHub 업데이트와 Vercel 프리뷰

GitHub의 예전 앱 프리뷰와 미국장 스캔은 수동 실행만 가능하다. 정기 실행을 없애 Stock의 로컬 한국장 자동 호출 상한 밖에서 구독 사용량을 쓰거나 별도 시장 스캔을 돌리지 않는다.

한국장 자동 관찰에 GitHub OAuth 토큰이나 API 키는 필요하지 않다. 개인 PC의 Claude 구독 로그인과 로컬 검토권만 사용한다.

## 업데이트 | Claude 없는 운영과 국내 증권사 조회

### 한도가 부족할 때

비용이 더 드는 모델이나 API로 자동 전환하지 않습니다. `kr:auto`는 모델이 꺼져 있거나 사용량·인증·검토권 제한에 걸리면 같은 원본 점검에서 규칙 기반 관찰 파일(`*.rules.json`)을 만듭니다. 이 파일은 시장·시세 누락, 긴급 신호, 보유 업종·비중 한도를 살피는 용도이며 매수·매도·배심 판단은 만들지 않습니다. 시세가 오래됐거나 보유가 입력되지 않았으면 각각 누락과 미확인으로 표시합니다. 구독이 회복돼도 지난 슬롯을 몰아서 다시 호출하지 않습니다.

```powershell
npm run kr:auto
npm run kr:fallback -- "점검파일.json"
npm run kr:audit
npm run kr:replay -- "replay-input.json"
```

`*.rules.json`은 기존 ‘Claude 결과 불러오기’에서 관찰 결과로 열 수 있습니다. 알 수 없는 자료는 채우지 않습니다. 기업행사·거래정지·비용 적용 여부를 확인하고, 실제 수익률은 별도로 검증하세요.

### 최종 보고 Opus와 한국투자증권

원문의 증권사 항목에서 이번 버전에 추가된 것은 국내 **잔고 조회**와 **수동 검토 메모**입니다. 주문 전송, 정정, 취소는 구현하지 않았습니다.

```powershell
npm run kr:broker -- balance "C:\private\kis.env"
npm run kr:broker -- tickets "검증 원장 파일명.json"
```

[KIS Developers](https://apiportal.koreainvestment.com/) 모의 계좌를 먼저 사용하세요. 실계좌는 로컬 설정에서 실전임을 지정하고 `--real`을 붙여야 **조회만** 가능합니다. 최종 보고 Opus에는 사용자가 고른 계좌 정보 없는 검토 메모만 전달합니다. 증권사 키, 토큰, 계좌번호, 계좌 원본은 로컬에 유지합니다. 실제 주문은 본인이 증권사 앱에서 현재 호가·가능 수량·미체결을 확인한 뒤 직접 제출합니다.

개인 운영을 넘어 타인 대상 자문이나 자금 운용을 영업으로 제공하기 전에는 [자본시장법 제18조](https://www.law.go.kr/lsLinkCommonInfo.do?lsJoLnkSeq=1033304671)의 등록 요건과 시세·뉴스의 재배포 권한을 확인하세요.

