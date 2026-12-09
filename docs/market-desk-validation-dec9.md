# 12월 9일 후속 검증: 비교 날짜와 관측 단위

이 작업은 한국 현물 **모의 분석**의 잘못된 양성 신호를 줄이기 위한 수정이다. 기존 규칙의 수익률, 실주문 권한, 모델 호출 또는 종목 선택을 바꾸지 않았다. 실제 수익 개선은 측정하지 않았다.

## 분위 비교

[Devina Mehra의 X 게시물](https://x.com/devinamehra/status/1904873757329809829)은 현재 생존 종목으로 과거 투자 대상을 재구성하는 문제를 지적한다. X 본문은 직접 열리지 않아 [게시물이 삽입된 기사](https://www.businesstoday.in/markets/stocks/story/buy-blue-chips-and-forget-devina-mehra-says-theres-no-such-strategy-469562-2025-03-27)에서 확인했다. 인도 시장 사례이며, 한국 시장 성과 근거는 아니다. [Freyberger 외, Missing Data in Asset Pricing Panels](https://doi.org/10.1093/rfs/hhae003)는 결측을 가볍게 다루면 금융 패널 분석에 문제가 생긴다는 별도 연구 근거다. 같은 날짜만 비교한다는 규칙은 이 앱의 검증 설계이며 논문의 결과를 그대로 적용한 것이 아니다.

이전에는 다섯 분위별 평균에 서로 다른 날짜가 섞였다. 날짜마다 시장 전체 움직임만 있고 같은 날 종목 간 차이는 없는 모의 상황에서도, 각 분위가 다른 날짜에만 완전히 관측되면 순서가 있는 것처럼 보였다. 이제 공통 날짜에 다섯 분위가 모두 관측된 경우만 단조성 비교에 사용한다. 해당 날짜 수를 표시하고, 없으면 비교를 내지 않는다. 개별 분위나 양 끝 분위의 관측 범위를 과장하지 않는다.

## 같은 시장 구간은 여러 독립 시행이 아니다

[Alphalens Reloaded의 날짜별 횡단면 집계](https://github.com/stefan-jansen/alphalens-reloaded/blob/60755d1cc7d9d36a4c70c8344cbdb168fe99df24/src/alphalens/performance.py#L66-L84)를 검토했다. 이 코드를 복제하거나 동일한 통계량을 계산하지 않았다. 관측 단위를 분명히 한다는 원칙을 국내 모의 의사결정 점검에 적용했다.

기존 함수에 같은 두 거래일에 노출된 종목 20개를 넣으면 20개의 독립 시행처럼 처리해 긍정 판정을 냈다. 이제 기록 건수는 설명용으로 유지하고, 추론은 서로 겹치는 관측 창을 묶어서 본다. 겹치지 않는 구간이 충분하지 않으면 근거 부족으로 표시한다. 서로 다른 기간의 독립성이나 수익 가능성까지 증명하는 검정은 아니다. 기존 QuantStats 대조 도구의 장부 키와 날짜 검사 보완은 이미 반영되어 중복 도입하지 않았다.

## 사용자 제보: Grok·청산 연쇄의 주장과 적용 범위

유사한 문장이 [X 프로필 보존본 두 곳](https://zamantika.com/en/profile/Takerovitch)에 있지만 원 게시자, 실제 계정, 검증 가능한 체결 원장, 운용 자본, 비용·보상, 소프트웨어를 확인하지 못했다. 제시한 총액을 50일로 나누면 하루 약 $1,072.17이다. 16개/시간을 50일 내내 봤다는 전제를 쓰면 19,200 스캔이고, 총액을 나눈 값은 약 $2.79(게시물은 $2.78)다. 스캔과 체결은 다른 분모이므로 이 차이만으로 허위라 단정할 수 없고, 수익을 재현했다는 뜻도 아니다.

[Bacry·Jaisson·Muzy의 호가 이벤트 연구](https://arxiv.org/abs/1412.7096)는 과거 이벤트가 이후 이벤트 빈도와 연관될 수 있는 방법을 다룬다. 호크스 강도는 방향이나 인과를 알려주지 않으며, 제시된 커널의 c는 감쇠 곡선의 이동 상수이지 일정 시간 동안 영향이 0인 지연이 아니다. 호가 잔량 가중 중간값도 표시 잔량의 불균형이지 가격 방향의 보장이 아니다. [5분 바이너리 계약의 예](https://polymarket.com/event/btc-updown-5m-1796745000)는 한국 주식과 다른 체결·결제 구조다. 이 거래, 레버리지, 청산 감지 파라미터 및 수익률은 가져오지 않았다.

현물에 적용한 것은 고정 날짜의 반복 평가와 시간 순서가 확인된 공시 검증이다. [OpenDART 공시검색](https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS001&apiId=2019001)의 접수일에 분·초를 덧붙이지 않고, 최초 관측일 뒤의 검증 거래일만 본다. 같은 기간을 100가지 파라미터로 반복해 본 횟수를 새로운 증거로 세지 않는다.

## X 후속: helicerat의 AlphaDesk 예제

[helicerat의 원 게시물](https://x.com/helicerat0x/status/2130403170975379864)은 [공개 보존본](https://teapawt.net/helicerat0x/status/2130403170975379864)에서 작성자·본문·답글을 대조했다. [작성자 예제 README](https://raw.githubusercontent.com/helicerat/alphadesk/main/examples/fund_desk/README.md)가 명시한 저장소는 Qlib, RD-Agent, TradingAgents, Vibe-Trading, Freqtrade다. 예제는 미국 대형주 30개 5년치이며, 작성자 실행 보고는 162개 아이디어 중 통과 및 허용 주문이 각각 0이었다. 별 개수나 테스트 기간 길이는 성과 근거가 아니다.

적용한 원칙은 모델과 검증 코드의 분리 및 검증 부족을 숨기지 않는 것이다. 예제의 숏 바스켓이나 미국 시세·수수료 설정은 이식하지 않았다. 또한 [예제 실행 스크립트](https://raw.githubusercontent.com/helicerat/alphadesk/main/examples/fund_desk/run_desk.py)는 이전 회차 로그 파일을 지우고 Qlib 합계 메시지에 '0 passed'를 고정해 출력한다. 따라서 화면의 숫자만으로 장기간 시도 이력이나 독립 반복 성과를 검증할 수 없다. [승인 예제](https://raw.githubusercontent.com/helicerat/alphadesk/main/examples/fund_desk/risk_gate.py)는 조건을 평가하고 허용 수를 반환할 뿐, 증권사 체결 결과를 보여주지 않는다. Market Desk는 실계좌 주문을 제출하지 않는다.

또한 [예제 채점기](https://raw.githubusercontent.com/helicerat/alphadesk/main/examples/fund_desk/judge.py)는 전체 종가에서 다음 날 수익률을 먼저 만들고 구간을 나눈다. 코드상 마지막 검증일의 타깃에 첫 잠금일 종가가 들어갈 수 있어, 잠금 구간을 완전히 보지 않았다는 주장과 차이가 있다. Market Desk는 앞서 적용한 탐색 구간의 종료일 검사를 유지한다.
