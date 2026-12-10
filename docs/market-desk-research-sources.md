# Market Desk 연구 자료 20개: 소스와 반영 범위

2026년 12월 8일 KST 검토. 아래는 검토한 시점의 Git 리비전을 고정한 목록이다. **기존 방식과 일치**는 Market Desk가 이미 독립적으로 쓰던 개념이다. **모의 손익 검산**과 **별도 진단**은 이번 변경 기준이며, 나머지는 참고 또는 연결 제외다. 자료실을 열어도 외부 서비스, 모델 또는 거래소를 호출하지 않는다. 외부 코드, 가격, 강의, 모델 가중치와 영상 자산을 번들에 싣지 않았다. 라이선스 표시는 소프트웨어 또는 명시된 자료에 한한다.

### 2026년 12월 9일 KST 추가 반영

20개 저장소를 다시 내려받아 확인했다. 18개는 HEAD가 아래 고정 리비전과 같았다. FinRobot은 12월 8일 주식 뉴스 검색 기능(bfb851a)이, ib_async는 내부 이름 정리(1d097e7)가 추가됐지만 아래 판단을 바꾸지 않는다. 코드는 복사하지 않고 공개된 산식과 절차만 독립 구현했다.

| 원본 | 새로 반영한 것 | 위치 |
|---|---|---|
| quantstats | 성과 지표표(CAGR·소르티노·칼마·VaR/CVaR·베타·정보비율 등), QuantStats 0.0.86과 수치 대조 테스트 | [krx-quant-stats.js](../public/krx-quant-stats.js) |
| ai-trading-strategy-agents · MIT-trader-skill · machine-learning-for-trading | DSR·블록 부호 순열검정·워크포워드·BH 보정·비용 2배를 묶은 과최적화 탈락 검사 | [krx-quant-stats.js](../public/krx-quant-stats.js) |
| alphalens-reloaded | 4개 팩터 × 1·5·20거래일 순위 IC, 5분위 수익률, Q5−Q1, 교체율, 탐색/확인 분할 | [krx-factor-check.js](../public/krx-factor-check.js) |
| TradingAgents · ai-hedge-fund · FinRobot · Vibe-Trading | 분석→토론→위험→판단 흐름을 이 데스크 역할로 다시 그린 엔진 화면의 검토 흐름(단계 칸·이번 회차 역할·관측 기록) | [upgrade.html](../public/upgrade.html#flow) |
| 나머지 (timesfm, edgartools, ta-lib, backtesting.py, AI Agent Lens, Mathematical Indicator, dexter, FinRL-X, QuantConnect MCP, hyperliquid, ib_async) | 기존 판단 유지. 예측 모델·미국 공시·주문 연결은 이번에도 붙이지 않음. 국내 공시는 OpenDART 경로 유지 | 아래 각 항목 |

### 이번 대조에서 확인한 점

X의 단축 링크 20개를 각각 따라가서 목적지와 고정 리비전의 원문을 대조했다. 19개는 확인 당시 기본 브랜치 HEAD와 일치했다. ib_async는 HEAD가 바뀌었지만 아래에 인용한 테스트 파일의 내용은 이전 리비전과 같았다. 저장소 인기도와 데모 영상은 국내 운용 수익률의 근거로 쓰지 않았다.

| X 원문 | 관찰 결과 | Market Desk에 반영한 내용 |
|---|---|---|
| [Roan의 20개 자료 영상](https://x.com/RohOnChain/status/2128860237600116961/video/1) | 중앙 픽셀 캐릭터를 기준으로 양옆 도구의 연결선과 하단 선택 설명이 바뀐다. | 2D 캐릭터와 선택된 도구의 연결선을 같은 지도에서 확인한다. |
| [Roan의 검증 절차](https://x.com/RohOnChain/status/2120523633093386622) | 후보를 탐색한 뒤 순열 검정과 별도 평가 구간을 제시한다. 시계열을 섞는 단위와 탐색 횟수에 따라 유의확률이 달라진다. | 기존 사전 관찰 기간과 평가 기간을 유지한다. 같은 기간을 다시 사용하면 탐색용이라고 표시한다. 순열 검정은 구현 범위 밖이다. |
| [Argona의 엔진 영상](https://x.com/Argona0x/status/2129222602782601277) | 이벤트 열 오른쪽에서 금색 노드와 궤도가 입체로 회전한다. 화면의 손익 숫자에는 대조 가능한 체결 원장이 없다. | 독립 제작한 입체 캐릭터, 앞뒤로 도는 궤도, 연결선, 2초 고속 회전과 일시정지를 제공한다. |
| [Argona의 SOL 실험](https://x.com/Argona0x/status/2128113962096935411) | 작성자 보고 기준, 같은 12개월에 원본 −30.72%, 추세 조건 변경 후 +242.74%·최대낙폭 62.95%, 증거금 100%→10% 후 +24.82%·최대낙폭 9.16%였다. 마지막 두 설정은 62회 거래했다. | KRX 현물에서 같은 종목 선별·비용을 두고 목표 비중만 8%와 4%로 바꿔 비교한다. 원문의 SOL 선물·레버리지·200 EMA 규칙을 재현한 결과는 아니다. |

별도로 X의 ‘trading with AI’를 검색해 뉴스 제목으로 당일 반응과 후속 움직임을 구분한 연구를 확인했다. 논문에서 약 90%는 거래할 수 없는 최초 반응에 대한 포트폴리오 일별 적중률이다. 수익률이나 국내 종목의 예상 승률로 환산할 수 없다. [연구자 게시물](https://x.com/alejandroll10/status/1646578045564641280) · [학술지 원문](https://doi.org/10.1016/j.jfineco.2026.104335)

한국 서비스에서는 유료 개인별 조언의 등록 여부, 유사투자자문업자의 미실현·선별 수익률 광고 제한을 따로 검토해야 한다. 적법한 입력 파일만 사용하고 데이터 재배포 권한은 공급자 계약에서 확인한다. Anthropic의 상표 지침은 표장 사용의 사전 승인과 원형 유지를 요구한다. 이 캐릭터 변형을 공개 브랜딩에 쓰려면 적용 범위와 별도 허락을 확인해야 한다. [금융위원회](https://www.fsc.go.kr/po010101/82887) · [Anthropic 상표 지침](https://assets.claude.com/f7874b435aabdaee5f836e888b4439b9b56a934b.pdf)

## 1. TauricResearch/TradingAgents

- [검토한 원문](https://github.com/TauricResearch/TradingAgents/blob/647ae8b7dde9571767a466cae08fe4290ef58f22/docs/usage.md) · 647ae8b7dde9 · Apache-2.0.
- **원문 세부 검토** 현재 사용 문서는 주 에이전트가 데이터 도구와 계산 도구를 직접 쓰고 위험·계량 역할에 필요한 일만 위임한다. 오래된 토론 구조를 현재 제품 구조로 간주하면 호출 예산을 잘못 잡는다. [확인 위치](https://github.com/TauricResearch/TradingAgents/blob/647ae8b7dde9571767a466cae08fe4290ef58f22/docs/usage.md#L76)
- **확인한 방식:** 연구를 계획하고 위험·계량 전문가에 위임하며 결과에 출처와 기준일을 남김.
- **기존 방식과 일치:** 일반·긴급 역할 및 근거 검산이 이미 분리됨. 팀 계획은 호출 증거가 아님.
- **확인 위치:** [lib/krx-agent-review.js](../lib/krx-agent-review.js) · [test/krx-agent-review.test.js](../test/krx-agent-review.test.js)
- **가져오지 않은 것:** 외부 모델·데이터 설정과 구판 찬반 구조를 가져오지 않음.

## 2. virattt/ai-hedge-fund

- [검토한 원문](https://github.com/virattt/ai-hedge-fund/blob/5c553b5222044f6a5527bd377b4104c50ee0ad28/hedge_fund/paper/ledger.py) · 5c553b522204 · MIT.
- **원문 세부 검토** 일자별 체크포인트와 원장 순서를 대조한 뒤 재생한다. Market Desk는 적용 영수증과 마지막 공통 평가를 짝지어 이후 거래를 과거 손익에서 제외한다. [확인 위치](https://github.com/virattt/ai-hedge-fund/blob/5c553b5222044f6a5527bd377b4104c50ee0ad28/hedge_fund/paper/ledger.py#L13)
- **확인한 방식:** 모의 원장을 체크포인트 또는 기록 재생으로 복원.
- **모의 손익 검산:** 결정 적용과 가격 평가를 별도로 세고 적용 시각을 기록.
- **확인 위치:** [public/comparison.js](../public/comparison.js) · [test/performance-attribution.test.js](../test/performance-attribution.test.js)
- **가져오지 않은 것:** 외부 원장 복사·미국 데이터·전체 시스템의 해시 연결 주장 제외.

## 3. HKUDS/Vibe-Trading

- [검토한 원문](https://github.com/HKUDS/Vibe-Trading/blob/9aeed407cff2bce20b30c926843d79d447716eb6/guides/research-lab.md) · 9aeed407cff2 · MIT.
- **원문 세부 검토** 검증용 워크포워드와 마지막 홀드아웃을 별도로 보관한다. 같은 구간에서 비중을 바꿔 개선된 결과는 후보 탐색으로만 읽는다. [확인 위치](https://github.com/HKUDS/Vibe-Trading/blob/9aeed407cff2bce20b30c926843d79d447716eb6/guides/research-lab.md#L66)
- **확인한 방식:** 훈련 내 후보 선택, 고정 표본 밖 평가, 비용 민감도를 분리.
- **기존 방식과 일치:** 사전 관찰 기간과 시간순 평가 구간, 동일 조건 비교 및 1×·2× 비용 적용 중.
- **확인 위치:** [public/krx-research.js](../public/krx-research.js) · [test/krx-strategy-research.test.js](../test/krx-strategy-research.test.js)
- **가져오지 않은 것:** 시세 출처를 인증한 것은 아니며 중국·미국 체결 규칙 제외.

## 4. roan-maverick/ai-trading-strategy-agents

- [검토한 원문](https://github.com/roan-maverick/ai-trading-strategy-agents/blob/545c1767c5605ab9bc8cdde696065fae2785a0cc/atsa.example.yaml) · 545c1767c560 · MIT.
- **원문 세부 검토** 예시 설정에 IS/OOS 샤프, 양의 워크포워드 비율, Deflated Sharpe 조건이 각각 있다. 설정값은 작성자의 합격 기준이며 국내 시장에서 관측한 성과가 아니다. [확인 위치](https://github.com/roan-maverick/ai-trading-strategy-agents/blob/545c1767c5605ab9bc8cdde696065fae2785a0cc/atsa.example.yaml#L41)
- **확인한 방식:** 표본 안팎 Sharpe와 비용 스트레스, 다중 탐색 보정 기준을 구분.
- **연구 참고:** 비용 스트레스는 기존 연구에 있음. 시도 기록이나 DSR 없이 성능 검증 완료라고 하지 않음.
- **확인 위치:** [public/krx-research.js](../public/krx-research.js) · [test/krx-research-pair.test.js](../test/krx-research-pair.test.js)
- **가져오지 않은 것:** 24시간 탐색, 승자 자동 연결, 원금·수익 보장 제외.

## 5. AI4Finance-Foundation/FinRobot

- [검토한 원문](https://github.com/AI4Finance-Foundation/FinRobot/blob/27c21a27fc38b3c15adf912a76e3188310c812ae/finrobot_desktop/README.md) · 27c21a27fc38 · Apache-2.0.
- **원문 세부 검토** V2는 보고서의 수치를 계산 연산자로 산출하고 서술을 다시 감사한다. 이번 샤프·낙폭도 언어 모델이 생성한 숫자를 사용하지 않고 일별 원화 평가액으로 계산한다. [확인 위치](https://github.com/AI4Finance-Foundation/FinRobot/blob/27c21a27fc38b3c15adf912a76e3188310c812ae/finrobot_desktop/README.md#L10)
- **확인한 방식:** 결정론적 수치 계산과 생성 모델의 설명을 구분.
- **기존 방식과 일치:** 비용·제한·증거를 운용 코드가 판단하고 모델 서술을 계산값으로 쓰지 않음.
- **확인 위치:** [lib/krx-manual-proof.js](../lib/krx-manual-proof.js) · [test/krx-manual-proof.test.js](../test/krx-manual-proof.test.js)
- **가져오지 않은 것:** UI 자료·상표·해외 데이터 복사 제외.

## 6. virattt/dexter

- [검토한 원문](https://github.com/virattt/dexter/blob/534f6be455523c5926eba72bdaf4f914555be5c9/src/evals/run.ts) · 534f6be45552 · MIT (README 표기).
- **원문 세부 검토** 평가기는 고정 층화 표본과 시드 표본을 별도의 명령으로 제공한다. 소수 예시에서 성공한 도구 실행을 전체 모의 판단 품질로 일반화할 수 없다. [확인 위치](https://github.com/virattt/dexter/blob/534f6be455523c5926eba72bdaf4f914555be5c9/src/evals/run.ts#L5)
- **확인한 방식:** 도구 호출을 구조화해 남기고 고른 평가 입력을 반복 실행.
- **기존 방식과 일치:** 필요한 요청·응답 근거만 가려 기록; 누락·오래된 입력은 검산에서 구분.
- **확인 위치:** [lib/krx-dispatch-provenance.js](../lib/krx-dispatch-provenance.js) · [test/krx-dispatch-provenance.test.js](../test/krx-dispatch-provenance.test.js)
- **가져오지 않은 것:** 별도 LICENSE 원문 미확인. 유료 도구나 원격 수집 제외.

## 7. stefan-jansen/machine-learning-for-trading

- [검토한 원문](https://github.com/stefan-jansen/machine-learning-for-trading/blob/9f1f645aef3c8c93cadb495246f9769556d31c66/16_strategy_simulation/README.md) · 9f1f645aef3c · MIT.
- **원문 세부 검토** 스프레드·슬리피지·시장충격을 별도 비용으로 다룬다. 국내 모의 엔진의 시가 체결량 한도와 2배 비용 실험은 서로 다른 가정이므로 함께 표시한다. [확인 위치](https://github.com/stefan-jansen/machine-learning-for-trading/blob/9f1f645aef3c8c93cadb495246f9769556d31c66/16_strategy_simulation/README.md#L185)
- **확인한 방식:** 같은 입력에서 체결 시각·비용·성과 계산을 따로 대조.
- **기존 방식과 일치:** 국내 모의 실행 시가·거래비용·공통 종가의 관측 범위를 검산.
- **확인 위치:** [public/krx-research.js](../public/krx-research.js) · [test/krx-research-execution-sector.test.js](../test/krx-research-execution-sector.test.js)
- **가져오지 않은 것:** 책·외부 데이터·브로커 연결 없음.

## 8. google-research/timesfm

- [검토한 원문](https://github.com/google-research/timesfm/blob/918df02c9d366b2145bc5876135fa2131d3ed2a6/README.md) · 918df02c9d36 · Apache-2.0 (코드).
- **원문 세부 검토** 2.5 이하와 3.0의 모델 가중치 조건이 다르다. 시계열 점추정이나 분위수 예측만으로 정수 주식 수량, 수수료, 거래세가 반영된 수익률이 나오지는 않는다. [확인 위치](https://github.com/google-research/timesfm/blob/918df02c9d366b2145bc5876135fa2131d3ed2a6/README.md#L63)
- **확인한 방식:** 시간 범위별 점추정과 분위수 예측을 지원.
- **연구 참고:** 외부 모델 없이 고정 기준선을 유지. 미래 실험은 예측 범위와 단순 기준을 고정.
- **확인 위치:** [public/krx-research.js](../public/krx-research.js)
- **가져오지 않은 것:** 3.0 자체 호스팅 가중치는 별도 비상업·비프로덕션 조건. 다운로드 제외.

## 9. roan-maverick/MIT-trader-skill

- [검토한 원문](https://github.com/roan-maverick/MIT-trader-skill/blob/44d1eccd513a32d509ef348116e75458dbd88e81/mit-trader/scripts/hunt.py) · 44d1eccd513a · MIT (코드).
- **원문 세부 검토** hunt.py는 후보 p값에 다중검정 보정을 적용한다. 여러 규칙 중 최고 결과만 택한 단일 샤프는 이 보정을 대체할 수 없다. [확인 위치](https://github.com/roan-maverick/MIT-trader-skill/blob/44d1eccd513a32d509ef348116e75458dbd88e81/mit-trader/scripts/hunt.py#L164)
- **확인한 방식:** 기간 분할과 다중 시도 보정, 비용 반영을 구분.
- **연구 참고:** 재사용한 평가 구간을 새 평가로 보지 않는 지침. 독립 통계 보정 적용 주장 없음.
- **확인 위치:** [docs/krx-strategy-research.md](../docs/krx-strategy-research.md)
- **가져오지 않은 것:** 강의 노트 CC BY-NC-SA 4.0 별도, 강의·스킬 미복제.

## 10. roan-maverick/tradingview-indicator-for-ai-agents

- [검토한 원문](https://github.com/roan-maverick/tradingview-indicator-for-ai-agents/blob/f1aa6ce185f943f1e825f638c10b1201ef0e1e0a/docs/PACKET_SCHEMA.md) · f1aa6ce185f9 · MIT.
- **원문 세부 검토** 마감된 캔들에서 패킷을 발행하고 결측값은 null로 표시한다. 신호 시각과 다음 체결 가능 시각을 구분할 때 참고할 수 있다. [확인 위치](https://github.com/roan-maverick/tradingview-indicator-for-ai-agents/blob/f1aa6ce185f943f1e825f638c10b1201ef0e1e0a/docs/PACKET_SCHEMA.md#L3)
- **확인한 방식:** 완료 봉 시간에 맞춰 신호를 기록하며 결측은 null.
- **기존 방식과 일치:** 완료된 봉과 판단 시각을 분리. 누락을 가격 또는 거래량 0으로 간주하지 않음.
- **확인 위치:** [public/comparison.js](../public/comparison.js) · [test/krx-comparison-execution.test.js](../test/krx-comparison-execution.test.js)
- **가져오지 않은 것:** TradingView 웹훅·매매 점수·시세 재배포 제외.

## 11. dgunning/edgartools

- [검토한 원문](https://github.com/dgunning/edgartools/blob/257213538fa3200b739a8fdc9a3e3c00f9d753dd/edgar/_filings.py) · 257213538fa3 · MIT.
- **원문 세부 검토** 미국 공시는 accession number·CIK·filing date로 필터링한다. 국내 연결은 OpenDART의 공시검색·접수번호에 맞추고 정정 공시의 당시 이용 가능 시각을 확인한다. [OpenDART 공시정보](https://opendart.fss.or.kr/guide/main.do?apiGrpCd=DS001) [확인 위치](https://github.com/dgunning/edgartools/blob/257213538fa3200b739a8fdc9a3e3c00f9d753dd/edgar/_filings.py#L64)
- **확인한 방식:** 미국 공시의 원본 접수번호와 발행인 식별자로 근거를 찾음.
- **원리만 참고:** 국내 공시 접수 식별자와 당시 알려진 시각을 분리. 정정 후 자료로 과거를 덮지 않음.
- **확인 위치:** [docs/krx-disclosures.md](../docs/krx-disclosures.md)
- **가져오지 않은 것:** 미국 공시 직접 연결 및 OpenDART 신규 호출 없음.

## 12. TA-Lib/ta-lib-python

- [검토한 원문](https://github.com/TA-Lib/ta-lib-python/blob/47f855c53b4174350a369e3bc4722f15a888ed29/tests/test_func.py) · 47f855c53b41 · BSD-2-Clause.
- **원문 세부 검토** 전체가 NaN인 입력과 일부 NaN인 입력을 따로 시험한다. 누락된 가격으로 신호나 일별 수익률을 채우면 샤프와 순위 검증까지 달라진다. [확인 위치](https://github.com/TA-Lib/ta-lib-python/blob/47f855c53b4174350a369e3bc4722f15a888ed29/tests/test_func.py#L49)
- **확인한 방식:** 선행 준비 기간과 결측 지표값을 별도 시험.
- **기존 방식과 일치:** 63일 가격 중 하나라도 없으면 신호에서 제외하며 없는 수익을 0으로 넣지 않음.
- **확인 위치:** [public/krx-research.js](../public/krx-research.js) · [test/krx-strategy-research.test.js](../test/krx-strategy-research.test.js)
- **가져오지 않은 것:** 래퍼 설치나 모든 기술 지표가 예측력을 가진다는 주장 제외.

## 13. roan-maverick/tradingview-mathematical-indicator

- [검토한 원문](https://github.com/roan-maverick/tradingview-mathematical-indicator/blob/8a537190d1e3ed9f59835ed5e6c7f6f87d1cb65d/docs/PACKET_SCHEMA.md) · 8a537190d1e3 · MIT.
- **원문 세부 검토** 조건부 주문 취소·진입·손익분기·종료를 서로 다른 이벤트로 정의한다. 차트의 신호와 실제 체결 영수증을 같은 건수로 세지 않는다. [확인 위치](https://github.com/roan-maverick/tradingview-mathematical-indicator/blob/8a537190d1e3ed9f59835ed5e6c7f6f87d1cb65d/docs/PACKET_SCHEMA.md#L13)
- **확인한 방식:** 확정 봉, 진입·종료·취소를 구분하되 거래비용은 계산하지 않는 패킷.
- **원리만 참고:** 체결·미체결·평가 누락을 별도 모의 상태로 남김.
- **확인 위치:** [public/comparison.js](../public/comparison.js) · [test/krx-comparison-execution.test.js](../test/krx-comparison-execution.test.js)
- **가져오지 않은 것:** 방향 신호와 비용 없는 예제 성과 미도입.

## 14. kernc/backtesting.py

- [검토한 원문](https://github.com/kernc/backtesting.py/blob/ca2e2611621e472542ba90f7243a1fa06a7d7108/backtesting/backtesting.py) · ca2e2611621e · AGPL-3.0.
- **원문 세부 검토** 일반 시장가 주문과 trade_on_close 옵션의 체결 시점이 다르다. 같은 종가에서 신호를 만들고 그 가격에 즉시 체결한 결과는 다음 시가 전략과 비교할 수 없다. [확인 위치](https://github.com/kernc/backtesting.py/blob/ca2e2611621e472542ba90f7243a1fa06a7d7108/backtesting/backtesting.py#L229)
- **확인한 방식:** 다음 시가·스프레드·수수료를 분리한 백테스트.
- **기존 방식과 일치:** KRX에는 기존 별도 체결량·부분체결·만료 기준을 유지하고 독립 산식으로 검산.
- **확인 위치:** [public/krx-paper-execution.js](../public/krx-paper-execution.js) · [test/krx-paper-replay.test.js](../test/krx-paper-replay.test.js)
- **가져오지 않은 것:** AGPL 구현 미복제. 단일 종목 결과를 포트폴리오 증거로 쓰지 않음.

## 15. stefan-jansen/alphalens-reloaded

- [검토한 원문](https://github.com/stefan-jansen/alphalens-reloaded/blob/60755d1cc7d9d36a4c70c8344cbdb168fe99df24/src/alphalens/performance.py) · 60755d1cc7d9 · Apache-2.0.
- **원문 세부 검토** 날짜별 팩터 값과 선행 수익률 사이 Spearman 상관을 계산한다. 기존 KRX 진단은 직전 종가 순위와 다음 시가→종가의 순위를 대조하며 누락·동률만 있는 구간을 보류한다. [확인 위치](https://github.com/stefan-jansen/alphalens-reloaded/blob/60755d1cc7d9d36a4c70c8344cbdb168fe99df24/src/alphalens/performance.py#L38)
- **확인한 방식:** 신호 순위와 이후 수익률의 날짜별 상관을 계좌 손익과 분리.
- **별도 진단:** 선행 신호와 다음 장 원시 시가→종가 순위를 사전에 맞추는 진단; 누락 시 보류. 날짜별 상관을 펼쳐보는 방법을 참고해 주간 중앙값, 양·음·0 회차와 보류 횟수도 따로 표시한다. 통계적 유의성이나 수익성을 뜻하지 않는다.
- **확인 위치:** [public/krx-research.js](../public/krx-research.js) · [검산 테스트](../test/krx-research-rank-ic.test.js)
- **가져오지 않은 것:** 미래 수익률 기반 이상치 제거·신호 자동 변경 제외.

## 16. ranaroussi/quantstats

- [검토한 원문](https://github.com/ranaroussi/quantstats/blob/d1a214fb906e76f974f45cdccf923b601c67a756/quantstats/stats.py) · d1a214fb906e · Apache-2.0.
- **원문 세부 검토** 샤프 분모는 표본 표준편차(ddof=1)다. 새 검산기는 최초 원금과 모든 공통 종가를 읽어 QuantStats의 샤프·최대낙폭과 대조한다. 결측이 하나라도 있는 기간은 검산을 보류한다. [확인 위치](https://github.com/ranaroussi/quantstats/blob/d1a214fb906e76f974f45cdccf923b601c67a756/quantstats/stats.py#L983)
- **확인한 방식:** 성과와 낙폭에 공통 관측과 시작 기준이 필요하고 일부 수익 변환은 결측을 유지.
- **모의 손익 검산:** 현재 두 장부의 공통 평가 시각과 실제 모의 결정만 손익에 반영.
- **확인 위치:** [public/performance-attribution.js](../public/performance-attribution.js) · [test/performance-attribution.test.js](../test/performance-attribution.test.js)
- **가져오지 않은 것:** 자료 누락=수익 0 또는 간격 무시 연율화 제외.

## 17. AI4Finance-Foundation/FinRL-Trading

- [검토한 원문](https://github.com/AI4Finance-Foundation/FinRL-Trading/blob/4409abe925c904e570be78ebfb5e77ac3491dff8/src/strategies/ml_strategy.py) · 4409abe925c9 · Apache-2.0.
- **원문 세부 검토** 종목·업종 비중 상한 뒤 남은 비중을 재배분하는 함수가 있다. 국내 현물 실험은 각 종목에 4% 또는 8%를 목표로 두고 남는 금액을 현금으로 남겨 비중 차이의 효과를 확인한다. [확인 위치](https://github.com/AI4Finance-Foundation/FinRL-Trading/blob/4409abe925c904e570be78ebfb5e77ac3491dff8/src/strategies/ml_strategy.py#L85)
- **확인한 방식:** FinRL-X가 목표 비중과 위험 검사를 분리.
- **기존 방식과 일치:** 종목·업종 합산 제약을 별도로 검사하고 미배분 잔액은 현금으로 둠.
- **확인 위치:** [public/krx-research.js](../public/krx-research.js) · [test/krx-claim-ledger.test.js](../test/krx-claim-ledger.test.js)
- **가져오지 않은 것:** 해외 종목·Alpaca·잔액 강제 배분 제외.

## 18. QuantConnect/mcp-server

- [검토한 원문](https://github.com/QuantConnect/mcp-server/blob/ddb05ab0b0c2e4d1f4f680e96e8cce28a7ab9abc/README.md) · ddb05ab0b0c2 · Apache-2.0.
- **원문 세부 검토** 원격 서버에 유료 에이전트 노드가 필요하다. 이번 자료 검토와 성과 검산에는 클라우드 노드, 프로젝트 생성, 모델 호출이 필요하지 않다. [확인 위치](https://github.com/QuantConnect/mcp-server/blob/ddb05ab0b0c2e4d1f4f680e96e8cce28a7ab9abc/README.md#L12)
- **확인한 방식:** 현재 원격 MCP는 유료 노드를 요구하며 읽기·쓰기·배포가 다른 작업.
- **연결 제외:** 자료실은 로컬 화면일 뿐이며 MCP 등록·실행 권한을 주지 않음.
- **확인 위치:** [public/office-research-stack.js](../public/office-research-stack.js) · [test/office-research-stack.test.js](../test/office-research-stack.test.js)
- **가져오지 않은 것:** 원격 서비스·호스티드 데이터·유료 사용 미도입.

## 19. hyperliquid-dex/hyperliquid-python-sdk

- [검토한 원문](https://github.com/hyperliquid-dex/hyperliquid-python-sdk/blob/8d8e554faf30b53be91deb69679aba4ee8cdf626/hyperliquid/exchange.py) · 8d8e554faf30 · MIT.
- **원문 세부 검토** order와 bulk_orders는 서명된 거래 동작이다. KRX 현물 관제의 이벤트 애니메이션이나 모의 실행을 위해 지갑 또는 주문 클라이언트를 초기화할 이유가 없다. [확인 위치](https://github.com/hyperliquid-dex/hyperliquid-python-sdk/blob/8d8e554faf30b53be91deb69679aba4ee8cdf626/hyperliquid/exchange.py#L140)
- **확인한 방식:** 가상자산 시장 조회와 서명된 주문을 나누는 SDK.
- **연결 제외:** 한국 현물 주식 운용 범위에 속하지 않아 조회·지갑·주문 모두 제외.
- **확인 위치:** [docs/krx-broker.md](../docs/krx-broker.md) · [lib/krx-broker.js](../lib/krx-broker.js)
- **가져오지 않은 것:** 상품 적격성에 종목 코드 모양만으로 확신하지 않음.

## 20. ib-api-reloaded/ib_async

- [검토한 원문](https://github.com/ib-api-reloaded/ib_async/blob/144674883fadc9215e567b01aa0962eb8c3017d1/tests/test_account_summary_subscription.py) · 144674883fad · BSD-2-Clause.
- **원문 세부 검토** 구독이 유지된 연결과 지워진 연결을 다르게 다루며 중복 요청을 관찰한다. 화면 전환과 회전 속도 변경은 로컬 표시 상태에만 영향을 준다. [확인 위치](https://github.com/ib-api-reloaded/ib_async/blob/144674883fadc9215e567b01aa0962eb8c3017d1/tests/test_account_summary_subscription.py#L58)
- **확인한 방식:** 연결 복구 시 유지된 구독과 상실된 구독을 구분하고 중복 요청을 막음.
- **기존 방식과 일치:** 발송 증거 후에는 재호출하지 않고 로컬 복구 또는 불명확으로 남김.
- **확인 위치:** [lib/krx-auto-recovery.js](../lib/krx-auto-recovery.js) · [test/krx-auto-recovery.test.js](../test/krx-auto-recovery.test.js)
- **가져오지 않은 것:** 브로커 미연결. 원격 정확히 한 번 전달을 보장하지 않음.

## 추가로 교차 확인한 일차 자료

- [OpenDART 공시검색 규격](https://engopendart.fss.or.kr/guide/detail.do?apiGrpCd=DE001&apiId=AE00001)에서 접수번호는 14자리, 접수일은 날짜 단위다. 날짜만으로 일중 시점을 아는 것으로 보지 않으며 정정·철회 기록으로 과거 입력을 덮지 않는다. [이용약관](https://opendart.fss.or.kr/intro/terms.do)의 허용 범위와 인증키 관리는 별개다. 새 데이터 연동 없음.
- [한국거래소 정보이용정책 8절](https://data.krx.co.kr/inc/datasale/Market%20Data%20Usage%20Polices_ko.pdf#page=8)은 실시간 자동 주문 생성과 일부 실시간 계량·포트폴리오 분석을 비조회형 이용으로 분류한다. 향후 시세 연동 전에 실제 공급계약의 사용·재배포 범위를 확인해야 한다. 미국 [CRSP 처리 정의](https://www.crsp.org/wp-content/uploads/guides/CRSP_Market_Indexes_Methodology_Guide_2024.pdf#page=45)는 상장폐지·정지 시 알려진 평가와 새로운 평가를 나누는 사례일 뿐, 한국장 규칙으로 옮기지 않았다.
- [Bailey 외, 백테스트 과최적화 연구](https://doi.org/10.21314/jcf.2016.322)를 참고해 시간순 표본 구간을 재사용해 뽑은 결과를 독립 검증으로 부르지 않는다. 이 작업은 CSCV, DSR, 원금 방어 또는 투자 성과를 검증하지 않는다.
- 타인을 위한 맞춤 투자판단이나 위임 운용을 영업으로 제공하는 경우 [자본시장법 제6조](https://www.law.go.kr/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1030473515)와 [제17조](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1032435917)의 정의·등록 규정을 별도로 검토해야 한다. 이 변경은 공개 또는 원격 실주문, 외부 계좌 운용을 추가하지 않았다.

## 수치 해석

같은 시각에 검증된 종가끼리 비교한다. **결정 반영 횟수**와 **관측 가능한 평가 횟수**는 같은 값이 아니다. 주식 가격 결측은 실제 현금의 수익률 0과 다르다. 통계 진단은 모의 체결이나 순수익이 아니며, 합성 테스트 통과는 실장 운영이나 실익의 증거가 아니다.

- 합성 회귀 예시: 모의 적용 결정 4회, 공통 평가 3회라도 마지막 공통 종가가 있으면 101,184원과 100,000원의 차이인 1,184원을 표시한다. 마지막 종가를 빼면 차이를 표시하지 않는다. 실제 손익이 아니다.
- 주간 순위 진단은 거래일의 첫 연구 회차마다 직전 세션에서 확정한 적격군을 사용한다. 비교 대상은 다음 세션 원시 시가 대비 종가 변화로, 매매비용·배당·체결을 반영하지 않는다. 준비 기간 부족으로 점수를 낼 수 없는 수, 이후 관측이 빠진 수와 사유를 함께 표시한다.

## 2026년 12월 추가 조사

최근 논문 두 갈래(국내 거래량 급증일의 투자자별 수급, LLM 학습 기간 기억 편향)를 연구용 검산 도구로 옮겼습니다. 근거와 한계는 [krx-flow-events.md](krx-flow-events.md)에 있습니다.
