# 처음 받은 20개 저장소: 실제 반영 범위

기준: Market Desk `7f6d353` (2026-12-09). 원문 파일·고정 커밋·라이선스는 [원본 대조표](market-desk-research-sources.md)에 있다. 아래는 **현재 저장소에서 확인 가능한 것**만 정리한 표다. 유사한 기능이 있다는 것이 외부 엔진을 설치했다는 뜻은 아니다. 여기서 **구현**은 외부 절차를 국내 모의 연구용으로 독립 구현한 경우, **대응**은 기존 구현이 검증하려는 문제와 겹치는 경우, **제외**는 그 도구의 실행·연동을 넣지 않은 경우다. 행마다 한 가지 대표 상태를 부여했다.

| # | 원본 | 상태 | 데스크에서 확인할 것 / 의도적으로 가져오지 않은 것 |
|---|---|---|---|
| 1 | TradingAgents | 대응 | [경로와 역할](../lib/krx-agent-review.js)·[시험](../test/krx-agent-review.test.js). 후보 선별, 일반 토론과 긴급 검토를 구분한다. 실행 계획은 모델이 호출됐다는 증거가 아니다. |
| 2 | ai-hedge-fund | 구현 | [손익 기여](../public/performance-attribution.js)·[영수증 대조](../test/performance-attribution.test.js). 같은 시각의 기준 장부와 모의 판단 장부만 비교한다. 원본의 해시체인 원장 전체를 이식하지 않았다. |
| 3 | Vibe-Trading | 대응 | [선별·시간순 평가](../public/krx-research.js)·[동조건 비교](../test/krx-research-pair.test.js). 같은 평가 기간에서 수정한 전략은 새 시험이 아니다. 모든 연구를 위한 재사용 불가능한 최종 보류 구간은 입증되지 않았다. |
| 4 | ai-trading-strategy-agents | 구현 | [과최적화 검사](../public/krx-quant-stats.js)·[시험](../test/krx-quant-stats.test.js). 선언된 탐색 횟수에 따른 보정 샤프(DSR), 순열 및 다중검정 보정을 검사한다. 원본 설정의 합격 문턱이나 초과수익을 국내 기준으로 쓰지 않는다. |
| 5 | FinRobot | 대응 | [판정 근거 검산](../lib/krx-manual-proof.js)·[시험](../test/krx-manual-proof.test.js). 모델 서술만으로 비중 변경 증거가 되지 않는다. 외부 뉴스 검색기와 UI를 포함하지 않았다. |
| 6 | dexter | 대응 | [모델 발송 근거](../lib/krx-dispatch-provenance.js)·[시험](../test/krx-dispatch-provenance.test.js). 확인된 입력 범위와 시각을 대조한다. 외부 연구 에이전트 및 유료 도구 미연결; 고정본의 별도 LICENSE는 기존 조사에서 확인되지 않았다. |
| 7 | machine-learning-for-trading | 대응 | [국내 모의 실행](../public/krx-research.js)·[시가·체결·업종 시험](../test/krx-research-execution-sector.test.js). 시가 거래량에 따른 체결 가능성과 비용 스트레스를 구분한다. 원본 엔진 전체와의 대조가 아니다. |
| 8 | TimesFM | 제외 | [국내 고정 기준선](../public/krx-research.js)만 사용한다. 원본 예측기·가중치 설치 없음. 코드 라이선스가 모든 버전의 가중치 사용 권한을 보장하지 않는다. |
| 9 | MIT-trader-skill | 구현 | [다중 탐색·팩터 진단 시험](../test/krx-quant-stats.test.js). 탐색 결과의 종료일이 확인 구간을 침범하지 않게 한다. [기존 원본 검토](market-desk-research-sources.md)의 스킬·강의 노트는 복사하지 않았고, 외부 스크립트의 성과도 사용하지 않았다. |
| 10 | TradingView AI Agent Lens | 대응 | [완료 봉과 모의 체결](../public/comparison.js)·[시험](../test/krx-comparison-execution.test.js). 봉 마감 신호는 체결이 아니다. 웹훅·TradingView 시세 공급 미연결. |
| 11 | edgartools | 구현 | [국내 공시 이벤트 연구](../lib/krx-news-study.js)·[시험](../test/krx-news-study.test.js). OpenDART 접수번호와 최초 관측일을 기준으로 이후 1·5·20거래일을 관측하며 정정·중복은 분리한다. 미국 SEC 피드나 실시간 뉴스 감성 분석이 아니다. |
| 12 | TA-Lib Python | 대응 | [행·시세 유효성](../public/krx-research.js)·[시험](../test/krx-strategy-research.test.js). 준비 기간의 가격이 부족하면 신호를 계산하지 않는다. TA-Lib 설치나 지표 일괄 최적화 없음. |
| 13 | TradingView Mathematical Indicator | 대응 | [모의 주문·체결 비교](../public/comparison.js)·[시험](../test/krx-comparison-execution.test.js). 신호·실행 가능 수량·미체결을 분리한다. Pine 패킷과 원문 방향 점수는 가져오지 않았다. |
| 14 | backtesting.py | 대응 | [국내 모의 체결 엔진](../public/krx-paper-execution.js)·[재생 시험](../test/krx-paper-replay.test.js). 다음 시가, 비용, 거래량 제한과 만료를 시험한다. AGPL 엔진을 복제하거나 호출하지 않는다. |
| 15 | alphalens-reloaded | 구현 | [팩터 진단](../public/krx-factor-check.js)·[경계 시험](../test/krx-quant-stats.test.js). 1·5·20거래일 순위 IC와 5분위 평균을 비교한다. 전체 5분위 평균은 공통 날짜에서만, 양끝 차이는 양끝 자료가 있는 날만 계산한다. 사후 수익률로 이상치를 잘라내지 않는다. |
| 16 | QuantStats | 구현 | [결정론적 지표](../public/krx-quant-stats.js)·[고정 수치 시험](../test/krx-quant-stats.test.js)·[외부 대조 도구](../tools/research/check_quantstats.py). 외부 도구는 8개 장부·공통 날짜를 검사한 뒤 샤프와 최대낙폭을 대조한다. 빈 장부 통과 문제는 [형식 시험](../tools/research/test_check_quantstats.py)이 방지한다. 모든 지표의 라이브러리 간 동등성을 주장하지 않는다. |
| 17 | FinRL-Trading (게시물: FinRL-X) | 대응 | [잔여 현금·업종 제약](../public/krx-research.js)·[시험](../test/krx-research-execution-sector.test.js). 배분하지 못한 금액은 현금으로 둔다. 강화학습·해외 브로커·잔액 강제배분 없음. |
| 18 | QuantConnect MCP | 제외 | [자료 목록](../public/office-research-stack.js)·[목록 검증](../test/office-research-stack.test.js)에서 참고만 한다. 원격 유료 노드 설정, 외부 데이터와 배포 권한 없음. |
| 19 | Hyperliquid Python SDK | 제외 | [국내 읽기 전용 경계](../test/krx-broker.test.js). 한국 현물 연구 범위가 아니므로 가상자산·무기한 선물·지갑 서명·실주문 클라이언트를 연결하지 않았다. |
| 20 | ib_async | 대응 | [중단 복구](../lib/krx-auto-recovery.js)·[재호출 방지 시험](../test/krx-auto-recovery.test.js). 기존 발송이나 발송 여부 불명확이면 모델을 다시 호출하지 않는다. 브로커 접속이나 원격 전달의 정확히 한 번 보장이 아니다. |

**집계:** 독립 구현 6개, 기존 구현 대응 11개, 실행 제외 3개. **20개 외부 패키지를 설치한 것은 아니다.** 이 문서의 범위는 처음 제출된 20행이며 이후의 7개 양자·퀀트 자료, 개별 게시물, 논문을 이 숫자에 섞지 않았다.

**추가 검증이 필요한 부분:** [종목별 관측창 시험](../test/krx-ticker-window-coverage.test.js)은 파일에 존재하는 종목의 공통 평가일을 최대 100개까지 센다. 한국 주식 전체의 실제 체결 100번, 또는 서로 독립인 100번의 표본 밖 시험을 뜻하지 않는다. [겹치는 판단 시점 시험](../test/decision-edge-blocks.test.js)은 같은 시장 기간의 여러 종목이 증거 수를 부풀리는 것을 막지만, 시간 구간 간 경제적 독립성까지 입증하지 않는다. 원래 데이터의 이용 권한, 시점별 편입 종목, 거래비용, 위험 제외 사유를 확보한 새 기간 검증 전에는 어느 행도 국내 계좌의 수익 근거가 될 수 없다.
