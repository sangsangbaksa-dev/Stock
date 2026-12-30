# 한국투자증권 잔고 조회·수동 확인

`kr:broker`는 잔고 조회와 모의 원장 검토만 지원합니다. 주문 전 수량 계산은 [별도 KIS 예비 실행](krx-kis-automation.md)에서 지원합니다. 두 도구 모두 실전·모의 주문을 전송·정정·취소하지 않습니다. 모의 주문은 [전용 실행 안내](krx-kis-vts-orders.md)를 따릅니다. 최종 보고 Opus는 검증된 결과를 바꾸지 않고 수동 확인 메모를 요약합니다. 계좌번호·키·토큰·잔고 원문은 Opus, GitHub, Vercel, 채팅에 입력하지 않습니다.

1. [KIS Developers](https://apiportal.koreainvestment.com/)에서 본인 명의 모의 환경에 사용할 자격 증명을 준비합니다. 공개 저장소 밖의 비공개 파일에만 `KIS_APP_KEY`, `KIS_APP_SECRET`, `KIS_ACCOUNT_NO`(8자리), `KIS_ACCOUNT_PRODUCT`(기본 01), `KIS_MODE=paper`를 저장합니다. 프로젝트 공용 `.env`나 다른 프로그램과 공유하는 폴더에 두지 않습니다.
2. 개인 PC의 일반 터미널에서 `npm run kr:broker -- balance "C:\\private\\kis.env"`를 실행합니다. 계좌번호·키·토큰은 출력하지 않지만 잔고와 금액은 민감하므로 결과를 게시하지 않습니다. 예수금·총평가금액은 주문가능금액이 아닙니다. 실잔고 조회를 꼭 할 때만 별도 실전용 자격 증명 파일에 `KIS_MODE=real`을 두고 명령 끝에 `--real`을 붙입니다. 조회는 필요할 때만 합니다.
3. `kr:validate`가 기록한 최신 원장에 대해 `npm run kr:broker -- tickets "2026-12-04T02-02-00.000Z.claim-997972-1.json"`을 실행합니다. 예시 대신 현재 회차의 `ledger`에 나온 파일명만(폴더 제외) 입력하세요. 검토권별 원장은 같은 회차의 원본 점검·승인·보유와 다른 검토권까지 대조하고 그 30분 구간이 끝나면 만료합니다. 유지 판정이면 빈 목록을 돌려줍니다. 구버전 `<시각>.json` 형식은 유효시간 안의 수동 검토 메모에만 사용합니다. 검토권별 원장의 이름을 바꾸어 구버전으로 읽을 수 없습니다.
4. Opus에는 모의 검토 메모 중 요약할 항목만 전달합니다. Opus에 KIS CLI 실행 권한이나 비밀 파일 읽기 권한을 주지 않습니다. 주문이 필요하다고 직접 판단한 경우 본인이 증권사 앱에서 현재 가격, 매수가능금액, 수량, 미체결·보유 수량을 다시 확인하고 제출합니다. 모의 목표 비중은 증권사의 실계좌 비중과 같다는 뜻이 아닙니다.

잔고 조회는 [KIS 주식잔고조회 명세](https://apiportal.koreainvestment.com/apiservice-apiservice?/uapi/domestic-stock/v1/trading/inquire-balance)의 대출일별 조회 구분 `01`을 사용합니다. 종목 중복, 합계 누락·변경, 연속 조회 종료 표시 미확인 시 일부 잔고를 전체로 반환하지 않습니다. 여러 대출일에 같은 종목을 보유한 경우에도 자동 합산을 보류합니다. [공식 예제](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_balance/inquire_balance.py)와 [모의계좌 조회 별도 규격](krx-kis-vts.md)을 참고하세요.
