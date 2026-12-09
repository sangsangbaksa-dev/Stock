# 12월 9일 | X 자료를 어디까지 믿고 무엇을 반영할 것인가

**결론:** 게시물에서 가져올 만한 것은 검증 방법이다. 기사·영상·잔고 카드만으로 모델이 낸 순이익, 데이터 이용권, 우리 종목에서의 초과수익을 입증할 수 없다. 이 문서의 비교와 제안은 국내 현물 모의 연구용이다. 외부 프로그램·모델·브로커는 설치하거나 호출하지 않았다.

## 원문과 자료의 경계

아래 8개 X 주소와 9개 도구 모음은 공개 게시물의 ID·작성자·본문을 직접 대조했다. 본문에 쓰인 경험담은 **작성자 보고**다. '영상/1' 주소와 원 게시물은 같은 ID일 수 있지만 본문을 읽었다고 영상을 본 것은 아니다. 직접 확인한 화면, 앞선 버전에서 확인한 영상, 검증할 수 없는 성과를 나눴다.

| 출처 | 확인한 내용 | Market Desk에서의 판단 |
|---|---|---|
| [Brucky / danikkk_wqs](https://x.com/danikkk_wqs/status/2130408817573642297) | 주식 도구 9종이 아닌 **일반 에이전트 개발 도구 12종** 게시물. 단축 링크 12개 도착지를 확인했다. | 스펙 작성·작은 테스트·독립 검토의 절차만 참고. 실제 브라우저 프로필, 영구 메모리, 외부 자동화, 민감한 로그 전달은 제외. 이 조회에서 도구 12종 코드를 전수 감사한 것은 아니다. |
| [mojesko / mojeskoqq](https://x.com/mojeskoqq/status/2130417041333006786/video/1) | **Anthropic 저장소 5개를 안내하는 글**이다. Fable 투자 실적이나 한국장 거래 영상이라고 해석하면 안 된다. 아래 공식 원문으로 연결을 확인했다. | 공식 예제에서 역할·입력·오류처리를 배우되 API 결제를 구독 실행으로 오인하지 않는다. |
| [0xDipper / T3 Code](https://x.com/Dipper_pol/status/2124956597176631805) | 제작과 독립 검토를 분리한 뒤 미래 데이터 누수를 고치자 +715%가 −26%가 됐다는 자체 보고. 재현 입력, 비용표, 전체 거래 원장은 확보하지 못했다. | Fable 전략 가설과 독립 검증을 분리한다. [T3 FAQ](https://t3.codes/docs/faq)의 휴대폰은 원격 제어기이며 에이전트가 돌아가는 호스트는 켜져 있어야 한다. 폰과 함께 노트북을 닫으면 무조건 24시간 작동한다는 해석은 틀리다. 외부 디스패처·계좌 키·자동 주문은 도입하지 않는다. |
| [no0x / 8no0x8](https://x.com/8no0x8/status/2130384418397475153) | 원문은 **148건 체결(101승·47패), 별도로 64건 미진입**이라고 쓴다. 행 합계와 68.2%는 일치한다. $250 → $5,184.37은 입출금이 없는 동일 지분을 전제해 약 20.74배. 이 글만으로 잔고 범위, 주소·체결·입출금·기간, 연관 모델을 대조할 수 없다. | 0.87은 예시 모형의 **상승 국면 사후확률**이지, 다음 거래가 이익일 확률이 아니다. 성공/실패뿐 아니라 보류한 신호의 사전 근거와 같은 기간 결과를 기록한다. 0.80 임계값·하프 켈리 증거금·15배 레버리지·숏·무기한 선물은 이식하지 않는다. [수수료](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees)와 [펀딩](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding)도 국내 주식 비용이 아니다. |
| [Roan / 20개 저장소](https://x.com/RohOnChain/status/2128860237600116961/video/1) | 20종의 목록이고 일부 항목은 작성자 자신의 자료다. 도구 인기도가 동일 시점에 확인된 수익 근거는 아니다. | [각 고정 버전별 20개 원전 대조표](market-desk-research-sources.md) 참조. 시장·라이선스·오프라인 적합성을 별도로 판정. |
| [Roan / 전략 발굴](https://x.com/RohOnChain/status/2120523633093386622) | 반복 발굴·순열 검정과 상용 터미널 연결을 설명하는 방법론·제품 소개다. | 무작위 검정을 한다면 시계열 의존성 보존 및 같은 탐색 절차 재실행 여부가 중요하다. 반복해 들여다본 구간은 최종 독립 평가라 부르지 않는다. 게시물의 MCP·실거래 설정은 실행하지 않는다. |
| [Argona / 독립 비평과 시각화](https://x.com/Argona0x/status/2129222602782601277) | 전략 설계자·비판자·변경 불가 위험 규칙의 역할 분리. 수수료·체결·미래정보 점검을 주장하지만 글에는 대조 가능한 전체 손익이 없다. | 역할 경계는 참고. 화면에 이벤트가 보인다고 실거래나 실제 실행이 확인되는 것은 아니다. |
| [Argona / SOL 실험](https://x.com/Argona0x/status/2128113962096935411) | 같은 SOL 12개월 구간에 규칙과 노출을 바꿔 결과를 다시 계산. [앞선 재현 범위](market-desk-research-sources.md)와 일치한다. | 노출을 낮추면 원화 손익·낙폭도 달라진다. 같은 평가 구간의 개선은 독립 수익의 증거가 아니다. 국내 현물과 같은 조건에서만 대조하고 파생상품 손익은 제외. |
| [qwinsi / 무료 프로 데스크 9종](https://x.com/qwinsi0x/status/2130397464461005024) | 전달받은 “$37,325/year” 문구의 실제 게시물. 위 Brucky 링크와 작성자·도구 수·본문이 다르다. | 소스 공개와 금융 데이터·모델 운영 비용·유료 도구 동등성은 별개. 절약액이나 별 수는 재산출하지 않았다. 아래 9개로 분리. |

**증거의 종류.** [12월 9일 기존 미디어 검토 기록](market-desk-research-dec9.md#원문미디어-열람-기록)은 Roan의 20개 자료 영상과 Argona의 엔진 영상 프레임을 대조했다. 이번 재검토는 해당 본문과 기존 기록을 이용했으며 과거 프레임을 새로 재생한 것으로 세지 않았다. 첨부된 Quant Volatility Stack 정지화면에는 총손익 **+$335,608.20**이 보인다. 전달문은 **$336,403.05**로 $794.85 차이다. 캡처 시점이나 지표 정의가 다를 수 있으므로 허위라고 단정할 수 없고, 이 차이만으로 어느 숫자도 실현·비용 차감 순이익 또는 Fable의 성과로 인증할 수 없다. 화면 속 구체는 그래픽이며 통계적 거래 신호가 아니다.

## 9종: 국내 현물 연구에 남길 것

| 고정 원전 또는 공식 문서 | 실제 기능·적용 경계 |
|---|---|
| [OpenBB ODP](https://github.com/openbq-org/OpenBB/tree/97d575ea360144bafb71e986040f27f9df5d6cef) · [공급자 자격증명](https://docs.openbb.co/odp/v4/python/settings/user_settings/api_keys) | 공개·계약·사유 데이터를 연결하는 계층이다. 공급자별 출처·시각·사용 권한을 분리하고, 단말기 데이터나 재배포 권한이 포함된다고 간주하지 않는다. |
| [capitol-api](https://github.com/crnicholson/capitol-api/tree/e36e189d89d8570dbd562370da059761d9c246f2) | 미 하원 PTR을 파싱하며 공시 문서 ID·PDF와 거래일을 구분한다. 한국 종목 커버리지나 미국 전체 기관 데이터가 아니다. 고정 트리의 최상위 LICENSE 부재: 소스 복제 없이 한국 공시 접수번호·최초 관측 원칙만 참고한다. |
| [TradingMCP v1 변경 내역](https://github.com/atilaahmettaner/tradingmcp/blob/898ccd33fcefedd9df80b4bc111e35a81adc8938/CHANGELOG.md#L28-L61) | 12월 2일 변경에서 구 스크리너 연동 및 26개 도구 제거, 남은 도구 13개. 'TradingView 대체'라는 이름으로 운영 API를 전제하면 안 된다. 거래 0건 전략이 1등이 되던 과거 버그도 명시. 무거래는 현금 방어 결과와 별도로 표시해야 한다. |
| [Claude Trading Skills](https://github.com/tradermonty/claude-trading-skills/blob/a1c33adbce36cf51f8581235a7e09b447aa4ec6d/README.md) | 역할마다 요구 공급자가 다르다. 뉴스 역할은 웹 검색, 일부 스크리너는 FMP 데이터를 요구한다. 역할별 선결 입력과 데이터 누락 처리를 참고하고 미국 세제·레버리지 상품·주문 양식은 제외한다. |
| [TradingAgents 1.0.2](https://github.com/TauricResearch/TradingAgents/blob/647ae8b7dde9571767a466cae08fe4290ef58f22/docs/usage.md) | 기본 연구 에이전트가 데이터·계산과 필요에 따른 전문 역할을 쓴다. 광고의 옛 '항상 불/베어 토론'과 구분. 출처가 같은 의견은 독립 근거로 중복 집계하지 않는다. |
| [daily_stock_analysis 한국 범위](https://github.com/ZhuLinsen/daily_stock_analysis/blob/c170cf1fdf4e187b01f6a11aa92bde2d778de99f/docs/market-support.md#L5-L23) | 한국은 Yahoo 접미사와 제한된 후보 목록에 의존한다. 목록에 없는 6자리 코드가 중국 주식으로 해석될 수 있다고 명시한다. '한국 주식 전체' 피드로 대체하지 않는다. 기준 통화·시장·누락 필드·지원하지 않는 항목을 표시하는 방식만 참고한다. |
| [ai-hedge-fund](https://github.com/virattt/ai-hedge-fund/tree/4b9a91e472baa05fe7c6fed0804fee8370b2fdb0) · [앞서 확인한 원장 구현](https://github.com/virattt/ai-hedge-fund/blob/5c553b5222044f6a5527bd377b4104c50ee0ad28/hedge_fund/paper/ledger.py) | 인물 이름이나 18개 의견이 독립 표본은 아니다. 차용할 대상은 모의 판정·체결·평가 기록을 분리해 재생하는 절차다. |
| [Amazon Chronos-3](https://github.com/amazon-science/chronos-forecasting/blob/e92ce1f306e69c4a2f734057178dc33b7d11e218/README.md#forecasting-with-text) | 범용 시계열 확률 예측. 자연어 예제는 별도 LLM이 문장을 변환한 후 예측하며 AWS Bedrock 자격증명을 쓴다. KRX 초과수익, 무료 텍스트 호출, Claude 구독 차감과 동일하지 않다. 향후 비교한다면 학습에 사용하지 않은 날짜에서 단순 기준선과 비교한다. |
| [Microsoft RD-Agent](https://github.com/microsoft/RD-Agent/blob/484776c211e4fbbeef03e0ec00d6bbee7362a4f4/README.md) | 유지한 가설뿐 아니라 탈락한 가설·비용·검증 경계도 보존한다. README의 요약은 특정 벤치마크 팩터 라이브러리 대비 연환산수익률 약 2배. 게시물의 2.5배나 한국 현물 계좌에서의 반복 가능한 2배 수익이라는 뜻이 아니다. |

## 개발 도구 게시물 두 편

Brucky의 12개 링크를 용도별로 구분했다. 연결된 저장소는 확인했지만 설치·사용을 권고하거나 해당 글의 200만 별 합계에 의존하지 않는다.

- **작업·검증 절차:** [Superpowers](https://github.com/obra/superpowers), [ECC](https://github.com/affaan-m/ECC), [Spec Kit](https://github.com/github/spec-kit), [gstack](https://github.com/garrytan/gstack), [Anthropic Skills](https://github.com/anthropics/skills). 이 프로젝트에는 성공 조건과 실패 경로를 먼저 적고 별도 검증자가 시간 순서·거래 비용·데이터 결손을 반박하는 절차가 더 유용하다. 외부 훅은 가져오지 않는다.
- **자료·코드 탐색:** [Firecrawl](https://github.com/firecrawl/firecrawl), [Graphify](https://github.com/Graphify-Labs/graphify), [Context7](https://github.com/upstash/context7). 공개 문서 탐색과 시장 데이터 라이선스는 다르다. 링크를 찾는 도구가 거래소 이용권을 발급하지 않는다.
- **외부 자동화·기억·압축·브라우저:** [n8n](https://github.com/n8n-io/n8n), [claude-mem](https://github.com/thedotmack/claude-mem), [Headroom](https://github.com/headroomlabs-ai/headroom), [browser-harness](https://github.com/browser-use/browser-harness). 모의 근거 재현에 필요한 원문 ID·사전 시각·검산 결과를 임의 압축하거나 비밀·로그인 세션을 외부에 넘기지 않는다.

mojesko가 연결한 다섯 곳은 [Skills](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0), [Cookbooks](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3), [Quickstarts](https://github.com/anthropics/claude-quickstarts/tree/4a4224bdf0e9cfb3332167b69c90457403813625), [Courses](https://github.com/anthropics/courses/tree/f4dbb137d7b02dddaf3cc73e32e20a702d3b5e77), [Claude Code](https://github.com/anthropics/claude-code/blob/c068eb9daee2cfc131507abe755b05bfddd334d1/LICENSE.md)다. 고정 버전의 Skills README 및 PDF·DOCX 하위 LICENSE는 Apache-2.0을 표시한다. 반면 **Claude Code 저장소의 LICENSE는 권리 유보 및 상업 이용약관을 명시**한다. 공개 페이지가 있다고 CLI 전체를 자유롭게 복사할 수 있는 것은 아니다. 제품 내부와 예제 출력이 같다고도 보장할 수 없다. Cookbooks·Quickstarts는 API용 예이므로 구독 터미널과 분리한다.

## 다음 시험의 판정 기준

1. 시점 T 이후의 시세·공시를 바꿔도 T의 투자 대상, 시나리오, 후보와 최초 판단이 바뀌지 않아야 한다. 뒤늦은 정정이나 누락을 최초 판단에 복사하지 않는다.
2. 동일 시세·비용·체결 가능성으로 기존 방법, 단순 기준선, 새 방법을 비교한다. 무거래·부분체결·관망·싣지 못한 자료를 각각 다른 항목으로 남긴다. 이긴 사례만 발췌하지 않는다.
3. 여러 가설을 같은 날짜에서 채점했다면 그 날짜는 탐색용이다. 최종 평가를 확인한 뒤 규칙·대상·비용을 고치면 별도 기간으로 다시 시험한다.
4. 성과 출처가 화면이나 작성자 설명뿐이라면 '제보' 상태를 유지한다. 신뢰할 수 있는 시작·종료 지분, 외부 입출금, 비용·체결·누락 기록, 정해 둔 검증 기간이 없으면 개인 계좌의 순수익·모델 기여도를 산출하지 않는다.
