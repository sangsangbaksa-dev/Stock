# 한국투자증권 잔고 조회·수동 확인

잔고 조회와 모의 원장 검토만 지원합니다. 실전·모의 주문 전송, 주문 변경/취소, 매수가능금액 추정은 지원하지 않습니다. 최종 보고 Opus는 검증된 결과를 바꾸지 않고 수동 확인 메모를 요약합니다. 계좌번호·키·토큰·잔고 원문은 Opus, GitHub, Vercel, 채팅에 입력하지 않습니다.

1. [KIS Developers](https://apiportal.koreainvestment.com/)에서 본인 명의 모의 환경에 사용할 자격 증명을 준비합니다. 공개 저장소 밖의 비공개 파일에만 `KIS_APP_KEY`, `KIS_APP_SECRET`, `KIS_ACCOUNT_NO`(8자리), `KIS_ACCOUNT_PRODUCT`(기본 01), `KIS_MODE=paper`를 저장합니다. 프로젝트 공용 `.env`나 다른 프로그램과 공유하는 폴더에 두지 않습니다.
2. 개인 PC의 일반 터미널에서 `npm run kr:broker -- balance "C:\\private\\kis.env"`를 실행합니다. 계좌번호·키·토큰은 출력하지 않지만 잔고와 금액은 민감하므로 결과를 게시하지 않습니다. 예수금·총평가금액은 주문가능금액이 아닙니다. 실잔고 조회를 꼭 할 때만 별도 실전용 자격 증명 파일에 `KIS_MODE=real`을 두고 명령 끝에 `--real`을 붙입니다. 조회는 필요할 때만 합니다.
3. `kr:validate`가 기록한 최신 원장에 대해 `npm run kr:broker -- tickets "2026-12-04T00-32-00.000Z.claim-검토권ID.json"`을 실행합니다. 명령은 현재 비중·목표 비중·관측 시각을 로컬 검토 메모로 내보냅니다. 과거 원장·자동 관찰 파일·다른 경로를 받지 않습니다. 예시 대신 `kr:validate`가 출력한 `ledger`의 파일명만(폴더 없이) 입력하세요.
4. Opus에는 모의 검토 메모 중 요약할 항목만 전달합니다. Opus에 KIS CLI 실행 권한이나 비밀 파일 읽기 권한을 주지 않습니다. 주문이 필요하다고 직접 판단한 경우 본인이 증권사 앱에서 현재 가격, 매수가능금액, 수량, 미체결·보유 수량을 다시 확인하고 제출합니다. 모의 목표 비중은 증권사의 실계좌 비중과 같다는 뜻이 아닙니다.

연동 참조: 한국투자증권 공식 [주식잔고조회 예제](https://github.com/koreainvestment/open-trading-api/blob/main/examples_llm/domestic_stock/inquire_balance/inquire_balance.py).
