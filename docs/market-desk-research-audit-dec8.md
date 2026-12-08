# Market Desk: 20개 원문 정밀 대조

2026년 12월 8일 밤(KST). 비교 기준은 배포 원본 9456936이다. 상대 저장소의 기본 브랜치가 바뀌더라도 다시 열 수 있게 고정 리비전을 인용한다. 코드와 모델 카드·강의·시각 자료의 이용 조건은 서로 다르다. 저장소별 전체 근거는 [기존 원문 목록](market-desk-research-sources.md)에 있다.

**결론:** 구독 예산·국내 현물·실주문 미연결 조건에서 기존 원리를 직접 구현한 부분만 사용한다. 20개를 통째로 설치하지 않는다. 두 감사의 테스트 수에는 겹치는 항목이 있을 수 있어 합산하지 않았다. 원문 홍보 수익률·스타 수·운영 성과는 검증 범위에 포함되지 않는다.

## 1~10. 핀된 원문과 한국 주식 모의 시스템 대조

비교 기준: Market Desk `9456936a54185d1a294cfd786e7908844fdc45e9`. ‘대응’은 적용 원칙 또는 기능의 대조이며 패키지 설치·복제·외부 에이전트의 실가동을 의미하지 않는다. 8개 관련 테스트 파일을 로컬 Node에서 다시 실행해 60/60 통과. 시장 성과나 외부 모델은 시험하지 않았다.

| # | 원문(검토 파일) · 권리 | 원문에서 읽은 메커니즘 | Market Desk 대응 및 보류 |
|---|---|---|---|
|1|[TradingAgents](https://github.com/TauricResearch/TradingAgents/blob/647ae8b7dde9571767a466cae08fe4290ef58f22/docs/usage.md#L76) · Apache-2.0|현 버전은 주 에이전트가 계산·데이터 도구를 쓰고 필요한 전문 역할에 출처를 붙여 위임. 홍보글의 영구 ‘찬반 토론 회사’는 이 버전의 필수 구조가 아니다.|`lib/krx-agent-review.js`, `test/krx-agent-review.test.js:21–46`: 계획≠호출, 긴급≠일반. 해외 데이터·팀 전체를 늘 호출하는 설정은 제외.|
|2|[ai-hedge-fund](https://github.com/virattt/ai-hedge-fund/blob/5c553b5222044f6a5527bd377b4104c50ee0ad28/hedge_fund/paper/ledger.py) · MIT|신뢰 가능한 마지막 체크포인트로 원장 재생, 필요 시 전체 체인을 다시 검증. 체크포인트는 원장이 아닌 캐시.|`public/comparison.js`, `test/performance-attribution.test.js:14,83,97`: 공통 평가일과 유효 적용분만 초기 보유 수익과 분리. 이는 전체 원장의 해시 체인 구현이 아니다.|
|3|[Vibe-Trading](https://github.com/HKUDS/Vibe-Trading/blob/9aeed407cff2bce20b30c926843d79d447716eb6/guides/research-lab.md#L66) · MIT|각 fold의 학습에서만 후보 선택, 검증과 최종 holdout 분리, 테스트 시작·청산 비용 반영.|`public/krx-research.js:15,46,316`: 사전 관찰 63일+평가 최소 40일, 공통시점 및 2배 비용 비교까지. 같은 평가 구간으로 반복 개선하면 미사용 최종 holdout이 아니다.|
|4|[ai-trading-strategy-agents](https://github.com/roan-maverick/ai-trading-strategy-agents/blob/545c1767c5605ab9bc8cdde696065fae2785a0cc/atsa.example.yaml) · MIT|예시 조건 IS/OOS Sharpe ≥0.5, 양의 WF ≥0.6, DSR ≥0.90. 성과가 아니라 통과 설정값.|`public/krx-research.js:200–226`에서 1·2배 비용 후 방향 역전 확인. 실험 전부를 기록하고 중복·탈락 포함 탐색 횟수와 독립성 없이는 DSR 검증이나 자동 승격을 주장할 수 없음.|
|5|[FinRobot](https://github.com/AI4Finance-Foundation/FinRobot/blob/27c21a27fc38b3c15adf912a76e3188310c812ae/finrobot_desktop/README.md) · Apache-2.0|숫자는 함수가 산출하고 모델은 해석하며 결과를 감사. 서술을 산술의 근거로 쓰지 않음.|`public/krx-research.js:189,235`, `lib/krx-manual-proof.js:76`에서 낙폭·샤프와 독립 증거 검산 분리. FinRobot의 전체 계산 추적·서술 감사기를 도입한 것은 아님.|
|6|[Dexter](https://github.com/virattt/dexter/blob/534f6be455523c5926eba72bdaf4f914555be5c9/src/evals/run.ts) · [README에 MIT](https://github.com/virattt/dexter/blob/534f6be455523c5926eba72bdaf4f914555be5c9/README.md); 별도 LICENSE 원문 미확인|고정 층화 smoke와 시드 층화 표본 분리; 도구 입출력과 평가 결과를 기록.|`lib/krx-dispatch-provenance.js`, `test/krx-dispatch-provenance.test.js:21–82`에서 요청 해시·연결된 증빙·빈 응답을 구분. 같은 층화 평가 세트나 공급자 검증은 아님. 유료 도구/외부 추적 불필요.|
|7|[ML for Trading](https://github.com/stefan-jansen/machine-learning-for-trading/blob/9f1f645aef3c8c93cadb495246f9769556d31c66/16_strategy_simulation/README.md) · MIT(코드)|스프레드·슬리피지·시장충격을 서로 다른 모형으로 다룸.|`public/krx-paper-execution.js`, `test/krx-comparison-execution.test.js:16,31,173`: 시가 유동성·참여율·정수 주·비용 처리. 고정 비용을 2배로 올리는 시험이 주문 크기에 따른 시장충격 추정과 같지 않음. 책·가격 데이터 미복제.|
|8|[TimesFM](https://github.com/google-research/timesfm/blob/918df02c9d366b2145bc5876135fa2131d3ed2a6/README.md#L63) · 코드 Apache-2.0|시계열 점/분위수 예측. 가중치 ≤2.5는 Apache-2.0, 3.0 다운로드/자가호스팅은 별도 비상업·비운영 제한. 관리형 제공은 별도.|외부 가중치·운영 모델 미채택. 예측이 맞는지와 비용을 제하고 모의 수익을 냈는지는 별개. 모델 비교 시 같은 예측기한·훈련기간의 전일가 기준선을 먼저 고정.|
|9|[MIT-trader-skill](https://github.com/roan-maverick/MIT-trader-skill/blob/44d1eccd513a32d509ef348116e75458dbd88e81/mit-trader/scripts/hunt.py#L192-L209) · [코드 MIT, 강의 노트 CC BY-NC-SA 4.0](https://github.com/roan-maverick/MIT-trader-skill/blob/44d1eccd513a32d509ef348116e75458dbd88e81/LICENSE)|학습 p값에 BH 적용. **다만 `base`가 검증까지 포함한 전체 선행수익 평균이며 진입일만으로 학습에 배정한다.**|`docs/krx-strategy-research.md`의 다중시도 주의만 수용. 원문 계산 복제 금지. 경계를 걸치는 라벨 제외, 학습 검산에 검증 가격이 미치는 영향 0이어야 함. MIT 공식 투자 인증으로 오인시키지 말 것.|
|10|[AI Agent Lens](https://github.com/roan-maverick/tradingview-indicator-for-ai-agents/blob/f1aa6ce185f943f1e825f638c10b1201ef0e1e0a/docs/PACKET_SCHEMA.md#L3) · MIT|설정에 따라 마감봉 또는 이벤트에서만 JSON; 결측은 null, 가격은 호가단위 반올림. 신호≠주문 가능 시세.|`test/krx-strategy-research.test.js:42`, `test/krx-comparison-execution.test.js:16`: 미래 봉 사용 금지, 미확인 유동성에서 체결 금지. 외부 webhook, 매매 점수, 시세 재배포는 도입 안 함.|

**원문 결함 수치 검산(9번):** 원문의 계산식만 별도 합성 실행했다(해당 전략 전체 실행이 아님). 종가 401개, 5일 보유, 70% 경계 index 280. 전 구간 100인 경우와 검증 후반(index 300부터)만 200인 경우, index 100에서의 학습 거래 수익은 모두 0인데 비용 전 초과 로그수익은 0bp → −87.52bp가 됐다. 또한 index 275∼279의 학습 거래는 만기가 검증 구간이다. 검증 데이터만 바꿔 학습 통계·후보가 그대로인지 확인하는 회귀시험과, 보유기간이 경계를 넘는 훈련 라벨 차단이 최우선이다.

## 11~20. 데이터, 체결, 검산과 외부 실행

아래 10개 원문과 라이선스를 해당 리비전에서 대조했고 관련 Market Desk 검사 89개를 통과했다. 실계좌·외부 브로커·모델은 실행하지 않았다.

| # | 원문 및 라이선스 | 대응 및 제외 |
|---|---|---|
|11|[edgartools](https://github.com/dgunning/edgartools/blob/257213538fa3200b739a8fdc9a3e3c00f9d753dd/edgar/_filings.py) · MIT|SEC EDGAR의 접수번호·법인·공시일 식별 원칙. 국내에선 `lib/krx-disclosures.js`의 OpenDART 접수번호·법인·날짜 교차확인과 정정 원본 보관을 사용. 발표시각 미확인은 추정하지 않는다.|
|12|[TA-Lib Python](https://github.com/TA-Lib/ta-lib-python/blob/47f855c53b4174350a369e3bc4722f15a888ed29/tests/test_func.py) · BSD-2-Clause|전체·부분 NaN을 별도 검사한다. `public/krx-research.js`의 후보 선별도 관찰 기간 조정가가 빠진 종목을 제외. 지표 200종 일괄 추가가 아닌 결측 처리 원리만 대응.|
|13|[Mathematical Indicator](https://github.com/roan-maverick/tradingview-mathematical-indicator/blob/8a537190d1e3ed9f59835ed5e6c7f6f87d1cb65d/docs/PACKET_SCHEMA.md) · MIT|조건부 주문의 진입·취소·종료 이벤트를 분리한다. `public/comparison.js`는 신호·모의 체결·미체결을 구별하지만 TradingView 신호·웹훅은 연결 안 함.|
|14|[backtesting.py](https://github.com/kernc/backtesting.py/blob/ca2e2611621e472542ba90f7243a1fa06a7d7108/backtesting/backtesting.py) · AGPL-3.0|다음 시가와 현재 종가 체결을 구분한다. `public/krx-paper-execution.js`에서 다음 시가·참여율·부분 체결·만료를 자체 구현. 코드 복제 없음.|
|15|[alphalens-reloaded](https://github.com/stefan-jansen/alphalens-reloaded/blob/60755d1cc7d9d36a4c70c8344cbdb168fe99df24/src/alphalens/performance.py) · Apache-2.0|날짜별 순위와 미래 수익의 Spearman 상관. `public/krx-research.js`의 주간 순위 진단은 동률과 결측을 따로 처리. 이는 실제 계좌 수익률이 아니다.|
|16|[QuantStats](https://github.com/ranaroussi/quantstats/blob/d1a214fb906e76f974f45cdccf923b601c67a756/quantstats/stats.py) · Apache-2.0|선택 설치 도구로 모의 샤프·낙폭 대조. 기존 검산기가 빈 장부를 통과시키는 결함을 재현. 이번 수정에서는 장부 8개·공통 종가·평가 구간 일치가 선행 조건이다.|
|17|[FinRL-Trading (게시글의 FinRL-X)](https://github.com/AI4Finance-Foundation/FinRL-Trading/blob/4409abe925c904e570be78ebfb5e77ac3491dff8/src/strategies/ml_strategy.py#L85) · Apache-2.0|원문은 상한 적용 후 비중 재배분 가능. `public/krx-research.js`는 남은 비중을 현금으로 유지. 해외 브로커·RL·목표 비중 자동 재투입은 제외.|
|18|[QuantConnect MCP](https://github.com/QuantConnect/mcp-server/blob/ddb05ab0b0c2e4d1f4f680e96e8cce28a7ab9abc/README.md) · Apache-2.0|원격 서비스 운영 조건이 있으므로 연결 제외. 자료실의 출처 카드만 남겼으며 에이전트 노드를 만들거나 요금을 청구하지 않았다.|
|19|[Hyperliquid SDK](https://github.com/hyperliquid-dex/hyperliquid-python-sdk/blob/8d8e554faf30b53be91deb69679aba4ee8cdf626/hyperliquid/exchange.py) · MIT|서명된 주문과 묶음 주문 사업 영역. 한국 현물 범위에 해당하지 않아 지갑·가상자산·파생상품·주문을 모두 제외.|
|20|[ib_async](https://github.com/ib-api-reloaded/ib_async/blob/144674883fadc9215e567b01aa0962eb8c3017d1/tests/test_account_summary_subscription.py) · BSD-2-Clause|재연결 시 유지·소실된 구독을 구분. `lib/krx-auto-recovery.js`에서 이미 보낸 요청의 맹목적 재호출을 막는 원리만 대응. IB 접속이나 원격 정확히 한 번 실행 보장은 없다.|

### 수정 순서

1. **검산의 거짓 합격 차단:** QuantStats 보조 도구에서 장부 0개가 성공했던 입력을 먼저 막았다. 장부 누락·잘못된 평가일을 검산 전에 거절한다. 도구의 형식 회귀 검사는 별도이며 실계좌 성과 검증이 아니다.
2. **최종 평가 구간 분리:** 현재 평가 구간은 반복 조정하면 검증 자료가 아니다. 후보 선택 훈련, 중간 검증, 마지막에 한 번만 해제할 평가를 분리하고 모든 시도를 기록한다. 본 배포에서 아직 최종 봉인 평가와 DSR을 구현한 것은 아니다.
3. **미래자료 누출 시험:** 원문 9번의 학습 평균에 뒤쪽 가격이 새어 들어가는 문제 때문에 그대로 가져오지 않는다. 평가 가격을 아무리 바꿔도 학습 통계가 같고, 평가 구간에서 만기인 라벨은 학습에서 제외되는지를 별도 검증한다.
4. **연구와 운용 분리:** 공식 원문 링크와 모의 기록을 참고하되, 비중 결과·해외 브로커·모델 가중치·실주문을 이 자료 검토에서 자동 연결하지 않는다.
