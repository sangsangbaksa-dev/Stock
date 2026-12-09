# 2026-12-09 저녁 X 조사: 관제 화면과 운영 기록

이번 조사는 역할을 한눈에 읽을 수 있는 3D 관제와 실제 실행을 과장하지 않는 시스템에 집중했다. 투자 성과의 근거로 사용하지 않았다.

| X에서 찾은 자료 | 원본으로 다시 확인 | 적용과 제외 |
|---|---|---|
| [逛逛GitHub의 Star-Office-UI 소개](https://x.com/guangGitHub/status/2032841684954779772). X 공개 게시물 조회로 작성자와 본문을 확인했다. | [Star-Office-UI 원본](https://github.com/ringhyacinth/Star-Office-UI/tree/f29c107e9728a72f2635f10b4e8203b29b37221d)은 작업·대기 상태를 화면에 놓고, 코드와 그림의 이용 조건을 구분한다. | 상태를 짧게 구분하고 3D 화면에서 선택한 역할의 바로 앞·뒤 역할을 이름으로 따라가게 한다. [Obsidian 로컬 그래프의 깊이 설정](https://obsidian.md/help/plugins/graph)도 참고했다. 그래픽·캐릭터는 재사용하지 않고 기존 3D 회로를 보존한다. |
| [dextune의 Pixel Agents 소개](https://x.com/dextune/status/2123212157852512395)와 [X 편집 요약](https://x.com/i/trending/2026050593836712288). 둘 다 원저자의 글이 아니다. | [Pixel Agents 변경 기록](https://github.com/pixel-agents-hq/pixel-agents/blob/4dd14d612fd37d89ffbbc977959f572395c4eec8/CHANGELOG.md)은 공식 훅으로 전환하여 추측한 상태를 줄인 변경을 기록한다. | Claude가 실행됐는지는 실제 훅 신호로만 표기한다. 로그 디렉터리 검색, 대화 원문 복사, 구독·사용량 추정은 채택하지 않는다. |
| [X 엔지니어링: Nodes](https://blog.x.com/en/engineering/simplify-service-dependencies-with-nodes). 2016년 Twitter 검색 서비스의 설계 글. | 의존 관계와 개별 실행 정보의 차이, 명시적 의존 관계를 공식 엔지니어링 글에서 확인했다. | 3D 연결망은 설계도다. 선이 있다고 그 경로가 실제로 실행됐다고 보지 않는다. |
| [X 엔지니어링: 웹 앱 재구축](https://blog.x.com/en/engineering/rebuilding-the-global-town-square-from-scratch). | 재현용 계약 테스트와 변경 검증을 공개한 팀 글이다. | UI를 보았다는 주장과 배포용 검증을 분리한다. PC·휴대폰 크기의 브라우저 검증과 실패·오프라인 상황을 구분한다. |
| [Tom Doerr가 X에서 공유한 Claude Code 조사 도구](https://x.com/tom_doerr/status/2065992929022263538). 소개 글이다. | [Claude Code Hooks 명세](https://code.claude.com/docs/en/hooks)와 [disler의 구현](https://github.com/disler/claude-code-hooks-multi-agent-observability/tree/8a6e5cf795df50767cea7123703751282a819697). | 로컬 이벤트의 역할·시각·종류만 관측한다. 외부 구현의 원본 입력·응답 수집과 네트워크 수집 서버는 도입하지 않는다. |

연구 화면 `근거 자료와 채택하지 않은 주장`에서 관제 설계의 출처를 열 수 있다. 외부 코드·그림·로그는 배포물에 넣지 않는다. 기기 연결, 계좌, 실주문에는 변경이 없다.
