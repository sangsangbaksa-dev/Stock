# 로컬 사무실 입장과 Claude Desktop

> 이 문서는 걸어 다니는 3D 사옥 기준입니다. 지금 `/office.html`은 [사장실 관제](krx-office.md)로 바뀌어 정문 입장 단추가 없으므로 이 기능은 화면에서 실행되지 않습니다.

공개 Vercel과 GitHub Pages는 방문자를 자동 식별하지 않으며 입장 이벤트를 수집하지 않습니다. 같은 컴퓨터에서 `http://127.0.0.1:4397/office.html`을 열고, 3D 사옥 정문에서 **로비 입장**을 실제로 누를 때만 로컬 이벤트가 생깁니다. 새로고침, 데모 재생, 과거 기록 재생, 에이전트가 쉬거나 걷는 연출로는 모델을 부르지 않습니다. 입장은 누구인지 인증하는 기능이 아니라 동일 장치에서 일어난 동작입니다.

## 모드와 과금

기본은 **꺼짐**입니다. 로컬 사무실을 시작하는 터미널에서 원하는 경우에만 모드를 정하세요.

```powershell
$env:MARKET_DESK_OFFICE_PRESENCE = 'local'
npm run kr:office
```

- `local`: 외부 호출 없이 인사하고 마지막 입장 시각만 갱신합니다.
- `haiku`: 같은 터미널의 비공개 환경변수 `MARKET_DESK_OFFICE_HAIKU_API_KEY`에 별도 Anthropic API 키를 설정한 경우에만 Haiku 인사를 시도합니다. 키는 브라우저, 코드, GitHub, 기록 파일, 채팅에 넣지 마세요. API 사용료는 Claude 데스크톱 구독과 별도일 수 있습니다. 실패하거나 키가 없으면 로컬 인사만 표시합니다.
- 위 변수를 설정하지 않거나 `off`로 실행하면 이벤트를 보내지 않습니다.

입장을 5분 안에 반복하면 추가 기록과 인사는 생략합니다. 유료 Haiku 시도는 한국시간 기준 하루 한 번으로 제한하고, 응답을 잃거나 PC 프로그램을 다시 시작해도 재호출하지 않습니다. 모델에 전달하는 것은 고정된 짧은 인사 요청뿐입니다. 이름, 입장 시각, 계정, IP, 대화, 잔고, 시세 또는 작업 기록을 프롬프트에 넣지 않습니다. 일반·긴급 검토권, Claude Code 자동 호출, 모의 원장이나 주문은 바뀌지 않습니다.

마지막 입장 기록을 읽을 수 없으면 기존 파일을 덮어쓰거나 인사를 요청하지 않습니다. Desktop 커넥터도 파일이 실제로 없을 때만 ‘기록 없음’을 반환합니다. 파일이 손상됐거나 읽기에 실패하면 입장 여부를 확인할 수 없다고 응답합니다. 파일 상태를 확인하고 마지막 정상 기록을 복원하면, 그 시각부터 계산한 5분 제한이 그대로 적용됩니다.

## Claude Desktop에서 읽기

```powershell
node scripts/krx-office-desktop.mjs --config
```

출력의 `market-desk-office-arrivals` 항목을 [Claude Desktop의 로컬 커넥터 설정](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)에 병합하고 다시 여세요. 다른 연결 설정은 보존하세요. 데이터를 별도 위치에 두는 경우에는 Desktop 커넥터의 환경과 사무실 서버에 동일한 `MARKET_DESK_DIR`을 지정하되, **Desktop 커넥터에는 Haiku API 키가 필요하지 않습니다**.

커넥터의 `office_latest_arrival` 도구는 가장 최근 입장 시각만 읽으며, 인사 문구를 Desktop 프롬프트로 복사하지 않습니다. 새 입장은 [MCP 리소스 변경 알림](https://modelcontextprotocol.io/specification/2025-11-25/server/resources)을 구독한 클라이언트에도 알려줄 수 있습니다. 리소스 알림이 Claude Desktop에서 새 채팅이나 응답을 자동으로 시작한다는 뜻은 아닙니다. 같은 PC에서 로비 입장이 기록된 뒤 **Claude Desktop에서 열기**를 직접 누르면 [공식 앱 링크](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link)가 입장 확인 문구를 새 채팅 초안에 채웁니다. 링크에는 고정 문구만 들어가며 입장 시각과 인사 문구는 전달하지 않습니다. 앱이 설치되어 있어야 열 수 있고, 위 로컬 커넥터가 연결된 상태에서 **전송은 직접** 해야 합니다. 링크를 누르는 동작 자체는 별도의 모델 API를 호출하지 않습니다. 앱에서 링크가 열리지 않으면 현재 대화에서 도구를 요청하세요. 웹 사무실의 환영 문구는 로컬 응답이며, Desktop이 말한 것으로 표시하지 않습니다.

참고: [Claude Messages API](https://platform.claude.com/docs/en/api/messages/create), [Haiku 모델 ID](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide). 로컬 모의 테스트는 과금 호출, Windows 앱 설치나 사용자 계정 로그인을 하지 않습니다.
