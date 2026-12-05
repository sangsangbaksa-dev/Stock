# KIS 저장 응답으로 분봉 확인하기

자동 수집 허가가 확인되지 않았는데 운영 점검을 켤 필요는 없습니다. 이 명령은 **이미 적법하게 보관한 한국투자증권 분봉 응답 또는 합성 예제** 한 파일을 읽고, 지정한 종목과 30개 분 표시를 확인합니다. 인터넷 조회, 인증, 파일 저장, Claude 전송, 포트폴리오 변경, 증권 주문은 없습니다. 파일을 열었다는 사실이 공급자 이용·재배포 권한을 증명하지 않습니다.

## 1. 시세나 계정 없이 실행

저장소 폴더에서 PowerShell로 실행합니다. 기존 파일을 덮지 않도록 새 임시 폴더를 사용합니다. 첫 줄의 변수는 이 창에서만 유지됩니다.

```powershell
$sample = Join-Path ([System.IO.Path]::GetTempPath()) ("market-desk-" + [guid]::NewGuid() + ".json")
$example = node scripts/krx-kis-capture.mjs --example
[System.IO.File]::WriteAllText($sample, ($example -join [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
node scripts/krx-kis-capture.mjs "$sample"
```

예제는 2024년 12월 4일 09:00~09:29에 해당하는 **가공의** 가격·거래량입니다. 실제 종목 데이터가 아닙니다. 30개 표시가 모두 있고 합계 거래량은 300입니다. 통과해도 운영 시세원이 설정되지는 않습니다.

## 2. 보관 중인 응답 확인

`--example`이 출력한 JSON이 형식 예시입니다. 실자료를 넣을 때는 `source`를 `operator-export`로 바꾸고, 요청 당시 저장한 **실제 종목, 날짜, 조회 인수, 수신 시각, 응답**으로 교체합니다. 수신 시각은 UTC ISO 형식이며 KIS 행의 영업일·시각과 `fromLabel`은 한국시간입니다. 입력 파일은 로컬에만 두세요. 인증 헤더, 계좌번호, 토큰, 다른 응답은 넣지 마세요. 출력에는 원문 메시지나 응답의 추가 필드를 복사하지 않습니다.

지원하는 자료는 국내주식 일별 분봉 조회 `FHKST03010230`의 `J` 시장, 같은 하루·한 종목, 과거 일자 포함 안 함(`N`), 허봉 요청 안 함(빈 문자열)입니다. 페이지당 최대 120행, 최대 8페이지, 파일은 512 KiB 이하입니다. 이 범위는 도구의 지원 범위일 뿐 투자 대상을 특정 시장으로 제한하지 않습니다. 다른 거래장, 지수, 시장 전체 감시, 뉴스, 거래정지·기업행사 여부는 확인하지 않습니다.

- `complete-label-range`(종료 코드 0): 지정한 시작 분을 포함해 30개 표시가 모두 있고 체결량이 양수인 분이 하나 이상입니다. 양수인 행만 시간순으로 첫 시가, 최고, 최저, 마지막 가격, 체결량 합계를 냅니다. `cntg_vol`이 없을 때 누적 거래량을 대신하지 않습니다.
- `incomplete` 또는 `no-trades`(종료 코드 2): 표시가 빠졌거나 전부 거래량이 0입니다. 누락 분을 출력하고 구간 가격은 계산하지 않습니다. 빠진 분은 무거래나 거래정지로 추정하지 않습니다.
- 입력 오류(종료 코드 1): 날짜·종목 불일치, 같은 시각의 상충된 값, 응답 실패, 수신 전 미완성 구간, 형식 오류 등입니다. 같은 분의 정규화된 가격·거래량이 완전히 같으면 한 번만 셉니다.

가격은 **제공된 분 표시 범위의 요약**이지 공식 30분봉, 주문 시점에 알 수 있었던 시가 체결량, 실제 거래일 확인, 증권사의 응답 진위 확인이 아닙니다. 분봉 누적 체결량을 특정 가격에 체결할 수 있었던 수량으로 간주해서도 안 됩니다. 이 결과는 예약 점검, 판단 원장이나 모의 체결 입력으로 자동 승격되지 않습니다. 기존 시세 허가 파일도 작성하지 않습니다.

필드 정의는 [한국투자증권 공식 조회 예제](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_time_dailychartprice/inquire_time_dailychartprice.py)와 [공식 분봉 필드표](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_time_dailychartprice/chk_inquire_time_dailychartprice.py)를 기준으로 합니다. 실운영을 연결하기 전에는 [한국투자증권 Open API](https://apiportal.koreainvestment.com/)에서 해당 계정·시세의 자동 처리 범위를 확인해야 합니다. 외부 모델 처리·공개 공유·주문 생성 권한을 여기서 가정하지 않습니다.
