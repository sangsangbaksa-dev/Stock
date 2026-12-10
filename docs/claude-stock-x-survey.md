# X 'claude stock' 사례 조사와 반영 (2026-12-09)

X에서 "claude stock"으로 돌던 글을 모아, 이 데스크의 수익(비용 차감 후)에 도움이 되는 기능만 골랐다.
X 본문은 크롤러를 막아 검색 요약과 글이 연결한 공개 자료(리포·gist·카탈로그)로 내용을 확인했다.
코드나 이름은 가져오지 않았고, 발상만 모의 장부에 맞게 새로 구현했다.

## 살펴본 사례

| 사례 | 핵심 기능 | 판단 |
| --- | --- | --- |
| IBKR + Claude 6개 프롬프트 (gist ahvin2020) | 계좌 X-ray: 보유별 손익 막대, 집중 위험 신호등, 행동 카드 3~5개 / 매일 브리핑 'act today' | **반영** → 포트폴리오 X-ray |
| Claude Trading Skills (tradermonty, X @chatgptricks 소개) | Drawdown Circuit Breaker(거래 허용·쿨다운·중지), Exposure Coach, Signal Postmortem, Pre-Trade Gate | **반영** → 낙폭 차단기. Pre-Trade Gate·Postmortem은 kr:validate·kr:audit에 이미 있음 |
| ai-trading-claude (zubair-trabzada) | 5개 에이전트 병렬, 0~100 Trade Score(가중 합) | 보류. 근거 없는 가중 점수는 검산 규칙(비용 문턱·독립 근거)과 충돌 |
| TradingAgents 바이럴 글 (X @milesdeutscher) | 애널리스트 팀 토론 | 이미 반영(일반 토론·배심) |
| Claude 'Bloomberg 대체' 스킬 글 (X @cryptopunk7213) | 2,800종목 점수, 옵션 신호 | 보류. 옵션·파생은 취급하지 않음, 시장 폭 자료는 아직 연결 안 됨 |
| NSE/BSE MCP 서버 (X @justbuildingai) | 모델이 숫자를 지어내지 않게 실제 시세를 도구로 공급 | 이미 같은 원칙(점검 파일만 입력) |

## 반영한 것

- `public/krx-xray.js` + `public/xray-panel.js`: 투자 기록 맨 위 **포트폴리오 X-ray**.
  체결 기록으로 평균 단가(매수 단가+수수료)를 다시 계산해 종목별 평가·실현 손익을 보이고,
  누적 수수료·세금·슬리피지가 비용 전 이익의 몇 %를 가져갔는지(비용 누수), 판단 매매 회전율을 보인다.
  체결 수량과 보유 수량이 어긋나면 그 종목의 단가 손익은 비워 둔다.
  신호등 6개(단일 종목 30%, 현금 20%, 보유 10종목, 시세 신선도, 낙폭 차단기, 비용 누수)와 '오늘 확인할 것' 카드 최대 5개.
- `public/krx-circuit.js`: 운용 현황의 **낙폭 차단기**. 고점 대비 -10%면 확대 중지,
  -5%·하루 -3%·3거래일 연속 하락이면 쉬어 가기. 주말 기록은 세지 않는다.
  2026-12-10 검산 뒤 고점 대비 낙폭 기준은 끄고(지속형 차단이 연 0.6~1.0%p 손해) 하루 하락·연속 하락만 남겼다([krx-season-edge.md](krx-season-edge.md) 3절).

둘 다 화면 안내다. 비중 변경·주문·배심을 만들거나 막지 않는다. 기준 숫자는 운용 습관 규칙이지 수익을 검증한 값이 아니다.

## 다음 후보

- 낙폭 차단기 상태를 kr:validate의 확대 거부 조건으로 올릴지: 장부 이력을 점검 파일에 함께 고정해야 해서 별도 작업.
- 시장 폭(상승 종목 비율) 기반 노출 상한: KRX 전 종목 일봉 집계가 연결되면 검토.
