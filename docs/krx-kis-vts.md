# 한국투자증권 모의투자 조회의 근거와 한계

[KIS 예비 실행](krx-kis-automation.md)의 `preflight`는 한 종목의 검증 원장과 모의 계좌 상태를 비교합니다. **주문·정정·취소는 전송하지 않습니다.** `demo`는 같은 [응답 검증 코드](../lib/krx-kis-vts.js)에 합성 응답을 전달합니다. 이 문서의 명세는 2026-12-23에 대조했습니다. 모의 서버에서의 인증 성공이나 계좌별 응답 일치는 아직 확인하지 않았습니다.

## 정상 조회 순서

[KIS Developers](https://apiportal.koreainvestment.com/apiservice)의 모의투자 도메인 `https://openapivts.koreainvestment.com:29443`만 사용합니다. 인증 1회와 조회 7회가 기본이며, 잔고·주문이 여러 페이지면 조회가 추가됩니다. 실패해도 실전 서버로 전환하거나 자동 재시도하지 않습니다.

| 순서 | 공식 문서와 모의 TR | 확인하는 내용 |
|---|---|---|
| 1 | [접근토큰발급(P)](https://apiportal.koreainvestment.com/apiservice-apiservice?/oauth2/tokenP) | 유일한 POST입니다. 토큰 유형, `expires_in`, 한국 시각 `access_token_token_expired`를 검사하고 한 회차에서만 사용합니다. |
| 2 | [주식잔고조회](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-balance) `VTTC8434R` | 대출일별 `INQR_DVSN=01`로 조회합니다. 매매 구분이 현금이고 대출·대주 금액이 0인지 확인합니다. 보유수량, 주문가능수량, 예수금, 총평가금액을 분리합니다. |
| 3 | [주식일별주문체결조회](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-daily-ccld) `VTTC0081R` | 한국 날짜 기준 당일, 계좌 전체 종목, 매수·매도 및 체결·미체결 전체를 조회합니다. `PDNO`는 비우고 모의 지원 범위인 `EXCG_ID_DVSN_CD=KRX`로 고정합니다. |
| 4 | [주식현재가 시세](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/quotations/inquire-price) `FHKST01010100` | `J`로 KRX를 지정합니다. 종목코드, 현재가, 상·하한가, 호가·수량 단위, 정지·관리·투자유의·시장경고·단기과열·정리매매·VI 표시를 검사합니다. |
| 5 | [주식현재가 호가·예상체결](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/quotations/inquire-asking-price-exp-ccn) `FHKST01010200` | 종목코드와 VI 표시를 다시 확인하고 호가 접수 시각을 검사합니다. `new_mkop_cls_code=20`만 장중 보통 거래로 처리합니다. |
| 6 | [주식당일분봉조회](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/quotations/inquire-time-itemchartprice) `FHKST03010200` | 같은 종목에 대해 당일 KRX 분봉 표기 날짜와 시각을 확인합니다. 미래 시각을 요청하지 않으며, 과거 자료를 포함하지 않습니다. |
| 7~8 | [매수가능조회](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-psbl-order) `VTTC8908R` | 지정가 `00`과 시장가 `01`로 각각 GET 조회합니다. 해외·CMA 평가금액은 제외합니다. 시장가 조회 때는 포털 명세에 따라 `ORD_UNPR`를 비웁니다. |

## 결과를 해석할 때

- **잔고 총계**는 [주식잔고조회 명세](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-balance)에 따라 원 단위로 대조합니다. 모든 보유행에서 수량 × 현재가와 평가액(`evlu_amt`)이 같아야 합니다. 전체 페이지의 합은 `evlu_amt_smtl_amt`, 이 합과 D+2 예수금(`prvs_rcdl_excc_amt`)의 합은 총평가액(`tot_evlu_amt`)과 일치해야 합니다. 현재(`dnca_tot_amt`), D+1(`nxdy_excc_amt`), D+2 중 누락되거나 음수인 예수금이 있으면 보류합니다. 매수 후 현금 유보액은 세 값 중 최솟값을 기준으로 검사합니다.
- **현금 한도**는 두 조회의 미수 없는 매수금액 `nrcvb_buy_amt` 중 작은 값입니다. 수량은 두 `nrcvb_buy_qty`와 현금 한도를 지정가로 나눈 정수 몫 중 가장 작게 잡습니다. [공식 매수가능 예제](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_psbl_order/inquire_psbl_order.py)는 지정가 조회에 종목증거금률이 반영되지 않을 수 있다고 설명합니다. `max_buy_*`와 예수금만으로 수량을 정하지 않습니다. 이후 계획 단계에서 비용과 현금 유보액을 별도로 차감합니다.
- **매도와 미체결**은 모의 환경의 한계가 있습니다. [매도가능수량조회](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-psbl-sell)와 [정정취소가능주문조회](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-psbl-rvsecncl)는 공식 문서상 모의 미지원입니다. 예비 실행은 잔고의 `ord_psbl_qty`와 당일 주문의 `rmn_qty`를 확인합니다. 미래 예약주문 전체나 조회 직후 다른 기기에서 발생한 주문까지 배제할 수 없습니다.
- **주문 수량**은 체결·잔여·취소확인·거부 수량의 합과 대조합니다. 취소확인 수량은 [GitHub 필드표](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_daily_ccld/chk_inquire_daily_ccld.py)의 `cnc_cfrm_qty`와 달리 포털 명세 및 응답 예시의 `cncl_cfrm_qty`를 요구합니다. 불일치하거나 누락되면 미체결 0건으로 간주하지 않습니다. 주문번호는 중복 검사에만 쓰고 계좌 전체와 해당 종목의 주문·미체결 건수만 넘깁니다.
- **정지·위험 상태**에는 [현재가 필드표](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_price/chk_inquire_price.py)를 사용합니다. 이 도구는 종목상태 `55` 또는 `57`, 시장경고 `00`, 각 위험 표시 `N`인 경우에만 위험 표시가 없다고 봅니다. `55`라도 신용거래를 허용하지 않습니다. 관리종목 여부 `mang_issu_cls_code`는 포털 응답 명세에서 필수인데 공개 예시에는 빠져 있습니다. 실제 응답에서도 빠지면 `vts-price`로 보류합니다. 거래소 휴장, 주권 종류와 별도 공시 위험은 원장·달력에서 따로 검사합니다.
- **시각**은 UTC ISO 형식으로 기록합니다. `startedAt`은 인증 전, `quote.receivedAt`은 현재가 응답을 읽은 시각, `queriedAt`은 모든 조회가 끝난 시각입니다. 현재가 응답에는 거래일·체결시각이 없어 `quote.businessDay`와 `quote.minuteAt`은 별도 당일분봉의 한국 영업일과 최신 분 표시로 대조합니다. [공식 당일분봉 예제](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_time_itemchartprice/inquire_time_itemchartprice.py)에 따르면 새 분의 첫 체결 전에 직전 거래량이 보일 수 있습니다. 분 표시는 현재가의 실제 체결시각이나 매매 가능 물량을 보장하지 않습니다.

현재가 조회의 `output.stck_prpr`, 호가 조회의 `output2.stck_prpr`, 당일분봉 조회의 `output1.stck_prpr`가 모두 같아야 합니다. 개별 과거 분봉의 종가는 현재가와 달라도 됩니다. 최종 계획 시각에도 분 표시와 호가 접수 시각(`quote.bookAt`)을 다시 확인합니다.

## 조회 중단과 검증

GET은 직전 응답 후 1.1초 이상 간격으로 순차 요청합니다. 요청당 최대 12초, 회차 전체 30초 미만, 현재가 수신 후 15초 이내, 분 표시·호가 접수 후 각각 120초 미만으로 제한합니다. 이 간격은 로컬 보호 기준이며 공급자의 가용량 보장이 아닙니다. 인증 토큰은 1일 1회 발급 원칙이며 6시간 안에는 이전 키가 돌아올 수 있습니다. 장시간 무인 운용에는 별도 토큰 수명 관리가 필요합니다.

잔고는 페이지당 20행, 당일 주문은 15행까지 검증합니다. `tr_cont=F/M`이면 두 연속조회 키를 이어 보내고 `D/E`에서 완료합니다. 응답 TR 불일치, 미확인 종료 표시, 반복된 키, 10페이지 미완료, 중복 행, 총계 충돌, 시계 역행 또는 한국 날짜 변경 시 전체 조회를 보류합니다. HTTP 오류나 512 KiB를 넘는 응답도 보류합니다. 오류에는 고정 단계와 코드만 남기며 계좌 식별자·주문번호·원문은 출력하지 않습니다. 로컬 메모리의 보유·금액 정보도 공유하지 마세요.

검증은 `node --test test/krx-kis-vts.test.js`로 재현할 수 있습니다. 가상 응답과 가상 시계를 사용하므로 KIS 접속이나 실제 키가 필요하지 않습니다.
