# 주식 자동화 도구 비교와 Market Desk 반영안

확인일: 2026년 12월 5일(한국시간). 13개 제품·엔진의 공식 문서를 비교했다. 앞의 11개는 자동 신호, 주문 연동 또는 자동 실행을 다루고, vectorbt와 Zipline Reloaded는 리서치·재현에 참고한 별도 엔진이다. 어떤 제품의 한국장·계정·브로커별 가용성, 비용 또는 실전 성과도 인증하지 않았다. 연동·계정 생성·실주문 없이 문서로 조사했다.

## 13개 비교: 가져올 기능과 적용 방법

| 도구 | 공식 문서에서 확인한 기능 | Market Desk 적용 방식 |
|---|---|---|
| 1. **QuantConnect LEAN** | 주문별 이벤트와 로그를 별도로 조회하고, 체결·결과의 상세 내역을 펼쳐 볼 수 있다. [공식 결과 화면 문서](https://www.quantconnect.com/docs/v2/cloud-platform/live-trading/results) | 3D 애니메이션과 실행 기록을 분리한다. 기록에서 관측한 사실을 확인하게 하고 캐릭터의 움직임을 실행 증거로 쓰지 않는다. |
| 2. **TradingView Pine Strategies** | 브로커 에뮬레이터로 전략을 시험한다. 전략 알림은 에뮬레이터 이벤트에 반응하고, Pine 자체에서 통합 브로커로 주문을 내는 기능과는 다르다. [전략 FAQ](https://www.tradingview.com/pine-script-docs/faq/strategies/) · [전략 알림](https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/) | 데모·모의 판단·실주문을 같은 말로 부르지 않는다. 이벤트 패널에 출처와 시각을 표시하고 데모를 고정 표시로 구분한다. |
| 3. **Alpaca Trading / Paper** | 모의 실행과 실운영 접속을 분리한다. 스트림에서 종류별 상태를 전달하고, 거래소 대기 순서·시장 충격 등은 모의 결과가 재현하지 않는다고 밝힌다. [모의 거래](https://docs.alpaca.markets/us/docs/paper-trading) · [스트리밍](https://docs.alpaca.markets/us/docs/websocket-streaming) | 로컬 Claude 이벤트와 데모를 서로 다른 소스로 취급한다. 실제 연결이 끊기면 마지막 기록을 남기고 데모를 자동 재생해 대체하지 않는다. |
| 4. **Interactive Brokers TWS / Paper Trading** | 모의 계정에서 전략·주문 형식을 시험할 수 있지만, 시뮬레이터의 주문·체결에는 실제 거래와 다른 제한이 있다. [Paper Trading Account](https://ibkrcampus.com/campus/glossary-terms/paper-trading-account/) | 화면 상단의 실행 환경 표시로 검증 범위를 밝힌다. 합성 이벤트로 구독 연결이나 실제 거래를 입증할 수 없다. |
| 5. **TradeStation** | TradeManager에 전략 생성 주문을 별도로 표시하고 전략 활성화 설정과 주문 확인을 구분한다. [Strategy Orders](https://help.tradestation.com/10_00/eng/tradestationhelp/tm/tm_strategy_orders.htm) · [실행 설정](https://help.tradestation.com/10_00/eng/tradestationhelp/automated_execution/enable_auto_execution_strategy.htm) | 검토 생성, 로컬 검산, 운영자 확인이 필요한 모의 비중 확대를 구분한다. 오피스에서는 운영자의 확인 범위를 바꾸지 않는다. |
| 6. **MetaTrader 5** | 거래소 상품을 지원하고 전략 테스터의 일부 기간을 별도 전진 검증에 쓸 수 있다. [거래소 지원](https://www.metatrader5.com/en/stocks-ecns) · [전략 테스터](https://www.metatrader5.com/en/terminal/help/algotrading/testing) | 검증 기간과 입력 출처를 표시한다. 합성 5거래일과 실제로 경과한 5거래일을 동일하게 표시하지 않는다. |
| 7. **AmiBroker** | 전체 포트폴리오 자본과 포지션 제약을 고려하는 백테스트를 제공한다. 별도 자동매매 인터페이스도 공식 문서에 설명한다. [포트폴리오 백테스트](https://www.amibroker.com/guide/h_portfolio.html) · [자동매매 인터페이스](https://www.amibroker.com/at/) | 에이전트 한 명의 의견과 비용·현금·업종·종목 제한 검사를 분리한다. 아이디어가 나왔다고 자동으로 원장에 넣지 않는다. |
| 8. **MultiCharts** | Order and Position Tracker에서 전략 포지션과 브로커 계좌 정보를 구별한다. 일부 업데이트는 비동기로 도착한다. [Order and Position Tracker](https://www.multicharts.com/trading-software/index.php?title=Order_and_Position_Tracker) | 모의 판단과 잔고·체결을 합치지 않는다. 인계가 관측된 경우만 표현하고 역할별 시작·종료가 불분명하면 미확인으로 남긴다. |
| 9. **WealthLab** | Strategy Monitor가 신호를 추적하고 별도 브로커 어댑터가 신호의 주문 준비나 제출을 맡는다. [공식 확장 문서](https://www.wealth-lab.com/Support/ExtensionApi) | 30분 예약 관찰과 별도 심층 검토를 분리한다. 오피스는 역할 상태를 보여주되 검토 실행·주문 버튼은 갖지 않는다. |
| 10. **ProRealTime ProOrder / ProBacktest** | 자동 시스템을 백테스트한 뒤 실제 실행은 별도로 켠다. 시스템을 중지했을 때 포지션·주문을 어떻게 다룰지도 설정한다. [ProOrder 소개](https://www.prorealtime.com/en/auto-trading) · [시스템 준비와 중지](https://www.prorealtime.com/en/create-a-trading-system) | 화면 연결 해제, 에이전트 종료, 스케줄 중지, 판정 변경을 각각 구분한다. 화면이 닫혔다고 포지션이 바뀌지 않는다. |
| 11. **Backtrader** | 백테스트에서 슬리피지를 설정하고 주문 접수·완료를 구분한다. 실시간 커넥터 문서도 있으나 여기서는 개념만 참고했다. [주문 상태](https://www.backtrader.com/docu/order/) · [슬리피지](https://www.backtrader.com/docu/slippage/slippage/) · [실시간 커넥터](https://www.backtrader.com/docu/live/ib/ib/) | 기존 비용·시세·검산을 보존한다. 로컬 실행의 시작·진행·완료·실패를 따로 표현하고 완료를 이익이나 체결 신호로 쓰지 않는다. |
| 12. **vectorbt** *(리서치)* | 포트폴리오의 주문과 로그를 분리된 기록으로 제공한다. [Orders](https://vectorbt.dev/api/portfolio/orders/) · [Logs](https://vectorbt.dev/api/portfolio/logs/) | 표시할 이벤트만 고정 형식으로 수집한다. 프롬프트, 도구 입력·출력, 계좌·경로 원문은 화면에 넣지 않는다. |
| 13. **Zipline Reloaded** *(리서치)* | 적재 시각을 기준으로 데이터 버전을 지정할 수 있고 거래일 달력을 별도로 선택한다. [Data Bundles](https://zipline.ml4trading.io/bundles.html) · [Trading Calendars](https://zipline.ml4trading.io/trading-calendars.html) | 발생 시각·표시 시각·데이터 최신성을 구별한다. 과거 기록이나 지연된 시세를 지금 발생한 일처럼 보이지 않는다. |

## 결합한 운영 흐름

1. **입력과 검토:** 기존 한국장 점검의 시세·공시·사용량·검토권 검증은 기존 터미널 경로에 둔다. 3D 사무실은 시세나 판단을 새로 만드는 엔진이 아니라 읽기 전용 관측 화면이다.
2. **이벤트와 원장:** [Claude Code의 공식 훅 이벤트](https://code.claude.com/docs/en/hooks)에서 허용한 역할·시각·종류만 표시한다. 도구를 실행한 사실과 도구 입력·출력, 프롬프트, 증권사 자료, 자격 증명 등 원문을 구별한다.
3. **3D와 타임라인:** 작업·이동·소통 연출을 이벤트에 연결한다. 로컬 Claude 이벤트, 데모, 수신 중단을 눈에 띄게 구별한다. 소통 연출은 관측된 인계를 표시하며 대화 전문이 아니다. 허용 신호가 없으면 실시간 업무처럼 보이지 않는다.
4. **검산과 결과:** 에이전트가 끝났다는 신호는 투자 판단, 검산 통과, 모의 원장 반영과 각각 다르다. 역할·모델과 중단 조건은 [심층 검토 지침](krx-agent-review.md), 모의 기간과 검증은 [5거래일 모의 검증](krx-paper-week.md)을 따른다. 오피스가 새 검토권이나 호출 한도를 주지 않는다.

## 구현 상태와 검증 범위

- **기존 기능:** 한국장 점검·검토권·모델 한도, 로컬 검산, 모의 원장과 합성 5거래일 검증. 모의 비중 판단은 실제 증권사 주문과 분리되어 있다.
- **이번 3D 작업의 검수 기준:** 로컬 이벤트와 데모가 자동으로 뒤섞이지 않는다. 수신이 중단되면 캐릭터가 여전히 실제 업무 중이라고 표시하지 않는다. 인계 표시는 이벤트 시각을 함께 제공한다. 민감한 원문 없이 화면·오류·기록이 동작한다. 로컬에서 Claude Code 구독 세션을 열고 훅을 적용해야 실제 이벤트를 볼 수 있으며, 공개 사이트가 PC 세션을 알아서 읽지는 않는다.
- **미포함:** 비교 도구의 전략 소스 복제, 외부 브로커·시세 API 연결, 실주문, Claude API 키 사용, 별도 유료 호출, 대화 전문 열람은 포함하지 않는다. 별도 브로커·시세원 자동화를 추가할 때에는 시장 데이터 계약과 증권사의 지원·허가 범위를 공식적으로 확인해야 한다.
