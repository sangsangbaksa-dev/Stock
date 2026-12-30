# 한국투자증권 모의계좌 주문과 체결 대조

`kr:kis:vts`는 로컬에서 한 번 시작하면 **모의계좌 현금 지정가 주문 → 체결 조회 → 필요하면 잔량 취소 → 보유 수량 대조**까지 진행합니다. `cycle`은 매수한 1주를 확인한 뒤 매도까지 이어갑니다. `run`은 검증된 판정 하나를 집행합니다. 새 신호를 임의로 만들거나 예약 작업을 설치하지 않습니다.

**현재 확인 수준**은 2026-12-24 기준 공개 명세 대조와 외부 연결을 막은 통합 시험입니다. 실제 모의투자 서버의 인증·접수·체결·취소 수락은 미확인입니다. 실전 주문 주소나 실전 전환 옵션은 없습니다. 모의투자 실행 결과는 실전 손익이나 체결 가능성을 보장하지 않습니다.

## 2026년 12월 28일 단회 모의계좌 시험

이 PC의 Windows 작업 이름은 `Stock-KIS-VTS-20261228-1010`입니다. [거래일 일정](https://www.cbci.co.kr/news/articleViewAmp.html?idxno=635879)을 기준으로 12월 28일 월요일 오전 10시 10분 KST에 한 번 시작합니다. 늦게 시작하면 10시 30분 전까지만 허용합니다. PC 전원과 네트워크를 유지하고 예약을 등록한 Windows 계정에 로그인해 두세요. 잠금은 가능합니다. 절전 해제는 기기 전원 설정에 따라 실패할 수 있습니다.

1. [KIS Developers](https://apiportal.koreainvestment.com/)의 모의투자 계좌 전용 App Key와 App Secret을 사용합니다. 모의투자 신청과 API 사용 등록이 유효하고, 보유 종목과 당일 주문이 없는 주식 모의계좌가 필요합니다.
2. 메모장에서 `%USERPROFILE%\.market-desk-private\kis-vts\account.env`를 엽니다. 첫 두 줄을 유지하고 아래 세 항목의 등호 뒤에 모의계좌 앞 8자리, 모의 앱키, 모의 앱시크릿을 각각 붙여 넣고 저장합니다. 공백·따옴표·하이픈을 추가하지 않습니다. 파일명을 바꾸거나 채팅창에 키를 붙여 넣지 마세요. 날짜와 허가 파일은 이미 준비돼 있습니다.
3. 선택 사항으로 프로젝트 루트에서 `node scripts/krx-kis-once.mjs --check`를 실행하면 비밀값을 표시하지 않고 로컬 형식만 검사합니다. `configured-locally`는 인증 성공을 의미하지 않습니다. 수동으로 `cycle`을 먼저 실행하면 당일 예약이 차단될 수 있습니다.
4. 시험을 중지하려면 작업 스케줄러에서 해당 작업을 사용 안 함으로 설정하거나 신규 주문 전에 `.market-desk/kr/KIS.STOP`을 생성하세요. 이미 접수된 주문은 KIS 모의계좌 주문 내역에서 별도로 확인합니다.

시험 종목은 대한항공(`003490`), 주문당 1주·6만 원 이내로 고정했습니다. 종목 선택은 연결 시험을 위한 것입니다. 매수와 매도는 각각 현재가 지정가로 요청하고 30초 이후 미체결 잔량을 확인해 취소합니다. 두 건 모두 체결되고 잔고가 0주일 때만 별도 허가 `cancelProbe:true`에 따라 세 번째 주문을 허용합니다. 원장도 직전 두 체결과 1주 한도를 검증합니다. 현재가보다 최소 10% 낮은 당일 하한가로 1주 매수를 요청하고 미체결로 확인되는 즉시 잔량 취소를 시도합니다. 이 주문이 먼저 체결되거나 매도가 체결되지 않으면 모의계좌에 1주가 남을 수 있습니다. 추가 주문으로 청산하지 않습니다.

결과는 계좌 설정과 같은 폴더의 `2026-12-28-result.json`에 남습니다. `passed`는 매수·매도 전량 체결과 세 번째 주문 취소 및 잔고 대조까지 끝난 경우입니다. `blocked` 또는 `incomplete`이면 사유와 모의계좌 주문 내역을 확인하세요. `2026-12-28.started`만 있으면 실행 중이거나 비정상 종료된 상태입니다. 두 파일 모두 없으면 예약 실행 여부를 작업 스케줄러에서 확인하세요. 자동 재시도는 없습니다.

## 1. 계좌 없이 재현

Stock 루트에서 Node.js 24를 사용합니다. 웹이나 기존 자동 관찰에서는 호출되지 않습니다.

```powershell
npm run kr:kis:vts -- demo
npm run kr:kis:vts -- status
npm run kr:kis:test
```

`demo`는 매번 새 임시 폴더, 가상 시계, 메모리 안의 응답을 사용합니다. 같은 실행기와 전용 SQLite 원장을 거칩니다. `simulatedOrders`와 `simulatedCancels`는 합성 요청 횟수입니다. 실제 네트워크 요청은 0건입니다.

| 합성 상황 | 신규 주문 | 취소 | 대조 결과 |
|---|---:|---:|---|
| 매수·매도 모두 체결 | 2 | 0 | 1주 매수, 1주 매도, 보유 0주 |
| 매수 미체결 | 1 | 1 | 매도 생략, 보유 0주 |
| 매도 미체결 | 2 | 1 | 매도 취소, 보유 1주 |
| 매수 접수 응답 유실 | 1 | 0 | 수량 미확정, 복구 시 재전송 차단 |
| 왕복 체결 후 취소 시험 | 3 | 1 | 세 번째 주문 취소 확인, 보유 0주 |
| 취소 시험 주문 선체결 | 3 | 0 | 중복 주문 생략, 보유 1주 |

`status`는 명령을 생략해도 실행됩니다. 계좌 파일의 존재와 형식상 크기, 허가 범위, 당일 마스터·달력·중지 표시를 점검합니다. 파일 안의 키를 읽거나 인증하지 않습니다. `local-checks-passed`여도 계좌 접근, 원장 상태, 연결 시험 허가, 매수 여력은 실행할 때 다시 확인합니다.

## 2. 모의계좌 전용 설정

- [조회용 설정 안내](krx-kis-automation.md)의 `account.env`와 `authorization.json`을 개인 홈의 `.market-desk-private/kis-vts/`에 둡니다. `KIS_MODE=paper`, 상품 `01`, 모의계좌 앞 8자리, **모의 전용** 앱키와 앱시크릿을 사용합니다. 조회 허가의 `orders:false`는 그대로 둡니다. 계좌 전체 잔고와 주문 내역 조회가 포함됩니다.
- 같은 폴더에 아래 형식의 `orders.json`을 별도로 준비합니다. 자리표시자는 유효하지 않습니다. 조회와 주문 모두에 허용된 날짜와 종목만 사용할 수 있습니다. `authorizationRef`는 본인이 확인한 권한의 로컬 참조이며 비밀값을 넣지 않습니다. 이 파일이 증권사 이용 약정이나 계좌 신청을 대신하지 않습니다.
- 프로젝트 `.env`, CLI 인수, 소스, 웹, 모델, 채팅에 키를 넣지 않습니다. Windows는 폴더를 소유자 전용으로 설정합니다. POSIX는 폴더 `0700`, 파일 `0600`입니다. 동기화·공유 폴더, 심볼릭 링크, 하드링크를 피합니다.
- 운영 자료는 `.market-desk/kr/` 또는 `MARKET_DESK_DIR` 아래 `kr/`에 둡니다. 한국거래소 공지로 확인한 당일을 `calendar.json`에 `{"YYYY-MM-DD":{"open":"09:00","close":"15:30"}}` 형식으로 등록합니다. 휴장은 `null`입니다. 일정을 추정해 채우지 않습니다. `npm run kr:universe`는 공개 종목 마스터를 내려받습니다. 날짜가 맞는지 `npm run kr:kis -- coverage`로 확인합니다.

```json
{
  "version": 1,
  "provider": "kis-openapi",
  "scope": "domestic-vts-orders",
  "authorizationRef": "<확인한 모의주문 허가의 로컬 참조>",
  "validFrom": "YYYY-MM-DD",
  "validThrough": "YYYY-MM-DD",
  "symbols": ["<허용한 6자리 종목코드>"],
  "buy": true,
  "sell": true,
  "cancel": true,
  "cycle": true,
  "maxOrderKrw": 100000,
  "maxShares": 1,
  "cancelAfterSeconds": 20
}
```

한도는 예시입니다. 종목은 중복 없이 1~20개, 주문당 한도는 1~500,000원, 1~10주입니다. `cancelAfterSeconds`는 5~120초이며 접수 시각부터 계산합니다. 네트워크와 조회에 걸리는 시간만큼 취소 요청이 늦어질 수 있습니다. 취소 허가가 없으면 신규 주문도 막습니다. `cycle`은 양방향 허가와 `cycle:true`가 모두 필요합니다. 판정만 사용할 때는 `cycle`을 생략하거나 `false`로 둡니다.

## 3. 한 번 시작한 뒤 자동으로 처리하는 범위

다음 명령에는 **실제 모의계좌 변경이 따릅니다.** 다른 프로그램이나 기기가 주문하지 않는 전용 모의계좌를 사용합니다. 두 가지 신규 실행 중 하루에 한 가지를 선택합니다. 아래의 변수는 해당 PC에서 확인한 값으로 설정합니다.

```powershell
# 별도 연결 시험. 빈 모의계좌에서 허용 종목 1주 매수 후 매도
npm run kr:kis:vts -- cycle "$symbol" --paper-orders
```

`cycle`은 KOSPI·KOSDAQ 일반 주권 중 당일 마스터에서 거래 가능하고 희석 위험 점검을 통과한 종목만 처리합니다. 관찰 전용·긴급 전용 기간에는 시작하지 않습니다. 정상장 09:05 이상 15:10 미만 KST에 양쪽 주문을 각각 점검합니다. 당일 주문과 보유가 모두 비어야 시작합니다. 현재가 지정가 1주, 주당 35만 원 이하, 계좌 평가액의 10% 이하, 매수 여유자금 1%를 적용합니다. 전체 주문 금액 합계는 하루 70만 원 이하입니다. 별도 취소 시험을 허용하지 않은 기본 실행은 최대 두 건입니다.

매수 전량 체결과 잔고를 확인한 후 주문 내역·시세·매도 가능 수량을 다시 조회합니다. 방금 체결된 매수 원주문과 같은 종목 1주만 매도합니다. 가격이나 조건이 달라져 두 번째 주문이 막히거나 매도가 취소되면 **1주가 남을 수 있습니다**. `roundTripComplete`와 `retainedShares`를 확인합니다. 수량을 확정하지 못하면 미확정으로 취급합니다. 시장가 청산, 가격 정정, 자동 재매수는 없습니다.

```powershell
# 검토를 마친 변경 종목이 하나인 원장. 경로 없이 kr:validate가 반환한 파일명만 지정
npm run kr:kis:vts -- status "$ledger"
npm run kr:kis:vts -- run "$ledger" --paper-orders
```

`run`은 원본 점검, 검토권, 승인, 포지션, 비용, 자료 사용 권한과 운용 명령을 다시 확인합니다. [수량·지정가 규칙](krx-kis-automation.md)을 적용하고 허가 한도를 초과하면 중지합니다. 합성 판정은 거부합니다. 매수와 매도 중 판정 방향 한 건만 진행합니다. 선행 `preflight`는 필수가 아닙니다. 각 실행의 토큰을 메모리에서만 사용하고 두 명령의 인증 시도 사이에 최소 60초를 둡니다. 별도 앱의 인증은 통제할 수 없습니다.

## 4. 중지와 복구

```powershell
# 저장된 미확정 주문을 다시 조회하고 기존 시간 기준을 적용
npm run kr:kis:vts -- resume --paper-orders
# 접수된 원주문의 남은 수량을 확인하는 즉시 취소 시도
npm run kr:kis:vts -- cancel --paper-orders
```

- 두 명령 모두 저장된 미확정 건만 처리합니다. 새 매수·매도, 원장 밖 주문 취소, 다른 종목 선택, 미완료 매도의 자동 개시는 없습니다. 원주문이 먼저 전량 체결되면 체결 결과가 우선합니다.
- 운영 자료 폴더에 `KIS.STOP`이 생기면 신규 주문을 막습니다. 실행 중 원주문이 이미 접수됐다면 남은 수량과 허가를 확인하고 취소를 시도합니다. 프로세스가 꺼진 상태에서 파일만 만들어도 취소되는 것은 아닙니다. 자격이나 허가를 철회하면 취소 통신도 정지합니다.
- 취소는 당일 정규장 안에서 원주문 지점·번호·시각·방향·수량·지정가와 잔량을 대조한 뒤 한 번만 전송합니다. 응답이 유실돼도 취소를 반복하지 않고 주문 내역을 조회합니다. 체결·취소·거절·잔여 합계가 맞고 보유 수량도 일치해야 원장을 닫습니다.
- `unresolved`, `acknowledgement-unknown`, `ledger-invalid`, `balance-unconfirmed`에서는 KIS 모의 주문 내역과 잔고를 직접 대조합니다. 접수번호를 받지 못했다면 자동으로 주문을 추측하거나 해제하지 않습니다. `vts-ledger/entries.sqlite`, `vts-ledger.identity` 및 인증 시도 표시를 지우거나 바꾸지 않습니다. 두 원장 파일이 함께 사라지는 경우나 다른 기기의 개입은 로컬 기록만으로 막을 수 없습니다.
- 종료 코드 `0`은 명령 범위에서 완료, `1`은 사용법·실행 오류, `2`는 차단·미확정·거절·미완료 왕복입니다. 단건 `cancelled`에도 부분체결이 있을 수 있으므로 `filledShares`와 `cancelledShares`를 함께 확인합니다. `orderPosts`와 `cancelPosts`는 요청 시도 횟수입니다.

## 5. 한국투자증권 공개 명세와 한계

통신은 `https://openapivts.koreainvestment.com:29443`에 고정합니다. 리디렉션을 거부하고 모든 애플리케이션 요청의 경로·메서드·TR과 사전 예약한 주문 내용을 대조합니다. [조회 명세](krx-kis-vts.md)의 잔고·주문·시세·매수 가능액을 확인합니다. REST 조회 간격은 최소 1.1초이며 단일 주문 요청 제한 시간은 12초입니다.

| 기능 | 공식 문서 | 적용 |
|---|---|---|
| 현금 매수·매도 | [order-cash](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/order-cash) | `VTTC0012U` / `VTTC0011U`, KRX, 지정가 `00`, 일반 매도 `01` |
| 체결 조회 | [inquire-daily-ccld](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-daily-ccld) | `VTTC0081R`, 접수일 원주문 누적 수량·금액 및 전체 페이지 합계 대조 |
| 잔량 취소 | [order-rvsecncl](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/order-rvsecncl) | `VTTC0013U`, 취소 구분 `02`, 원주문 잔량 전부 `Y` |
| 잔고 대조 | [inquire-balance](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-balance) | `VTTC8434R`, 주문 전 보유량과 누적 체결량으로 계산한 보유량 일치 |

[정정취소가능주문조회](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-psbl-rvsecncl)는 모의 미지원입니다. 그래서 일별 주문·체결 조회로 잔량을 대조합니다. 실제 모의 서버에서 응답 필드가 빠지거나 다른 형식이면 보류합니다. REST 조회와 전송 사이의 체결 경합, 다른 기기의 수동 주문, 통신 단절, 장 종료 때문에 취소가 확정되지 않을 수 있습니다. 실제 계좌 손실 이력 감시, WebSocket 체결통보, 다중 기기 잠금과 상시 운용은 이 로컬 명령의 범위 밖입니다.
