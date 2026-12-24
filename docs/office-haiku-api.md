# 사무실 입장 인사: 로컬 Haiku 어댑터

> 이 문서는 걸어 다니는 3D 사옥 기준입니다. 지금 `/office.html`은 [사장실 관제](krx-office.md)로 바뀌어 정문 입장 단추가 없으므로 이 기능은 화면에서 실행되지 않습니다.

이 기능은 사무실에 들어왔을 때 보여 줄 인사 한 줄만 고른다. 기본값은 **꺼짐**이다. 프로그램을 설치하거나 페이지를 열기만 해서는 이 모듈이 실행되지 않는다. 모델 한도, 투자 에이전트, 주문과 별개다.

- 호출자: 로컬 데스크톱 브리지가 입장 이벤트와 운영자 동의를 확인하고 해당 이벤트의 호출권을 **전송 전에** 한 번만 기록한 다음 호출한다. 브라우저에서 가져오거나 Vercel API에 노출하지 않는다.
- 입력: `requestOfficeHaikuGreeting({ enabled, apiKey })`. `enabled`가 불리언 `true`가 아니면 네트워크를 사용하지 않는다. 키는 로컬 실행기가 넘긴다. 모듈은 환경 변수·Claude Desktop 로그인·대화 기록을 직접 읽지 않는다.
- 전송: Anthropic Messages API에 고정된 한국어 인사 선택지만 보낸다. 이름, 계정, 방문 시각, PC 식별자, 보유 종목, 지시문은 넣지 않는다. 다만 직접 API 호출의 시각과 연결 출발지 IP는 다른 인터넷 연결과 마찬가지로 제공자가 알 수 있다.
- 비용: 별도 API 인증과 해당 키의 이용 조건이 적용된다. 구독 세션을 가져다 쓰거나 추가 결제·한도 변경을 자동 수행하지 않는다. 출력은 최대 64토큰, 도구 없이 요청 1회다. 실패·시간 초과 시 재시도하지 않는다. 시간 초과가 제공자 측 과금 취소를 보장하지 않는다.
- 응답: `status: 'ok'`일 때만 등록한 인사 문장과 정확히 일치하는 `greeting`을 표시한다. 다른 경우 `greeting: null`: 동의 없음은 `disabled`, 제공자 거절은 `refused`, 설정 누락·시간 초과·형식 불일치는 `unavailable`이다. 오류 원문, 추론 내용, 키, 요청 ID는 전달하지 않는다.
- 기본 제한 시간은 응답 본문 수신을 포함해 3.5초. 테스트는 외부 요청 없이 `node --test test/office-haiku-client.test.js`로 실행한다.

근거: [Messages API](https://platform.claude.com/docs/en/api/messages/create), [Haiku 5.5 모델·응답 형식](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide), [개발자 API 키](https://platform.claude.com/docs/en/manage-claude/api-keys).
