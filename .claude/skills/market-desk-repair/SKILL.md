---
name: market-desk-repair
description: Market Desk 화면이 안 뜨거나 멈췄을 때, 빌드·테스트가 깨졌을 때, "고장", "수리", "앱이 안 돼"라고 할 때 쓰는 점검·복구 순서.
---

# Market Desk 수리

| 증상 | 먼저 할 일 |
|---|---|
| 화면이 비거나 버튼이 멈춤 | `npm run mechanic` |
| 화면 아래 노란 막대 | '증상 복사' 내용의 파일·줄부터 읽기 |
| 시세·점검 기록이 오래됨 | `npm run kr:health` |
| 실주문 앱(`desk-app/`) | `docs/desk-repair.md` |

1. 점검: `npm run mechanic`. 고장이 있으면 종료 코드가 1이다.
2. 안전 복구: `npm run mechanic -- --fix`. `teams.js`·`competition.js` 재생성과 사라진 `public/` 파일 복구만 한다.
3. 깨짐: `git diff -- 파일`을 보고 고친다. 버려도 되는 변경일 때만 `npm run mechanic -- --restore public/파일`. 깨진 본은 `.mechanic/`에 남는다.
4. 끊김: 부르는 쪽과 불리는 쪽 중 어느 이름이 맞는지 확인하고 한쪽만 고친다.
5. 코드 수정이 필요하면 `app-mechanic` 에이전트에 맡긴다. 고장을 재현하는 테스트를 함께 남긴다.
6. 마무리: `npm run mechanic`, `npm test`.

주문·계정·장부·한도·잠금·배포는 건드리지 않는다. 필요하면 보고만 한다.
