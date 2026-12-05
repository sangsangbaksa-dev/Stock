# 한국장 모의 운용을 위한 에이전트·재현 코드 비교

2026년 12월 6일 KST 소스 검토. [매매 도구 13개 비교](krx-automation-benchmarks.md)와 별도로, 오픈소스 구현에서 **보유 전 종목 점검, 역할별 인계, 재현 가능한 모의 체결**에 쓸 수 있는 설계를 골랐다. 영상의 수익률·레버리지 주장, 저장소 예제 수익률, 미국 데이터·증권사 연결은 적용하지 않는다. 한국 주식 모의 운용의 기존 파생상품 금지, 검토권·구독 사용량, 시세 사용 권한, 현금 및 비중 제한은 그대로다. 아래는 동작 비교이며 코드를 가져오거나 의존성을 추가하지 않았다.

## 소스와 반영 판단

| 프로젝트 · 라이선스 | 코드에서 확인한 설계 | Market Desk에서의 선택 |
|---|---|---|
| **TradingAgents v0.5.2** · [Apache-2.0](https://github.com/TauricResearch/TradingAgents/blob/5eb50854dad299381861632aa34014448b4260fc/LICENSE) | [분석 노드를 병렬 시작한 후 모든 결과를 다음 역할의 선행 조건으로 둔다.](https://github.com/TauricResearch/TradingAgents/blob/5eb50854dad299381861632aa34014448b4260fc/tradingagents/graph/setup.py#L151-L179) | 누락된 보유 자료와 일반 검토 보류 이유를 표시한다. 확인된 긴급 로컬 신호는 남긴다. |
| **AI Hedge Fund** · [MIT](https://github.com/virattt/ai-hedge-fund/blob/5c553b5222044f6a5527bd377b4104c50ee0ad28/LICENSE) | [마감 후 판단과 이후 실행을 분리한다.](https://github.com/virattt/ai-hedge-fund/blob/5c553b5222044f6a5527bd377b4104c50ee0ad28/hedge_fund/pipeline/stages.py#L1-L9) | 모의판단 시각과 모의체결 가능 시각을 따로 보관한다. |
| **FinRobot** · [Apache-2.0](https://github.com/AI4Finance-Foundation/FinRobot/blob/6950e9a712ec76f382b7bc34c017077a742b6fad/LICENSE) | [공식 설계는 결정론적 수치 계산과 모델의 해석·설명을 구분한다.](https://github.com/AI4Finance-Foundation/FinRobot/blob/6950e9a712ec76f382b7bc34c017077a742b6fad/README.md#L60-L72) | 손실 기여도는 모델 밖에서 계산하고 모델은 근거를 설명한다. |
| **ContestTrade** · [Apache-2.0](https://github.com/FinStep-AI/ContestTrade/blob/22432f9bbba5f1d6862d3b6b5508d4d882b40b94/LICENSE) | [자료 팀이 요인을 생성하고 연구 팀은 별도로 복수 제안을 만든다.](https://github.com/FinStep-AI/ContestTrade/blob/22432f9bbba5f1d6862d3b6b5508d4d882b40b94/README_en.md#L29-L40) | 같은 공시에서 나온 여러 의견은 한 원출처로 센다. |
| **FinMem** · [MIT](https://github.com/pipiku915/FinMem-LLM-StockTrading/blob/be814aa47970de9bf2fdd6a1d5a60ae5cf361b46/LICENSE) | [역할 프로필, 계층형 기억, 판단을 구분한다.](https://github.com/pipiku915/FinMem-LLM-StockTrading/blob/be814aa47970de9bf2fdd6a1d5a60ae5cf361b46/README.md#L36-L42) | 활성 가설과 무효화 조건·시각·만료만 다음 회차로 전달한다. |
| **Qlib** · [MIT](https://github.com/microsoft/qlib/blob/54355232463878d2eebb91fe0ee5fa7fa1f5976c/LICENSE) | [파생 기록을 만들기 전 선행 기록에 필요한 파일을 검사한다.](https://github.com/microsoft/qlib/blob/54355232463878d2eebb91fe0ee5fa7fa1f5976c/qlib/workflow/record_temp.py#L127-L166) | 시세 파일만 있으면 검토나 검산 완료로 기록하지 않는다. |
| **RD-Agent** · [MIT](https://github.com/microsoft/RD-Agent/blob/484776c211e4fbbeef03e0ec00d6bbee7362a4f4/LICENSE) | [학습·검증·평가 기간을 시간순 구간으로 설정한다.](https://github.com/microsoft/RD-Agent/blob/484776c211e4fbbeef03e0ec00d6bbee7362a4f4/docs/installation_and_configuration.rst#L286-L313) | 설정 선택에 사후 평가 구간을 섞지 않는다. |
| **QuantConnect LEAN** · [Apache-2.0](https://github.com/QuantConnect/Lean/blob/5871a1d2832b2e604d65060abce3ecd5d9a14c6a/LICENSE) | [오래된 시세를 가격 시점에 따라 보류하거나 경고하며, 적격 체결은 전량을 가정한다.](https://github.com/QuantConnect/Lean/blob/5871a1d2832b2e604d65060abce3ecd5d9a14c6a/Common/Orders/Fills/EquityFillModel.cs#L160-L178) | 판단 후 실제로 체결 가능한 모의 입력만 받는다. 경고 후 체결과 전량 체결 가정은 채택하지 않는다. |
| **FinRL** · [MIT](https://github.com/AI4Finance-Foundation/FinRL/blob/d08e638dc7cafd374a631d48573ad354b37687ad/LICENSE) | [매수 비용은 필요 현금에 더하고 매도 비용은 수령액에서 뺀다.](https://github.com/AI4Finance-Foundation/FinRL/blob/d08e638dc7cafd374a631d48573ad354b37687ad/finrl/meta/env_stock_trading/env_stocktrading.py#L118-L205) | 매수·매도 비용을 모의 현금과 대조한다. 기본 요율은 가져오지 않는다. |
| **Zipline Reloaded** · [Apache-2.0](https://github.com/stefan-jansen/zipline-reloaded/blob/bdf356fa8af4673a87fa9544d5e2040d826b78d8/LICENSE) | [여러 요청의 체결량을 봉 전체 거래량을 기준으로 합산 제한한다.](https://github.com/stefan-jansen/zipline-reloaded/blob/bdf356fa8af4673a87fa9544d5e2040d826b78d8/src/zipline/finance/slippage.py#L238-L335) | 종목·봉별 공유 한도로 부분 체결을 제한하고 자료가 없으면 체결로 인정하지 않는다. |
| **LangGraph** · [MIT](https://github.com/langchain-ai/langgraph/blob/1947e3b58703d9a1f62db6a29af3376c44ad0c25/libs/checkpoint/LICENSE) | [체크포인트는 버전, 이전 상태, 저장 대기 결과를 구분한다.](https://github.com/langchain-ai/langgraph/blob/1947e3b58703d9a1f62db6a29af3376c44ad0c25/libs/checkpoint/langgraph/checkpoint/base/__init__.py#L94-L149) | 같은 회차의 확인된 단계만 재개하고 관찰 표시는 복구 증거로 쓰지 않는다. |
| **vectorbt** · [Apache-2.0 + Commons Clause](https://github.com/polakowo/vectorbt/blob/16eae937db92ce990db544af5ac9434b1b1f4226/LICENSE.md) | [진입·청산·보유를 다른 방식으로 집계하며 열린 기록과 닫힌 기록을 구분한다.](https://github.com/polakowo/vectorbt/blob/16eae937db92ce990db544af5ac9434b1b1f4226/vectorbt/portfolio/trades.py#L4-L56) | 구분 방식만 참고한다. 코드는 가져오지 않는다. |

TradingAgents는 역할별 [라운드 제한](https://github.com/TauricResearch/TradingAgents/blob/5eb50854dad299381861632aa34014448b4260fc/tradingagents/graph/conditional_logic.py#L12-L36)과 [출력 형식](https://github.com/TauricResearch/TradingAgents/blob/5eb50854dad299381861632aa34014448b4260fc/tradingagents/agents/schemas.py#L95-L120)도 구분한다. 한국장에는 역할과 상한이 명시된다는 원칙만 쓰고, 상류의 라운드 횟수나 문자열로 다음 역할을 고르는 방식은 사용하지 않는다.

## 현재 코드에서 확인한 출발점

- [보유 점검](../public/krx-sweep.js)은 설정된 보유 종목과 시세 목록을 대조한다. 전체 점검이 실패하면 일반·긴급 모델 후보를 모두 비운다. [로컬 규칙](../lib/krx-fallback.js)은 별도로 검증된 긴급 신호와 미확인 보유를 기록한다. **이미 있는 차단과 로컬 경보를 보존**하고, 부족한 종목의 이유·일반 차단·긴급 로컬 경보를 서로 다른 상태로 보여준다.
- [예약 관찰](../lib/krx-auto.js)은 실제 발송에 사용할 모델과 일부 응답 추적을 기록한다. [심층 검토](krx-agent-review.md), 로컬 검산, 모의 원장 반영은 별개다. 관찰 기록 또는 캐릭터의 움직임을 토론·배심·판정·원장 반영으로 확대 해석하지 않는다.
- [모의 체결 원천 검증](../lib/krx-paper-week-execution-proof.js)과 [모의 재현](../lib/krx-paper-replay.js)은 각기 다른 역할을 맡는다. 일일 관측만 있는 결과를 체결 검증으로 올리지 않는다. 한국장 거래일, 완료 봉, 보유 종목, 검토권 및 비용 입력을 같은 기준 시점에 묶는다.

## 채택 우선순위와 재현 기준

1. **전체 준비 자료가 모여야 일반 검토:** 보유 10종목 중 9종목 정상, 1종목 일봉 부족, 정상 종목 하나 급락이라는 합성 사례를 고정한다. 일반 후보와 비중 변경은 열지 않는다. 긴급 검증 신호와 미확인 종목은 로컬에서 각각 보여준다. 10/10은 사전 조건을 채웠을 뿐이며 적격 종목, 검토권, 예산 등의 검사를 통과했다는 뜻은 아니다. 전액 현금과 보유 미입력도 구별한다.
2. **인계는 동일 원본으로 확인:** 시간대가 같더라도 다른 원본·회차·검토권에 속한 결과를 섞지 않는다. 검토 계획, 호출이 확인된 역할, 로컬 검산, 원장 반영은 독립 상태다. 중간 기록이 없거나 서로 맞지 않으면 미확인으로 남기며, 재시작이 같은 호출이나 원장 반영을 반복하게 해서는 안 된다.
3. **증거의 독립성과 시간 순서:** 같은 공시의 재배포 또는 그 공시를 인용한 두 의견을 독립 공시로 세지 않는다. 나중 공시·시세는 당시 판단에 넣지 않는다. 체결 가능 수량이 없거나 검토권이 만료된 다음 거래일에는 체결하지 않는다. 재현용 가격·비용·정지 자료가 비면 미검증으로 표시한다. 합성 시험 통과는 실제 5거래일 가동 또는 수익 검증과 다르다.

### 고정 입력 검증 예시

- 판단 시각의 직전·정각·직후에 자료가 내부에 도착한 경우를 갈라 검증한다. 게시 자체가 빨랐더라도 판단 후 도착한 자료는 제외한다. 모의체결은 판단 이후 체결 가능 시점만 쓴다.
- 금요일 체결량 0과 금요일 자료 없음 모두 사전에 정한 동일한 만료 이후 월요일에 체결하지 않는다. 모의 허용량 10주에 7주 요청이 두 건이면 7주와 3주까지만 인정한다.
- 동일한 모델·역할·시각의 두 시도 중 하나에만 검산 기록이 있으면, 불변 회차 식별자가 일치하는 쪽에만 붙인다.

## 적용하지 않는 것

외부 프롬프트·소스·데이터 복사, 모델 별칭 자동 변경, 새로운 유료 호출, 과거 결과로 전략을 자동 선택하는 절차, 국내 외 상품, 레버리지·파생상품, 실제 주문 제출은 범위 밖이다. 라이선스 열은 읽은 프로젝트의 배포 조건을 식별하기 위한 것이며 국내 시세의 재배포·이용 권리를 뜻하지 않는다.

## Market Desk 회귀 테스트에 대응시키기

| 확인 항목 | 이미 보장하는 것 | 추가로 검증할 것 |
|---|---|---|
| 보유 확인과 긴급 로컬 신호 | `test/krx-sweep.test.js`와 `test/krx-fallback.test.js`는 누락 종목으로 두 모델 경로가 닫히고 검증된 긴급 사실이 규칙 보고에 남는지 검사한다. | 전체 규칙 파일을 가져왔을 때 9/10, 본문에도 없는 종목의 누락 사유, 확인된 긴급 사실이 각각 표시되어야 한다. 시세 시각만 있는 미검증 긴급 후보를 확인된 사실로 표시하지 않는다. |
| 요청과 검산의 분리 | `test/krx-dispatch-provenance.test.js`와 `test/flow-observation.test.js`는 로컬 요청 이름·해시·파일상 응답을 별도 표시하고, 지시·자유형 메모로 실행 단계를 활성화하지 못하게 한다. | 회차 시각이나 종목만으로는 서로 다른 기록을 연결하지 않는다. 관찰 응답·심층 검토·검산·원장 저장은 각각 입증 범위가 다르다. |
| 재시작, 체결, 사후감사 | `test/krx-scheduler-retry-provenance.test.js`, `test/krx-paper-replay.test.js`, `test/krx-audit-evidence.test.js`는 허용 재시도, 모의체결 시간과 자료, 판단 직후와 익일 평가의 분리를 검사한다. | 화면 파일을 새 증거로 착각하지 않도록 한다. 새 형식이 추가된다면 예전 기록도 열리되, 확인 정보가 없는 부분을 채운 것처럼 보이지 않아야 한다. |

회귀 시험은 합성 자료로 재현한다. 자동화가 브로커를 연결했거나 해당 에이전트가 실제 계정에서 일했다는 증명으로 쓰지 않는다.
