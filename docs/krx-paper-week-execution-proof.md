# 모의 체결 근거: 점검 원본과 실행 가능 수량은 다릅니다

이 모듈은 **합성 입력의 일관성만 검증**합니다. 실계좌·실자료의 체결 또는 가격 재현을 인증하는 기능이 아닙니다. 실제 데이터용 검증기가 연결되지 않았기 때문에 `authorized-local-capture`는 `unsupported-real-execution-evidence`로 거절합니다. 다른 이름으로 보내도 합성 결과를 실자료 검증으로 승격할 수 없습니다.

예를 들어 09:30~09:31 거래량이 3,000주라고 해서 정확히 09:30의 첫 가격에 3,000주가 체결됐다는 뜻은 아닙니다. 첫 매칭 거래가 41주였다고 별도 확인돼도 **내 계좌가 그 가격에 41주를 체결할 수 있었다는 보장은 없습니다**. 주문 순번, 호가, 거래 지연 등이 다릅니다. 여기서 거래량은 합성 체결량 상한을 계산하는 모의 가정에만 쓰입니다.

## 현재 확보하지 못하는 근거

- 기존 KIS 분봉 가져오기는 분 표시별 OHLC와 **분 체결량**을 읽습니다. [공식 분봉 자료 필드](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_time_dailychartprice/chk_inquire_time_dailychartprice.py)와 [별도의 체결 조회 예제](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_ccnl/chk_inquire_ccnl.py)는 서로 다른 자료입니다. 이 저장소에는 역사적 프레임 시작 거래 및 정정·취소 여부를 재현·검증하는 승인된 원천 어댑터가 없습니다.
- 당일 종목 마스터의 위험 경보 또는 직접주식 여부는 **장중 30분 전체의 거래정지 이력**이나 **해당 일자의 기업행사 적용 여부**를 증명하지 않습니다. 단순히 전달받은 `halted:false`·`corporateAction:false` 또한 근거가 아닙니다.
- 종목을 선택한 원본 스캔의 해시는 바스켓과 입력의 연결을 확인할 뿐 시가 체결 가능 수량이나 종가를 보증하지 않습니다. 로컬 SHA-256은 공급자 서명, 조회 권한 또는 자료가 실제임을 증명하는 서명이 아닙니다.

따라서 실자료가 있는 회차는 **입력 보유·자료 점검**과 **체결/손익 근거**를 나누어 보고해야 합니다. 후자가 없으면 `미검증`입니다. 미검증을 손익 0원, 실현 손익 또는 확인된 모의 수익률로 치환하지 마세요.

## 합성 자료로 검사하는 계약

`lib/krx-paper-week-execution-proof.js`의 `makeKrxPaperWeekExecutionProof(args)`와 `validateKrxPaperWeekExecutionProof({...args,proof})`는 파일·네트워크 접근 없이 동작합니다. `args`의 핵심은 `source:"synthetic"`, 한국 날짜, 30분 `frame`, 별도 원장 기준 `expectedSymbols`, 평가 마감 `notAfter:Date`, 원본 바이트 세 묶음 `artifacts:{trades,halts,actions}`입니다.

1. **체결 및 마감 표시:** 시작각과 가격에 해당하는 단일 매칭 식별자·수량, 프레임 마감 표시를 서로 다른 사건으로 기록합니다. 개장 매칭이 없음을 별도로 확인한 경우만 `open:null,openVolume:0`으로 표기합니다. 분 거래량, 호가 잔량, 누락은 대체 불가합니다.
2. **거래정지:** 종목별로 프레임 시작부터 끝까지 구간이 연속되는지 확인합니다. 사이에 잠깐이라도 정지됐다면 보수적으로 해당 프레임의 모의 체결 근거에서 제외합니다. 비어 있는 이력이나 알 수 없는 상태는 통과하지 않습니다.
3. **기업행사:** 동일 종목과 한국 거래일에 기업행사 유무가 명시돼야 합니다. 발생·미확인 시 체결 근거에 넣지 않습니다.

검증 시 세 묶음의 원본 바이트 해시, 종목 집합, 회차 시각, 수신 시각과 가격을 대조합니다. 정상 결과에도 `source:"synthetic"`, `permitsActualCapture:false`, `actualFillsVerified:false`가 남습니다. 모의 의사결정이 체결 시점보다 먼저 있었는지, 현금·수수료·세금 정산은 기존 재현기의 별도 책임입니다. `node --test test/krx-paper-week-execution-proof.test.js`에서 재현할 수 있습니다.
