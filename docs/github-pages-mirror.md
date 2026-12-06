# GitHub Pages 읽기 전용 미러

Vercel 배포 한도에 걸리면 같은 Stock 저장소의 **GitHub Pages**에서 최신 정적 화면을 공개할 수 있습니다. 별도 주소이며 Vercel을 대체하지 않습니다. 로그인·패스키, 기기 간 운용 명령의 읽기·저장, 종목·시세 API, 모형 호출·예약·주문은 연결하지 않습니다. 일부 기능은 Vercel 원본에서만 열 수 있습니다.

- 랜딩 메뉴, 연결도, 분석팀, Markdown 지침, 저장된 모의 파일을 이 기기에서 열어 보는 화면은 유지합니다. 실제 연결 상태나 새로운 시세를 제공하는 것처럼 표시하지 않습니다. 연 기록은 이 탭 메모리에만 남으며 저장소나 브라우저 공용 저장소에 올리지 않습니다. 새로고침하면 다시 열어야 합니다.
- 빌드는 허용 목록에 있는 UI 소스만 복제하며 API 폴더, 실시간 상태, 로컬 기록, 계정 파일, 키를 게시하지 않습니다. Vercel의 원본 빌드는 바뀌지 않습니다.
- 저장소 관리자가 [Stock Pages 설정](https://github.com/sangsangbaksa-dev/Stock/settings/pages)의 **Build and deployment → Source**를 **GitHub Actions**로 한 번 선택해야 합니다. 지원되는가를 [GitHub 공식 지침](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site#publishing-with-a-custom-github-actions-workflow)에서 확인하세요.
- 단일 최종 주소는 [Market Desk](https://stock-market-desk-phi.vercel.app/)입니다. Pages 운영 배포는 Vercel이 같은 릴리스의 랜딩·데스크·사무실 파일을 실제 제공할 때만 이전 안내와 링크를 공개합니다. 확인이 실패하면 이미 게시된 Pages 사이트를 바꾸지 않습니다.
- Vercel에 장애가 있을 때만 **Market Desk Pages mirror → Run workflow → restore_read_only**를 선택해 읽기 전용 미러를 복구하세요. 복구하는 경우에도 계정·시세·자동화는 연결되지 않습니다.
- 게시 전 로컬 확인: `node build.mjs`, `node --test test/pages-mirror.test.js`, `node scripts/build-pages.mjs _site`. 마지막 명령은 존재하지 않는 새 출력 폴더를 사용합니다. Pages는 `/Stock/` 아래에서 제공되므로 루트를 그대로 배포하는 Vercel과 다른 경로를 확인합니다.
