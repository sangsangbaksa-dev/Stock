# Market Desk 운영자 계정

등록된 GitHub 사용자 한 명이 기존 비공개 사용자 명령을 관리합니다. 이 기능은 다중 사용자 가입, 증권사 로그인, 결제 또는 실주문 기능이 아닙니다. 운영자에게 명령 저장·수정 권한만 부여합니다. 읽기 코드를 사용하는 사람과 에이전트는 현재 공유 명령만 읽을 수 있습니다. 사용량과 검토 제한은 계정과 무관하게 그대로 적용됩니다.

## 프로덕션에 연결

1. 운영할 GitHub 계정으로 [GitHub OAuth 앱을 등록](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)합니다. 홈페이지 URL은 `https://stock-market-desk-phi.vercel.app/`, 콜백은 **`https://stock-market-desk-phi.vercel.app/api/owner-auth?action=callback`** 입니다. 기존 앱을 공유하거나 기기 흐름을 켤 필요가 없습니다.
2. [GitHub 사용자 API](https://docs.github.com/en/rest/users/users#get-a-user)의 숫자 `id`가 실제 허용할 계정과 일치하는지 확인합니다. 사용자 이름은 변경될 수 있으므로 이름만으로 권한을 부여하지 않습니다.
3. Vercel의 Production 환경에 다음 설정을 저장합니다. 클라이언트 비밀과 세션 비밀은 민감 변수로 저장하고, 저장소·브라우저·채팅에 넣지 않습니다.

| 변수 | 설정 |
| --- | --- |
| `MARKET_DESK_GITHUB_CLIENT_ID` | GitHub OAuth 앱의 Client ID |
| `MARKET_DESK_GITHUB_CLIENT_SECRET` | GitHub OAuth 앱의 Client Secret |
| `MARKET_DESK_GITHUB_OWNER_ID` | 확인한 GitHub 운영자 사용자 ID |
| `MARKET_DESK_SESSION_SECRET` | 독립적으로 생성한 32바이트 난수를 64자리 16진수로 인코딩한 값 |
| `MARKET_DESK_LEGACY_OWNER_CODE_ENABLED` | 전환을 검증하는 배포에만 `true`; 검증 후 즉시 `false` |
| `BLOB_READ_WRITE_TOKEN` | 기존 비공개 명령 저장소의 Production 설정 유지 |
| `MARKET_DESK_READER_HASH` | 기존 읽기 코드 SHA-256 해시 유지. 에이전트 기능을 쓰지 않으면 생략할 수 있습니다. |

4. 배포한 뒤 [계정](https://stock-market-desk-phi.vercel.app/?view=account)에서 GitHub 로그인, 운영자 확인, 기존 명령의 비공개 열람, 로그아웃을 검증합니다. 실제 명령은 덮어쓰지 않아도 로그인 후 읽기와 운영자 버튼의 작동 여부를 확인할 수 있습니다. 별도의 브라우저에서 에이전트 읽기 코드가 계속 동작하고, 운영자 편집이 차단되는지도 확인합니다.
5. 정상 확인 후 전환 변수를 `false` 로 설정하고 다시 배포합니다. 예전 운영자 코드는 API와 브라우저 양쪽에서 더 이상 승인되지 않습니다. 이전 운영자 쿠키도 권한을 잃습니다. 검증 후 `MARKET_DESK_OWNER_HASH`를 Production에서 제거할 수 있습니다. 해시를 제거하면 예전 버전의 읽기 세션은 코드 재입력이 필요할 수 있지만 읽기 코드 자체는 유지됩니다.

## 세션 및 복구

Market Desk는 OAuth에 저장소, 쓰기, 이메일 권한을 요청하지 않습니다. GitHub 응답에서 운영자 확인에 필요한 공개 사용자 ID와 이름만 사용합니다. GitHub 토큰을 브라우저로 보내거나 명령 저장소에 보관하지 않습니다. HTTPS·HttpOnly 세션은 12시간에 만료되며 계정 화면에서 현재 기기를 로그아웃할 수 있습니다. 운영자 계정을 바꾸거나 배포의 세션 비밀을 회전시키면 기존 계정 세션이 더 이상 승인되지 않습니다. 이 기기의 로그아웃은 다른 기기의 세션을 종료하지 않습니다.

OAuth 설정이 불완전하면 새 운영자 로그인은 표시되지 않습니다. 전환 검증이 끝날 때까지 기존 읽기 코드나 비공개 저장소를 재설정하지 마세요. 전체 계정 배포를 롤백할 경우 이미 폐기한 운영자 코드를 다시 공개하거나 전달하지 말고, 운영자 OAuth 설정을 복구하는 쪽을 우선합니다.
